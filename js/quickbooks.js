/* Blackwater PM — QuickBooks Online: import files (CSV) for customers, vendors, owner invoices and sub bills.
   The site has no server, so nothing talks to QuickBooks directly. Each file is made to match QuickBooks Online's
   Settings > Import data screens. What has been downloaded is remembered in settings.qb.sent so the next file only
   holds what is new. */
(function (BW) {
  const { esc, db, icon, money } = BW;
  const V = BW.views = BW.views || {};

  const DEFAULTS = { jobs: 'client', item: '', terms: 30, subAccount: 'Cost of Goods Sold', expAccount: 'Cost of Goods Sold', receipts: false, accounts: {}, sent: {} };
  const UI = { show: 'new' };
  const ro = () => BW.sync && BW.sync.readOnly;
  const cfg = () => Object.assign({}, DEFAULTS, db.d.settings.qb || {});
  const setCfg = patch => { if (ro()) return; db.d.settings.qb = Object.assign(cfg(), patch); db.save(); };

  /* ---------- formatting for QuickBooks ---------- */
  const mdy = s => s ? `${s.slice(5, 7)}/${s.slice(8, 10)}/${s.slice(0, 4)}` : '';
  const amt = n => (Math.round((+n || 0) * 100) / 100).toFixed(2);
  const clean = s => String(s || '').replace(/:/g, '-').replace(/\s+/g, ' ').trim(); // a colon means "sub-customer" to QuickBooks
  const docNo = s => String(s || '').replace(/[^A-Za-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 21);
  const ymd = s => String(s || '').replace(/-/g, '');
  const cityState = s => { const [c, st] = String(s || '').split(','); return { city: (c || '').trim(), state: (st || '').trim().split(/\s+/)[0] || '' }; };

  const clientName = p => { const c = p && BW.contact(p.client); return c ? clean(c.company || c.name) : ''; };
  const customerFor = (p, c = cfg()) => { const base = clientName(p); if (!base) return ''; return c.jobs === 'sub' ? `${base}:${clean(`${p.number} ${p.name}`)}` : base; };
  const accountFor = (code, kind, c = cfg()) => (c.accounts[code] || '').trim() || (kind === 'sub' ? c.subAccount : c.expAccount) || 'Cost of Goods Sold';

  /* ---------- what goes in each file ---------- */
  // Each builder returns { rows: [{ key, cells, show }], warn: [text], skipped: [text] }. `show` is what the preview table lists.
  function customers(c) {
    const rows = [], seen = new Set();
    const add = (key, name, company, email, phone, street, city, state) => {
      if (!name || seen.has(name.toLowerCase())) return; seen.add(name.toLowerCase());
      rows.push({ key, cells: [name, company, email, phone, street, city, state, 'USA'], show: [name, [city, state].filter(Boolean).join(', ') || email || phone || ''] });
    };
    db.d.contacts.filter(x => x.type === 'Client').forEach(x => add(`cust:${clean(x.company || x.name).toLowerCase()}`, clean(x.company || x.name), x.company || '', x.email || '', x.phone || ''));
    const warn = [];
    if (c.jobs === 'sub') db.d.projects.forEach(p => {
      const name = customerFor(p, c);
      if (!name) return;
      const cs = cityState(p.city);
      add(`cust:${name.toLowerCase()}`, name, '', '', '', p.address || '', cs.city, cs.state);
    });
    const noClient = db.d.projects.filter(p => p.status !== 'Bid' && !clientName(p));
    if (noClient.length) warn.push(`${noClient.length} job${noClient.length > 1 ? 's have' : ' has'} no client picked, so ${noClient.length > 1 ? 'their' : 'its'} invoices can't be sent: ${noClient.map(p => p.number || p.name).join(', ')}.`);
    return { rows, warn, skipped: [] };
  }

  function vendors() {
    const rows = [], seen = new Set();
    const add = (name, company, email, phone, notes) => {
      name = clean(name);
      if (!name || seen.has(name.toLowerCase())) return; seen.add(name.toLowerCase());
      rows.push({ key: `vend:${name.toLowerCase()}`, cells: [name, company, email, phone, notes], show: [name, notes] });
    };
    db.d.contacts.filter(x => ['Subcontractor', 'Vendor'].includes(x.type)).sort((a, b) => String(a.company || a.name).localeCompare(String(b.company || b.name)))
      .forEach(x => add(x.company || x.name, x.company || '', x.email || '', x.phone || '', x.role || x.type));
    db.d.expenses.forEach(e => add(e.vendor, e.vendor, '', '', 'Vendor on a job expense'));
    return { rows, warn: [], skipped: [] };
  }

  function invoices(c) {
    const rows = [], warn = [], skipped = [];
    let zero = 0;
    for (const p of db.d.projects) {
      const cust = customerFor(p, c);
      for (const a of BW.payList(p.id)) {
        if (a.status === 'Draft') continue;
        const total = Math.round((+a.requested || 0) * 100) / 100;
        if (total <= 0) { zero++; continue; }
        if (!cust) { warn.push(`${p.number} ${a.label}: the job has no client, so it was left out.`); continue; }
        const no = docNo(a.sov ? `${p.number}-APP${String(a.num).padStart(2, '0')}` : `${p.number}-${a.label}`);
        const date = a.submittedOn || a.period || BW.today();
        const due = a.due || BW.addDays(date, +c.terms || 30);
        const desc = `${a.sov ? `Pay application ${a.num}` : `Pay application ${a.label}`}${a.period ? `, period ending ${BW.fmtDate(a.period, true)}` : ''}`;
        rows.push({ key: `inv:${a.id}`, date, cells: [no, cust, mdy(date), mdy(due), '', `${p.number} ${p.name}`, c.item || '', desc, '1', amt(total), amt(total)],
          show: [no, cust, BW.fmtDate(date, true), money(total)], total });
      }
    }
    if (zero) skipped.push(`${zero} pay application${zero > 1 ? 's' : ''} with nothing due this period.`);
    rows.sort((a, b) => a.date.localeCompare(b.date));
    return { rows, warn, skipped };
  }

  function bills(c) {
    const rows = [], warn = [], skipped = [];
    let releases = 0, receipts = 0;
    for (const sp of db.d.subPayments) {
      const k = db.get('commitments', sp.commitmentId);
      const p = k && BW.project(k.projectId);
      if (!k || !p || k.status === 'Void') continue;
      let gross = +sp.gross || 0;
      if (!gross) gross = (+sp.paid || 0) + (+sp.retainage || 0);
      if (gross <= 0) { releases++; continue; } // retainage release: a payment on bills already sent
      const vendor = clean(BW.ccompany(k.vendor));
      if (!vendor) { warn.push(`${p.number} ${k.number}: the subcontract has no company, so a payment was left out.`); continue; }
      const date = sp.period || sp.date || BW.today();
      const no = docNo(sp.payApp ? `${p.number}-${k.number}-${sp.payApp}` : `${k.number}-${ymd(date)}`);
      const ret = +sp.retainage || 0;
      const desc = `${p.number} ${p.name}: ${k.number} ${k.title}${sp.payApp ? `, pay app ${sp.payApp}` : ''}${ret > 0 ? `, retainage held ${money(ret)}` : ''}`;
      rows.push({ key: `bill:sp:${sp.id}`, date, cells: [no, vendor, mdy(date), mdy(sp.date || date), `${p.number} ${p.name}`, accountFor(k.code, 'sub', c), desc, amt(gross), customerFor(p, c)],
        show: [no, vendor, BW.fmtDate(date, true), money(gross)], total: gross });
    }
    for (const e of db.d.expenses) {
      const p = BW.project(e.projectId);
      if (!p || e.commitmentId) continue; // sub invoices are already counted through the subcontract's payments
      if (e.kind === 'Receipt' && !c.receipts) { receipts++; continue; }
      const total = Math.round((+e.amount || 0) * 100) / 100;
      if (total <= 0) continue;
      const vendor = clean(e.vendor);
      if (!vendor) { warn.push(`${p.number}: an expense on ${BW.fmtDate(e.date, true) || 'no date'} has no vendor, so it was left out.`); continue; }
      const date = e.date || BW.today();
      const code = BW.expCode(e);
      const no = docNo(e.invoiceNo || `EXP-${String(e.id).slice(-8)}`);
      const desc = `${p.number} ${p.name}: ${e.description || BW.codeLabel(code)}`;
      rows.push({ key: `bill:exp:${e.id}`, date, cells: [no, vendor, mdy(date), mdy(date), `${p.number} ${p.name}`, accountFor(code, 'exp', c), desc, amt(total), customerFor(p, c)],
        show: [no, vendor, BW.fmtDate(date, true), money(total)], total });
    }
    if (releases) skipped.push(`${releases} retainage release${releases > 1 ? 's' : ''}. ${releases > 1 ? 'They are payments' : 'It is a payment'} on bills already sent, so record ${releases > 1 ? 'them' : 'it'} as a bill payment in QuickBooks.`);
    if (receipts) skipped.push(`${receipts} receipt${receipts > 1 ? 's' : ''} you likely paid by card. Turn on "Include receipts" below if they are not already in QuickBooks from your bank feed.`);
    rows.sort((a, b) => a.date.localeCompare(b.date));
    return { rows, warn, skipped };
  }

  const FILES = [
    { k: 'customers', title: 'Customers', what: 'Your clients', qb: 'Customers', build: customers, head: ['Name', 'Company', 'Email', 'Phone', 'Street', 'City', 'State', 'ZIP', 'Country'], cols: ['Name', 'Where'] },
    { k: 'vendors', title: 'Vendors', what: 'Subcontractors and suppliers', qb: 'Vendors', build: vendors, head: ['Name', 'Company', 'Email', 'Phone', 'Notes'], cols: ['Name', 'Trade'] },
    { k: 'invoices', title: 'Invoices', what: 'Owner pay applications that were sent', qb: 'Invoices', build: invoices, per: 100, head: ['InvoiceNo', 'Customer', 'InvoiceDate', 'DueDate', 'Terms', 'Memo', 'Item(Product/Service)', 'ItemDescription', 'ItemQuantity', 'ItemRate', 'ItemAmount'], cols: ['Invoice no.', 'Customer', 'Date', 'Amount'], tip: 'QuickBooks only takes invoice files when sales tax is turned off in its settings.' },
    { k: 'bills', title: 'Bills', what: 'Sub pay apps and job expenses', qb: 'Bills', build: bills, per: 100, head: ['Bill No', 'Vendor', 'Bill Date', 'Due Date', 'Memo', 'Account', 'Line Description', 'Line Amount', 'Customer'], cols: ['Bill no.', 'Vendor', 'Date', 'Amount'], tip: 'QuickBooks cannot import payments, so bills come in unpaid. Mark the ones already paid with Pay bills, or match them to your bank feed.' },
  ];
  BW.qbFiles = () => { const c = cfg(); return Object.fromEntries(FILES.map(f => [f.k, f.build(c)])); }; // used by tests and the console

  function download(f, rows) {
    const per = f.per || 900;
    const parts = [];
    for (let i = 0; i < rows.length; i += per) parts.push(rows.slice(i, i + per));
    parts.forEach((part, i) => BW.downloadCSV(`quickbooks-${f.k}-${BW.today()}${parts.length > 1 ? `-part${i + 1}` : ''}`, f.head, part.map(r => r.cells)));
    if (ro()) return;
    const c = cfg(), sent = Object.assign({}, c.sent), T = BW.today();
    const before = {}; rows.forEach(r => { before[r.key] = sent[r.key]; sent[r.key] = T; });
    setCfg({ sent });
    BW.toast(`${rows.length} ${f.title.toLowerCase()} marked as sent to QuickBooks${parts.length > 1 ? ` (${parts.length} files, import each one)` : ''}`, () => {
      const s2 = Object.assign({}, cfg().sent); Object.keys(before).forEach(k => { if (before[k]) s2[k] = before[k]; else delete s2[k]; }); setCfg({ sent: s2 }); BW.app.render();
    });
    BW.app.render();
  }

  /* ---------- the page ---------- */
  V.quickbooks = el => {
    const c = cfg();
    const built = FILES.map(f => { const b = f.build(c); const all = b.rows; const fresh = all.filter(r => !c.sent[r.key]); return { f, b, all, fresh, rows: UI.show === 'new' ? fresh : all }; });
    const by = k => built.find(x => x.f.k === k);
    const codes = [...new Set([...db.d.commitments.map(k => k.code), ...db.d.expenses.map(BW.expCode), ...db.d.budget.map(b => b.code)].filter(Boolean))].sort();
    const sentCount = Object.keys(c.sent).length;
    const total = x => money(BW.sum(x.fresh, 'total'));
    const dis = ro() ? 'disabled' : '';

    el.innerHTML = `<div class="ph"><div><h1>QuickBooks</h1><p class="sub">Send customers, vendors, owner invoices and sub bills to QuickBooks Online without typing them twice.</p></div></div>
      <p class="note info">${icon('info')}<span>Download a file here, then in QuickBooks Online open Settings (the gear) &gt; Import data, pick the same type and upload it. Import in this order: customers, vendors, invoices, bills. QuickBooks asks you to match its fields to the columns once per import.</span></p>
      ${BW.kpiStrip([['New customers', BW.num(by('customers').fresh.length)], ['New vendors', BW.num(by('vendors').fresh.length)], ['Invoices to send', `${BW.num(by('invoices').fresh.length)} <small>${total(by('invoices'))}</small>`], ['Bills to send', `${BW.num(by('bills').fresh.length)} <small>${total(by('bills'))}</small>`]])}
      <div class="toolbar"><div class="seg" role="group" aria-label="Show">${[['new', 'Not sent yet'], ['all', 'Everything']].map(([k, l]) => `<button data-show="${k}" class="${UI.show === k ? 'on' : ''}" aria-pressed="${UI.show === k}">${l}</button>`).join('')}</div></div>
      <div class="cols2">${built.map(x => fileCard(x)).join('')}</div>
      <section class="card"><header class="ch"><h2>How things are named in QuickBooks</h2></header>
        <div class="grid-f">
          <div class="fld half"><label for="qbJobs">Jobs</label><select id="qbJobs" ${dis}><option value="client" ${c.jobs === 'client' ? 'selected' : ''}>Bill the client (one customer per client)</option><option value="sub" ${c.jobs === 'sub' ? 'selected' : ''}>Each job as a sub-customer (Client:Job)</option></select><small>Sub-customers keep each job's income and costs apart in QuickBooks reports.</small></div>
          <div class="fld half"><label for="qbItem">Product or service on invoices</label><input id="qbItem" value="${esc(c.item)}" placeholder="Leave blank for QuickBooks' Sales item" ${dis}><small>Use a name that is already on your QuickBooks Products and services list.</small></div>
          <div class="fld half"><label for="qbTerms">Invoice due after (days)</label><input id="qbTerms" type="number" min="0" step="1" value="${esc(c.terms)}" ${dis}><small>Used when a pay application has no payment due date.</small></div>
          <div class="fld half"><label class="chk"><input type="checkbox" id="qbRec" ${c.receipts ? 'checked' : ''} ${dis}> Include receipts as bills</label><small>Leave off if card receipts already reach QuickBooks from your bank feed.</small></div>
          <div class="fld half"><label for="qbSubAcct">Account for subcontractor bills</label><input id="qbSubAcct" value="${esc(c.subAccount)}" ${dis}></div>
          <div class="fld half"><label for="qbExpAcct">Account for other job costs</label><input id="qbExpAcct" value="${esc(c.expAccount)}" ${dis}></div>
        </div>
        <p class="mute sm">Account names must match your QuickBooks chart of accounts exactly, or the bill import stops on that line.</p>
        ${codes.length ? `<details class="qb-codes"><summary>Different account for a cost code</summary><div class="tbl-wrap"><table class="t"><thead><tr><th>Cost code</th><th>QuickBooks account</th></tr></thead><tbody>
          ${codes.map(k => `<tr><td>${esc(BW.codeLabel(k))}</td><td><input class="qb-acct" data-code="${esc(k)}" value="${esc(c.accounts[k] || '')}" placeholder="Same as above" aria-label="QuickBooks account for ${esc(k)}" ${dis}></td></tr>`).join('')}</tbody></table></div></details>` : ''}
        ${sentCount && !ro() ? `<div class="row"><button class="btn" data-forget>Forget what was sent (${BW.num(sentCount)})</button></div>` : ''}
      </section>
      <section class="card"><header class="ch"><h2>A live link to QuickBooks</h2></header>
        <p>Sending records straight to QuickBooks, with no files, needs an Intuit developer account, app keys and a small server that keeps those keys secret. This site runs in your browser with no server, so that would be a separate setup. The files above work today with any QuickBooks Online plan that has Import data.</p></section>`;

    el.querySelectorAll('[data-show]').forEach(b => b.onclick = () => { UI.show = b.dataset.show; V.quickbooks(el); });
    el.querySelectorAll('[data-dl]').forEach(b => b.onclick = () => { const x = by(b.dataset.dl); if (x.rows.length) download(x.f, x.rows); });
    const on = (sel, fn) => { const i = el.querySelector(sel); if (i) i.onchange = () => { fn(i); BW.toast('Saved'); V.quickbooks(el); }; };
    on('#qbJobs', i => setCfg({ jobs: i.value }));
    on('#qbItem', i => setCfg({ item: i.value.trim() }));
    on('#qbTerms', i => setCfg({ terms: Math.max(0, parseInt(i.value, 10) || 0) }));
    on('#qbRec', i => setCfg({ receipts: i.checked }));
    on('#qbSubAcct', i => setCfg({ subAccount: i.value.trim() || DEFAULTS.subAccount }));
    on('#qbExpAcct', i => setCfg({ expAccount: i.value.trim() || DEFAULTS.expAccount }));
    el.querySelectorAll('.qb-acct').forEach(i => i.onchange = () => { const a = Object.assign({}, cfg().accounts); if (i.value.trim()) a[i.dataset.code] = i.value.trim(); else delete a[i.dataset.code]; setCfg({ accounts: a }); BW.toast('Saved'); });
    const fg = el.querySelector('[data-forget]');
    if (fg) fg.onclick = async () => {
      if (!(await BW.confirmBox('Forget what was sent?', 'Every customer, vendor, invoice and bill will show as not sent yet. Importing them again would make duplicates in QuickBooks.', 'Forget'))) return;
      const old = cfg().sent; setCfg({ sent: {} }); BW.toast('Sent marks cleared', () => { setCfg({ sent: old }); BW.app.render(); }); V.quickbooks(el);
    };
  };

  function fileCard({ f, b, rows, fresh, all }) {
    const n = rows.length;
    const shown = rows.slice(0, 6);
    return `<section class="card flush"><header class="ch"><h2>${esc(f.title)}</h2><span class="mute">${esc(f.what)}</span></header>
      <div class="qb-body">
        ${b.warn.map(w => `<p class="note warn">${icon('warn')}<span>${esc(w)}</span></p>`).join('')}
        ${n ? `<div class="tbl-wrap"><table class="t"><thead><tr>${f.cols.map((h, i) => `<th class="${i === 3 ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>
          ${shown.map(r => `<tr>${r.show.map((v, i) => `<td class="${i === 3 ? 'num' : ''}">${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
          ${n > shown.length ? `<p class="mute sm">And ${BW.num(n - shown.length)} more in the file.</p>` : ''}`
        : `<p class="mute">${all.length ? `All ${BW.num(all.length)} already sent.` : `Nothing to send yet.`}</p>`}
        ${b.skipped.length ? `<p class="mute sm">Left out: ${b.skipped.map(esc).join(' ')}</p>` : ''}
        <div class="row"><button class="btn ${n && fresh.length ? 'primary' : ''}" data-dl="${f.k}" ${n ? '' : 'disabled'}>${icon('download')} Download ${esc(f.title.toLowerCase())} file${n ? ` (${BW.num(n)})` : ''}</button></div>
        <p class="mute sm">In QuickBooks: Import data &gt; ${esc(f.qb)}.${f.per ? ` Up to ${f.per} per file; more are split into parts.` : ''}${f.tip ? ` ${esc(f.tip)}` : ''}</p>
      </div></section>`;
  }
})(window.BW);
