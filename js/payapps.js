/* Blackwater PM — pay applications and the packet that goes to the bank.
   A pay application is either one from the schedule of values (`payApps`, amount = G702 line 8) or one typed in
   from the job's own G703 (`invoices`). Each one holds its backup: uploaded G703s, lien waivers and other documents
   (`payDocs`) and the invoices and receipts being billed (`expenses`). "Build packet" merges all of it, with a cover
   and summaries, into one PDF. Status (Draft, Submitted, In review, Approved, Paid) lives on the pay application,
   and every expense in it, the budget, billing totals and the dashboard read it from there (store.js). */
(function (BW) {
  const { esc, db, money, icon } = BW;
  const V = BW.views;
  BW.ui = BW.ui || {};
  const S = BW.ui.payapps = BW.ui.payapps || { open: null, exp: 'all', st: 'open' };
  const ro = () => BW.sync && BW.sync.readOnly;
  const F = () => BW.files;
  const r2 = n => Math.round((+n || 0) * 100) / 100;
  const num = v => { const n = parseFloat(String(v).replace(/[$,\s]/g, '').replace(/^\((.*)\)$/, '-$1')); return isFinite(n) ? n : NaN; };
  const ST = () => BW.PAY_STATUSES;
  const pill = s => BW.pill(s, BW.PAY_TONE[s]);
  const KINDS = { G703: 'G702 / G703', 'Lien waiver': 'Lien waiver', Other: 'Other backup' };
  const WAIVERS = ['Conditional progress', 'Unconditional progress', 'Conditional final', 'Unconditional final'];
  const ACCEPT = 'application/pdf,image/png,image/jpeg,image/webp,image/gif,.pdf,.png,.jpg,.jpeg,.webp,.gif';
  const docsOf = id => db.d.payDocs.filter(d => d.appId === id).sort((a, b) => (+a.order || 0) - (+b.order || 0));
  const expOf = id => db.d.expenses.filter(e => e.appId === id).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  const periodKey = a => a.col === 'payApps' ? 'periodTo' : 'period';
  const paidKey = a => a.col === 'payApps' ? 'paidDate' : 'paidOn';
  const daysSince = d => d ? BW.diffDays(d, BW.today()) : 0;
  const cents = v => { const n = +v || 0; return (n < 0 ? '−$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };

  BW.openPacket = id => { S.open = id; };

  V.payapps = (el, pid) => {
    if (!pid) return companyView(el);
    if (S.open) { const a = BW.payApp(S.open); if (a && a.pid === pid) return packetView(el, a); S.open = null; }
    jobView(el, pid);
  };

  /* ================= one job: list of pay applications and its expenses ================= */
  function jobView(el, pid) {
    const p = BW.project(pid);
    const f = BW.fin(pid);
    const apps = f.apps.slice().reverse();
    const exps = db.list('expenses', pid).slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const ef = S.exp;
    const shown = exps.filter(e => { const s = BW.expStatus(e); return ef === 'all' ? true : ef === 'unbilled' ? s === 'Not billed' : ef === 'waiting' ? s !== 'Not billed' && s !== 'Paid' : s === 'Paid'; });
    const left = f.revisedContract ? f.revisedContract - f.billed : 0;
    el.innerHTML = `${BW.pageHead(p, 'Pay applications', ro() ? '' : `<button class="btn" data-addexp>${icon('plus')} Expense</button><button class="btn primary" data-new>${icon('plus')} New pay application</button>`)}
      ${BW.kpiStrip([
        ['Billed to date', `${money(f.billed)}${f.revisedContract ? ` <small>${BW.pct(f.billed / f.revisedContract * 100)}</small>` : ''}`],
        ['Paid', money(f.paid)],
        ['Waiting on payment', `${money(f.waiting)} <small>${f.waitingApps.length} app${f.waitingApps.length === 1 ? '' : 's'}</small>`],
        ['In draft', money(f.draft)],
        f.revisedContract ? ['Left to bill', money(left)] : ['Expenses not billed', money(f.expenses.unbilled)],
      ])}
      <section class="card flush"><header class="ch pad"><h2>Applications</h2><span class="mute sm">Change a status here and the budget, billing totals, dashboard and every expense in that application follow it.</span></header>
        ${apps.length ? `<div class="tbl-wrap bare"><table class="t stack pa-t">
          <thead><tr><th>Application</th><th>Period to</th><th>Bank or lender</th><th class="num">Requested</th><th>Backup</th><th>Submitted</th><th class="num">Paid</th><th>Status</th></tr></thead>
          <tbody>${apps.map(a => { const d = docsOf(a.id).length, x = expOf(a.id).length; return `<tr data-open="${esc(a.id)}" tabindex="0">
            <td class="main"><b>${esc(a.label)}</b>${a.sov ? ' <span class="mute sm">from SOV</span>' : ''}</td>
            <td>${esc(BW.fmtDate(a.period))}</td><td>${esc(a.lender) || '<span class="mute">—</span>'}</td>
            <td class="num">${money(a.requested)}</td>
            <td>${d + x ? `${d ? `${d} doc${d > 1 ? 's' : ''}` : ''}${d && x ? ', ' : ''}${x ? `${x} expense${x > 1 ? 's' : ''}` : ''}` : '<span class="mute">None yet</span>'}</td>
            <td>${a.submittedOn ? `${esc(BW.fmtDate(a.submittedOn))}${BW.PAY_WAITING.includes(a.status) ? `<div class="mute sm">${daysSince(a.submittedOn)} days ago</div>` : ''}` : '<span class="mute">—</span>'}</td>
            <td class="num">${a.status === 'Paid' ? `${money(a.paid)}<div class="mute sm">${esc(BW.fmtDate(a.paidOn))}</div>` : '<span class="mute">—</span>'}</td>
            <td>${ro() ? pill(a.status) : statusSelect(a)}</td></tr>`; }).join('')}</tbody></table></div>`
        : `<div class="empty-s pad">No pay applications yet. ${BW.sovLines(pid).length ? 'New ones are built from the schedule of values.' : 'Start one, type the amount from your G703, then upload the G703, invoices and lien waivers.'}</div>`}
      </section>
      <section class="card flush"><header class="ch pad"><h2>Expenses</h2>
          <div class="seg" role="group" aria-label="Show expenses">${[['all', 'All'], ['unbilled', 'Not billed'], ['waiting', 'Billed, not paid'], ['paid', 'Paid']].map(([k, l]) => `<button data-ef="${k}" class="${ef === k ? 'on' : ''}" aria-pressed="${ef === k}">${l}</button>`).join('')}</div>
          ${ro() ? '' : `<span class="grow"></span><label class="btn sm">${icon('upload')} Upload receipts<input type="file" multiple accept="${ACCEPT}" data-upexp hidden></label>`}</header>
        ${BW.kpiStrip([['Not billed', money(f.expenses.unbilled)], ['In a draft', money(f.expenses.draft)], ['Billed, waiting', money(f.expenses.waiting)], ['Paid', money(f.expenses.paid)]])}
        ${shown.length ? expTable(shown, true) : `<div class="empty-s pad">${exps.length ? 'Nothing in this group.' : 'Invoices and receipts you bill to the bank show here with the status of the pay application they are in. Costs not tied to a subcontract count in the budget as cost to date.'}</div>`}
      </section>`;

    const $$ = s => el.querySelectorAll(s);
    $$('[data-open]').forEach(tr => { const go = () => { S.open = tr.dataset.open; V.payapps(el, pid); el.scrollTop = 0; }; tr.onclick = e => { if (!e.target.closest('select')) go(); }; tr.onkeydown = e => { if (e.key === 'Enter' && !e.target.closest('select')) go(); }; });
    bindStatus(el, () => V.payapps(el, pid));
    $$('[data-ef]').forEach(b => b.onclick = () => { S.exp = b.dataset.ef; V.payapps(el, pid); });
    $$('[data-exp]').forEach(tr => { const go = () => BW.editExpense(pid, db.get('expenses', tr.dataset.exp)); tr.onclick = e => { if (!e.target.closest('a')) go(); }; tr.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    if (el.querySelector('[data-new]')) el.querySelector('[data-new]').onclick = () => BW.newPayApp(pid);
    if (el.querySelector('[data-addexp]')) el.querySelector('[data-addexp]').onclick = () => BW.editExpense(pid, null);
    const up = el.querySelector('[data-upexp]');
    if (up) up.onchange = () => uploadExpenses(pid, '', up.files, () => V.payapps(el, pid));
    viewLinks(el);
  }

  function statusSelect(a) {
    return `<select class="pa-st st-${esc(a.status.replace(/\s/g, ''))}" data-st="${esc(a.id)}" aria-label="Status of ${esc(a.label)}">${ST().map(s => `<option ${s === a.status ? 'selected' : ''}>${s}</option>`).join('')}</select>`;
  }
  function bindStatus(el, after) {
    el.querySelectorAll('[data-st]').forEach(s => {
      s.onclick = e => e.stopPropagation();
      s.onchange = () => { const a = BW.payApp(s.dataset.st); if (!a) return; setStatus(a, s.value); after(); };
    });
  }
  function setStatus(a, st) {
    if (a.status === st) return;
    BW.setPayStatus(a, st);
    const n = expOf(a.id).length;
    BW.toast(`${a.label} marked ${st}${n ? `. ${n} expense${n > 1 ? 's' : ''} in it now show ${st}` : ''}`);
  }

  function expTable(rows, showApp) {
    return `<div class="tbl-wrap bare"><table class="t stack pa-x">
      <thead><tr><th>Date</th><th>Vendor</th><th>Invoice #</th><th>Cost code</th><th class="num">Amount</th>${showApp ? '<th>Pay app</th>' : ''}<th>Status</th><th>File</th></tr></thead>
      <tbody>${rows.map(e => { const s = BW.expStatus(e), a = e.appId && BW.payApp(e.appId); return `<tr data-exp="${esc(e.id)}" tabindex="0">
        <td>${esc(BW.fmtDate(e.date)) || '<span class="mute">—</span>'}</td>
        <td class="main"><b>${esc(e.vendor) || '<span class="mute">Vendor?</span>'}</b>${e.description ? `<div class="mute sm">${esc(e.description)}</div>` : ''}${e.commitmentId ? '<div class="mute sm">On a subcontract</div>' : ''}</td>
        <td>${esc(e.invoiceNo)}</td><td>${esc(BW.codeLabel(BW.expCode(e)))}</td>
        <td class="num">${e.amount === '' || e.amount == null ? '<span class="pill warn">Enter amount</span>' : cents(e.amount)}</td>
        ${showApp ? `<td>${a ? esc(a.label) : '<span class="mute">—</span>'}</td>` : ''}
        <td>${pill(s)}</td>
        <td>${e.fileId ? `<a href="#" data-view="${esc(e.fileId)}" data-store="${esc(e.fileStore || '')}">${icon('doc')} View</a>` : '<span class="mute">—</span>'}</td></tr>`; }).join('')}</tbody>
      <tfoot><tr><td></td><td>Total</td><td></td><td></td><td class="num">${cents(BW.sum(rows, e => +e.amount || 0))}</td>${showApp ? '<td></td>' : ''}<td></td><td></td></tr></tfoot></table></div>`;
  }

  function viewLinks(el) {
    el.querySelectorAll('[data-view]').forEach(a => a.onclick = async e => {
      e.preventDefault(); e.stopPropagation();
      const w = window.open('', '_blank');
      const u = await F().url(a.dataset.view, a.dataset.store);
      if (!u) { if (w) w.close(); BW.toast('This file is not available here. It may have been uploaded in another browser.'); return; }
      if (w) w.location.href = u; else location.href = u;
    });
  }

  /* ================= new pay application ================= */
  BW.newPayApp = pid => {
    const apps = BW.payList(pid);
    const draft = apps.find(a => a.status === 'Draft');
    location.hash = `#p-${pid}-payapps`;
    if (draft) { S.open = draft.id; BW.toast(`${draft.label} is still a draft. Finish it first.`); BW.app.render(); return; }
    const last = apps[apps.length - 1];
    if (BW.sovLines(pid).length) {
      const pa = db.list('payApps', pid).slice().sort((a, b) => (+a.number || 0) - (+b.number || 0));
      const lp = pa[pa.length - 1];
      const n = (lp ? +lp.number || pa.length : 0) + 1;
      const d = new Date();
      const rec = db.put('payApps', { projectId: pid, number: n, periodTo: BW.iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)), appDate: BW.today(), status: 'Draft', retWork: lp ? lp.retWork ?? 10 : 10, retStored: lp ? lp.retStored ?? lp.retWork ?? 10 : 10, lines: {}, paidAmount: '', paidDate: '', lender: last ? last.lender : '' });
      S.open = rec.id;
      BW.toast(`Application ${n} started. Enter this period's work on the schedule of values.`);
      BW.app.render();
      return;
    }
    const fields = [BW.F('number', 'Application or draw #', 'text', { half: 1, req: 1 }), BW.F('period', 'Period to', 'date', { half: 1 }),
      BW.F('amount', 'Amount requested (G702 line 8 on your G703)', 'money', { half: 1 }), BW.F('lender', 'Bank or lender', 'text', { half: 1 }), BW.F('due', 'Payment expected by', 'date', { half: 1 })];
    const n = (last ? last.num : 0) + 1;
    const d = new Date();
    const base = { number: `Draw ${n}`, period: BW.iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)), lender: last ? last.lender : '' };
    BW.drawer.open({
      title: 'New pay application', saveLabel: 'Start application',
      sub: 'Type the amount from your G703. Upload the G703, invoices and lien waivers on the next screen.',
      body: `<div class="grid-f">${fields.map(f => BW.fieldHtml(f, base[f.k])).join('')}</div>`,
      onSave: form => { const v = BW.readForm(fields, form); const r = db.put('invoices', Object.assign({ projectId: pid, status: 'Draft' }, v)); S.open = r.id; BW.toast(`${r.number} started`); BW.app.render(); },
    });
  };

  /* ================= one pay application: details, backup, build the packet ================= */
  function packetView(el, a) {
    const pid = a.pid, p = BW.project(pid), r = a.rec;
    const docs = docsOf(a.id), exps = expOf(a.id);
    const byKind = k => docs.filter(d => d.kind === k);
    const expTot = BW.sum(exps, e => +e.amount || 0);
    const unbilled = db.list('expenses', pid).filter(e => !e.appId);
    const dis = ro() ? 'disabled' : '';
    const idx = ST().indexOf(a.status);
    const missing = waiverGaps(a);
    const genOn = a.sov && r.packGen !== false;
    const fld = (k, l, t, v, o = {}) => `<div class="fld ${o.half ? 'half' : ''}"><label for="pk_${k}">${esc(l)}</label>${t === 'money' ? `<div class="money-in"><span>$</span><input id="pk_${k}" data-pf="${k}" data-t="money" inputmode="decimal" value="${esc(v ?? '')}" ${dis}></div>` : t === 'textarea' ? `<textarea id="pk_${k}" data-pf="${k}" rows="2" ${dis}>${esc(v || '')}</textarea>` : `<input id="pk_${k}" type="${t}" data-pf="${k}" value="${esc(v ?? '')}" ${dis}>`}${o.help ? `<small>${esc(o.help)}</small>` : ''}</div>`;
    const docRows = (list) => list.length ? `<ul class="pk-docs">${list.map((d, i) => `<li>
        <span class="pk-ic">${icon(d.fileType === 'application/pdf' ? 'doc' : 'image')}</span>
        <span class="pk-nm"><a href="#" data-view="${esc(d.fileId)}" data-store="${esc(d.fileStore || '')}">${esc(d.name || 'File')}</a>
          <small class="mute">${esc([d.kind === 'Lien waiver' ? [BW.ccompany(d.vendor) || d.vendorName, d.waiverType, d.amount ? money(d.amount) : '', d.through ? 'through ' + BW.fmtDate(d.through) : ''].filter(Boolean).join(' · ') : '', d.note].filter(Boolean).join(' · '))}</small></span>
        ${ro() ? '' : `<span class="pk-act">${d.kind === 'Lien waiver' ? `<button class="icon-btn sm" data-wedit="${esc(d.id)}" aria-label="Edit waiver details">${icon('settings')}</button>` : ''}<button class="icon-btn sm" data-up="${esc(d.id)}" ${i ? '' : 'disabled'} aria-label="Move up">${icon('arrow')}</button><button class="icon-btn sm" data-rm="${esc(d.id)}" aria-label="Remove ${esc(d.name)}">${icon('trash')}</button></span>`}</li>`).join('')}</ul>` : '';
    const upBtn = (kind, label) => ro() ? '' : `<label class="btn sm">${icon('upload')} ${esc(label)}<input type="file" multiple accept="${ACCEPT}" data-updoc="${esc(kind)}" hidden></label>`;

    el.innerHTML = `<div class="ph"><div><p class="sub"><button class="linkish" data-back>${icon('left')} All pay applications</button></p>
        <h1>${esc(a.label)} ${pill(a.status)}</h1><p class="sub">${esc(p.number)} · ${esc(p.name)}${a.period ? ` · period to ${esc(BW.fmtDate(a.period))}` : ''}</p></div>
        <div class="row"><button class="btn primary" data-build>${icon('download')} Build packet PDF</button></div></div>
      <ol class="pk-steps" aria-label="Status">${ST().map((s, i) => `<li><button class="${i < idx ? 'done' : i === idx ? 'on' : ''}" data-set="${esc(s)}" ${dis} aria-current="${i === idx ? 'step' : 'false'}"><i>${i < idx ? icon('check') : i + 1}</i><span>${esc(s)}</span><small>${esc(stepDate(a, s))}</small></button></li>`).join('')}</ol>
      <div class="cols2 wide-l">
        <div>
          <section class="card"><header class="ch"><h2>1. G702 / G703</h2>${upBtn('G703', 'Upload G703')}</header>
            ${a.sov ? `<label class="chk"><input type="checkbox" data-gen ${genOn ? 'checked' : ''} ${dis}> Put the G702 summary and G703 from this job's schedule of values in the packet</label>
              <p class="mute sm">Requested ${money(a.requested)} (G702 line 8). <a href="#p-${esc(pid)}-sov">Edit amounts on the schedule of values</a>.</p>` : '<p class="mute sm">Upload your G703 (and G702 if you have it) as a PDF. Save an Excel G703 as PDF first.</p>'}
            ${docRows(byKind('G703'))}
            ${!a.sov && !byKind('G703').length ? '<p class="note warn">No G703 uploaded yet.</p>' : ''}
          </section>
          <section class="card"><header class="ch"><h2>2. Invoices and receipts</h2><div class="row">${ro() ? '' : `${unbilled.length ? `<button class="btn sm" data-pick>${icon('plus')} Add unbilled (${unbilled.length})</button>` : ''}<label class="btn sm">${icon('upload')} Upload invoices<input type="file" multiple accept="${ACCEPT}" data-upexp hidden></label>`}</div></header>
            ${exps.length ? expTable(exps, false) : '<p class="mute sm">Upload the invoices and receipts this draw pays for. Each one becomes an expense with its own amount and cost code.</p>'}
            ${exps.length ? `<p class="sm ${Math.abs(expTot - a.requested) > .5 ? 'mute' : 'pos'}">Backup totals ${money(expTot)} against ${money(a.requested)} requested${Math.abs(expTot - a.requested) > .5 ? ` (${money(Math.abs(a.requested - expTot))} ${expTot < a.requested ? 'short' : 'over'})` : ''}.</p>` : ''}
          </section>
          <section class="card"><header class="ch"><h2>3. Lien waivers</h2>${upBtn('Lien waiver', 'Upload waivers')}</header>
            ${missing.length ? `<p class="note warn">No waiver here yet from ${missing.map(m => esc(m)).join(', ')}, paid during this period.</p>` : ''}
            ${docRows(byKind('Lien waiver')) || '<p class="mute sm">Upload conditional or unconditional waivers from subs and suppliers. Linking one to a sub payment updates the waiver status on that subcontract.</p>'}
          </section>
          <section class="card"><header class="ch"><h2>4. Other backup</h2>${upBtn('Other', 'Upload files')}</header>
            ${docRows(byKind('Other')) || '<p class="mute sm">Inspection reports, progress photos, insurance certificates, title updates or anything else the bank asks for.</p>'}
          </section>
        </div>
        <div>
          <section class="card"><header class="ch"><h2>Application</h2></header>
            <div class="grid-f">
              ${a.sov ? `<div class="fld half"><label>Amount requested</label><p class="big-n">${money(a.requested)}</p></div>` : fld('amount', 'Amount requested', 'money', r.amount, { half: 1 })}
              ${a.sov ? '' : fld('number', 'Application or draw #', 'text', r.number, { half: 1 })}
              ${fld(periodKey(a), 'Period to', 'date', r[periodKey(a)], { half: 1 })}
              ${fld('lender', 'Bank or lender', 'text', r.lender, { half: 1 })}
              ${fld('submittedOn', 'Submitted on', 'date', r.submittedOn, { half: 1 })}
              ${a.sov ? '' : fld('due', 'Payment expected by', 'date', r.due, { half: 1 })}
              ${a.status === 'Paid' ? `${fld('paidAmount', 'Amount paid', 'money', r.paidAmount, { half: 1 })}${fld(paidKey(a), 'Date paid', 'date', r[paidKey(a)], { half: 1 })}` : ''}
              ${fld('notes', 'Notes', 'textarea', r.notes)}
            </div>
            ${a.status === 'Paid' && Math.abs(a.paid - a.requested) > .5 ? `<p class="note warn">Paid ${money(a.paid)} against ${money(a.requested)} requested (${money(a.requested - a.paid)} short).</p>` : ''}
          </section>
          <section class="card"><header class="ch"><h2>What goes in the packet</h2></header>
            <ol class="pk-toc">
              <li>Cover sheet with contents</li>
              ${genOn ? '<li>G702 summary and G703 from the schedule of values</li>' : ''}
              ${byKind('G703').map(d => `<li>${esc(d.name)}</li>`).join('')}
              ${exps.length ? `<li>Invoice summary, then ${exps.filter(e => e.fileId).length} invoice and receipt file${exps.filter(e => e.fileId).length === 1 ? '' : 's'}</li>` : ''}
              ${byKind('Lien waiver').length ? `<li>Lien waiver summary, then ${byKind('Lien waiver').length} waiver${byKind('Lien waiver').length > 1 ? 's' : ''}</li>` : ''}
              ${byKind('Other').length ? `<li>${byKind('Other').length} other backup file${byKind('Other').length > 1 ? 's' : ''}</li>` : ''}
            </ol>
            <p class="mute sm">Every page after the cover is stamped with the job, application and page number.</p>
            <div class="row"><button class="btn primary" data-build>${icon('download')} Build packet PDF</button>${a.status === 'Draft' && !ro() ? `<button class="btn" data-set="Submitted">Mark submitted</button>` : ''}</div>
          </section>
          ${!ro() && !a.sov ? `<button class="btn ghost danger-t sm" data-del>${icon('trash')} Delete ${esc(a.label)}</button>` : ''}
        </div>
      </div>`;

    const rerender = () => { const y = el.scrollTop; V.payapps(el, pid); el.scrollTop = y; };
    const $ = s => el.querySelector(s), $$ = s => el.querySelectorAll(s);
    $('[data-back]').onclick = () => { S.open = null; V.payapps(el, pid); };
    $$('[data-set]').forEach(b => b.onclick = () => { setStatus(a, b.dataset.set); rerender(); });
    $$('[data-build]').forEach(b => b.onclick = () => buildPacket(a, b));
    $$('[data-pf]').forEach(i => i.onchange = () => {
      const rec = JSON.parse(JSON.stringify(db.get(a.col, a.id)));
      let v = i.value.trim();
      if (i.dataset.t === 'money') { v = v === '' ? '' : num(v); if (v !== '' && isNaN(v)) { BW.toast('Enter an amount'); return; } }
      rec[i.dataset.pf] = v;
      db.put(a.col, rec); BW.toast('Saved'); rerender();
    });
    if ($('[data-gen]')) $('[data-gen]').onchange = e => { const rec = JSON.parse(JSON.stringify(db.get(a.col, a.id))); rec.packGen = e.target.checked; db.put(a.col, rec); rerender(); };
    $$('[data-updoc]').forEach(i => i.onchange = () => uploadDocs(a, i.dataset.updoc, i.files, rerender));
    if ($('[data-upexp]')) $('[data-upexp]').onchange = e => uploadExpenses(pid, a.id, e.target.files, rerender);
    if ($('[data-pick]')) $('[data-pick]').onclick = () => pickUnbilled(a, rerender);
    $$('[data-exp]').forEach(tr => { const go = () => BW.editExpense(pid, db.get('expenses', tr.dataset.exp)); tr.onclick = e => { if (!e.target.closest('a')) go(); }; tr.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    $$('[data-rm]').forEach(b => b.onclick = async () => {
      const d = db.get('payDocs', b.dataset.rm);
      if (!(await BW.confirmBox('Remove this file?', `${d.name} comes out of the packet and the file is deleted.`, 'Remove'))) return;
      db.del('payDocs', d.id); F().remove(d.fileId, d.fileStore); BW.toast('File removed'); rerender();
    });
    $$('[data-up]').forEach(b => b.onclick = () => {
      const d = db.get('payDocs', b.dataset.up), list = docsOf(a.id).filter(x => x.kind === d.kind), i = list.findIndex(x => x.id === d.id);
      if (i < 1) return;
      list.splice(i - 1, 0, list.splice(i, 1)[0]);
      list.forEach((x, k) => { if (+x.order !== k) db.put('payDocs', Object.assign({}, x, { order: k })); });
      rerender();
    });
    $$('[data-wedit]').forEach(b => b.onclick = () => editWaiver(a, db.get('payDocs', b.dataset.wedit), rerender));
    if ($('[data-del]')) $('[data-del]').onclick = async () => {
      if (!(await BW.confirmBox(`Delete ${a.label}?`, 'Its uploaded documents are deleted. Its expenses stay on the job as not billed.', 'Delete'))) return;
      docsOf(a.id).forEach(d => { db.del('payDocs', d.id); F().remove(d.fileId, d.fileStore); });
      expOf(a.id).forEach(e => db.put('expenses', Object.assign({}, e, { appId: '' })));
      db.del(a.col, a.id); S.open = null; BW.toast(`${a.label} deleted`); V.payapps(el, pid);
    };
    viewLinks(el);
  }

  function stepDate(a, s) {
    const r = a.rec;
    const d = s === 'Draft' ? '' : s === 'Submitted' ? r.submittedOn : s === 'In review' ? r.reviewOn : s === 'Approved' ? r.approvedOn : r[paidKey(a)];
    return d && ST().indexOf(s) <= ST().indexOf(a.status) ? BW.fmtDate(d) : '';
  }

  /* subs paid during this application's period with no lien waiver in it */
  function waiverGaps(a) {
    const apps = BW.payList(a.pid), i = apps.findIndex(x => x.id === a.id);
    const from = i > 0 ? apps[i - 1].period : '', to = a.period || BW.today();
    const cms = db.list('commitments', a.pid);
    const have = new Set(docsOf(a.id).filter(d => d.kind === 'Lien waiver').map(d => d.vendor).filter(Boolean));
    const out = new Set();
    for (const pay of db.d.subPayments) {
      const c = cms.find(x => x.id === pay.commitmentId);
      if (!c || !(+pay.paid > 0) || !pay.date || pay.date > to || (from && pay.date <= from)) continue;
      if (!have.has(c.vendor)) out.add(BW.ccompany(c.vendor) || c.title);
    }
    return [...out];
  }

  /* ================= uploads ================= */
  async function storeFiles(files) {
    const ok = await F().canUpload();
    if (!ok.ok) { BW.toast(ok.why); return []; }
    const out = [];
    for (const file of files) {
      const type = F().typeOf(file);
      if (!type) { BW.toast(`${file.name} was skipped. The packet takes PDFs and photos; save Excel or Word files as PDF first.`); continue; }
      try { const s = await F().put(file, type); out.push(Object.assign({ fileName: file.name, fileType: type, size: file.size }, s)); }
      catch (e) { BW.toast(`${file.name} could not be uploaded: ${e.message || e.code || 'error'}`); }
    }
    return out;
  }
  async function uploadDocs(a, kind, files, done) {
    if (!files || !files.length) return;
    BW.toast(`Uploading ${files.length} file${files.length > 1 ? 's' : ''}…`);
    const stored = await storeFiles([...files]);
    let order = docsOf(a.id).filter(d => d.kind === kind).length;
    const made = stored.map(s => db.put('payDocs', { projectId: a.pid, appId: a.id, kind, name: s.fileName, fileId: s.fileId, fileStore: s.fileStore, fileType: s.fileType, size: s.size, order: order++ }));
    if (made.length) BW.toast(`${made.length} file${made.length > 1 ? 's' : ''} added`);
    done();
    if (kind === 'Lien waiver' && made.length === 1) editWaiver(a, made[0], done);
    else if (kind === 'Lien waiver' && made.length) BW.toast('Use the settings button on each waiver to set the company and type.');
  }
  async function uploadExpenses(pid, appId, files, done) {
    if (!files || !files.length) return;
    BW.toast(`Uploading ${files.length} file${files.length > 1 ? 's' : ''}…`);
    const stored = await storeFiles([...files]);
    const made = stored.map(s => db.put('expenses', { projectId: pid, appId, date: BW.today(), vendor: guessVendor(s.fileName), invoiceNo: guessInvoice(s.fileName), amount: '', code: '', kind: 'Invoice', fileId: s.fileId, fileStore: s.fileStore, fileType: s.fileType, fileName: s.fileName }));
    done();
    if (made.length === 1) BW.editExpense(pid, made[0]);
    else if (made.length) BW.toast(`${made.length} added. Click each one to enter its amount and cost code.`);
  }
  const guessVendor = n => { const b = n.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\b(inv(oice)?|receipt|rcpt|scan|img|pdf)\b/gi, '').replace(/#?\d{3,}/g, '').replace(/\s+/g, ' ').trim(); return b.length > 2 && b.length < 50 ? b : ''; };
  const guessInvoice = n => { const m = n.match(/(?:inv(?:oice)?|#)\s*[-_#]?\s*([A-Z0-9-]{3,})/i); return m ? m[1] : ''; };

  function pickUnbilled(a, done) {
    const list = db.list('expenses', a.pid).filter(e => !e.appId);
    BW.drawer.open({
      title: `Add expenses to ${a.label}`, saveLabel: 'Add selected',
      body: `<p class="mute sm">Expenses on this job that are not in any pay application yet.</p><ul class="pk-pick">${list.map(e => `<li><label class="chk"><input type="checkbox" name="x" value="${esc(e.id)}" checked> <span><b>${esc(e.vendor || 'Vendor?')}</b> ${esc(e.invoiceNo ? '#' + e.invoiceNo : '')} <span class="mute">${esc(BW.fmtDate(e.date))}</span></span><span class="grow"></span>${e.amount === '' ? '<span class="pill warn">No amount</span>' : money(e.amount)}</label></li>`).join('')}</ul>`,
      onSave: form => {
        const ids = [...form.querySelectorAll('input[name=x]:checked')].map(i => i.value);
        ids.forEach(id => db.put('expenses', Object.assign({}, db.get('expenses', id), { appId: a.id })));
        BW.toast(`${ids.length} expense${ids.length === 1 ? '' : 's'} added`); done();
      },
    });
  }

  function editWaiver(a, d, done) {
    const pays = db.d.subPayments.filter(x => { const c = db.get('commitments', x.commitmentId); return c && c.projectId === a.pid; }).sort((x, y) => String(y.date || '').localeCompare(String(x.date || '')));
    const fields = [BW.F('vendor', 'Company', 'contact', { half: 1, types: ['Subcontractor', 'Vendor'] }), BW.F('waiverType', 'Waiver type', 'select', { half: 1, opts: WAIVERS }),
      BW.F('amount', 'Amount', 'money', { half: 1 }), BW.F('through', 'Through date', 'date', { half: 1 })];
    const form = BW.drawer.open({
      title: 'Lien waiver', sub: esc(d.name), saveLabel: 'Save waiver',
      body: `<div class="grid-f">${fields.map(f => BW.fieldHtml(f, d[f.k])).join('')}
        <div class="fld"><label for="wPay">Sub payment it covers</label><select id="wPay"><option value="">Not linked</option>${pays.map(x => { const c = db.get('commitments', x.commitmentId); return `<option value="${esc(x.id)}" ${x.id === d.subPaymentId ? 'selected' : ''}>${esc(BW.ccompany(c.vendor))} · ${esc(BW.fmtDate(x.date))} · ${money(x.paid)}</option>`; }).join('')}</select><small>Linking marks the waiver as received on that payment in Subcontracts.</small></div></div>`,
      onSave: f => {
        const v = BW.readForm(fields, f);
        const payId = f.querySelector('#wPay').value;
        db.put('payDocs', Object.assign({}, d, v, { subPaymentId: payId }));
        if (payId) {
          const pay = db.get('subPayments', payId);
          const want = /^Unconditional/.test(v.waiverType) ? 'Unconditional received' : 'Conditional received';
          if (pay && pay.waiver !== 'Unconditional received' && pay.waiver !== want) db.put('subPayments', Object.assign({}, pay, { waiver: want }));
        }
        BW.toast('Waiver saved'); done();
      },
    });
    const sel = form.querySelector('#wPay'), ven = form.querySelector('[name=vendor]');
    sel.onchange = () => { const x = db.get('subPayments', sel.value); if (!x) return; const c = db.get('commitments', x.commitmentId); if (c && !ven.value) ven.value = c.vendor; const am = form.querySelector('[name=amount]'); if (am && !am.value) am.value = x.paid; };
  }

  /* ================= expense drawer ================= */
  BW.editExpense = (pid, e, opts = {}) => {
    const cms = db.list('commitments', pid).filter(c => c.status !== 'Void');
    const apps = BW.payList(pid);
    const vendors = [...new Set(db.d.contacts.filter(c => ['Subcontractor', 'Vendor'].includes(c.type)).map(c => c.company || c.name).concat(db.d.expenses.map(x => x.vendor)).filter(Boolean))].sort();
    const fields = [BW.F('vendor', 'Vendor', 'text', { half: 1, list: vendors, req: 1 }), BW.F('invoiceNo', 'Invoice or receipt #', 'text', { half: 1 }),
      BW.F('date', 'Invoice date', 'date', { half: 1 }), BW.F('amount', 'Amount', 'money', { half: 1, req: 1 }),
      BW.F('code', 'Cost code', 'code', { half: 1 }), BW.F('kind', 'Type', 'select', { half: 1, opts: ['Invoice', 'Receipt', 'Sub pay app', 'Other'] }),
      BW.F('description', 'What it was for', 'text')];
    const base = e || Object.assign({ date: BW.today(), kind: 'Invoice', appId: opts.appId || '' });
    const st = e ? BW.expStatus(e) : 'Not billed';
    const form = BW.drawer.open({
      title: e ? `${e.vendor || 'Expense'}${e.invoiceNo ? ' #' + e.invoiceNo : ''}` : 'New expense', saveLabel: e ? 'Save' : 'Add expense',
      sub: e ? `Status: ${esc(st)}${e.appId ? ', from the pay application it is in' : ''}` : '',
      body: `<div class="grid-f">${fields.map(f => BW.fieldHtml(f, base[f.k])).join('')}
        <div class="fld half"><label for="xApp">Pay application</label><select id="xApp"><option value="">Not billed yet</option>${apps.map(a => `<option value="${esc(a.id)}" ${a.id === base.appId ? 'selected' : ''}>${esc(a.label)} · ${esc(a.status)}</option>`).join('')}</select></div>
        <div class="fld half"><label for="xSub">Subcontract</label><select id="xSub"><option value="">None, a direct cost</option>${cms.map(c => `<option value="${esc(c.id)}" ${c.id === base.commitmentId ? 'selected' : ''}>${esc(c.number)} ${esc(BW.ccompany(c.vendor))}</option>`).join('')}</select><small>Sub invoices count in the budget through the subcontract's payments, so they are not added twice.</small></div>
        <div class="fld"><label>File</label>${base.fileId ? `<p class="row"><a href="#" data-view="${esc(base.fileId)}" data-store="${esc(base.fileStore || '')}">${icon('doc')} ${esc(base.fileName || 'View file')}</a></p>` : ''}<input type="file" id="xFile" accept="${ACCEPT}"><small>${base.fileId ? 'Choose a file to replace this one.' : 'PDF or photo of the invoice or receipt.'}</small></div>
      </div>`,
      onSave: f => {
        const v = BW.readForm(fields, f);
        const rec = Object.assign({}, e || { projectId: pid }, v, { appId: f.querySelector('#xApp').value, commitmentId: f.querySelector('#xSub').value });
        const file = f.querySelector('#xFile').files[0];
        const finish = () => { db.put('expenses', rec); BW.toast(e ? 'Expense saved' : 'Expense added'); BW.app.render(); };
        if (!file) { finish(); return; }
        storeFiles([file]).then(([s]) => {
          if (s) { if (rec.fileId) F().remove(rec.fileId, rec.fileStore); Object.assign(rec, { fileId: s.fileId, fileStore: s.fileStore, fileType: s.fileType, fileName: s.fileName }); }
          finish();
        });
      },
      onDelete: e ? () => { const undo = db.del('expenses', e.id); BW.toast('Expense deleted', undo); BW.app.render(); } : null,
    });
    const sub = form.querySelector('#xSub');
    sub.onchange = () => { const c = db.get('commitments', sub.value); if (!c) return; const vn = form.querySelector('[name=vendor]'), cd = form.querySelector('[name=code]'); if (!vn.value) vn.value = BW.ccompany(c.vendor); if (!cd.value && c.code) cd.value = c.code; };
    viewLinks(form);
  };

  /* ================= company: every pay application on every job ================= */
  function companyView(el) {
    const live = db.d.projects.filter(p => p.status !== 'Complete');
    const all = live.flatMap(p => BW.fin(p.id).apps.map(a => Object.assign(a, { p })));
    const f = S.st;
    const shown = all.filter(a => f === 'all' ? true : f === 'open' ? a.status !== 'Paid' : a.status === f)
      .sort((a, b) => ST().indexOf(a.status) - ST().indexOf(b.status) || String(b.period).localeCompare(String(a.period)));
    const waiting = all.filter(a => BW.PAY_WAITING.includes(a.status));
    const m30 = BW.addDays(BW.today(), -30);
    el.innerHTML = `<div class="ph"><div><h1>Pay applications</h1><p class="sub">Every job's draws and owner billings, with where each one stands.</p></div></div>
      ${BW.kpiStrip([
        ['Waiting on payment', `${money(BW.sum(waiting, 'requested'))} <small>${waiting.length} app${waiting.length === 1 ? '' : 's'}</small>`],
        ['In review', money(BW.sum(all.filter(a => a.status === 'In review'), 'requested'))],
        ['Approved, not paid', money(BW.sum(all.filter(a => a.status === 'Approved'), 'requested'))],
        ['Paid in the last 30 days', money(BW.sum(all.filter(a => a.status === 'Paid' && a.paidOn >= m30), 'paid'))],
        ['Drafts', `${all.filter(a => a.status === 'Draft').length}`],
      ])}
      <div class="toolbar"><div class="seg" role="group" aria-label="Show">${[['open', 'Not paid'], ['all', 'All'], ...ST().map(s => [s, s])].map(([k, l]) => `<button data-sf="${esc(k)}" class="${f === k ? 'on' : ''}" aria-pressed="${f === k}">${esc(l)}</button>`).join('')}</div></div>
      ${shown.length ? `<div class="tbl-wrap"><table class="t stack pa-t">
        <thead><tr><th>Job</th><th>Application</th><th>Period to</th><th>Bank or lender</th><th class="num">Requested</th><th>Submitted</th><th class="num">Paid</th><th>Status</th></tr></thead>
        <tbody>${shown.map(a => `<tr data-go="${esc(a.p.id)}" data-id="${esc(a.id)}" tabindex="0">
          <td>${BW.dot(a.p)}${esc(a.p.number)} ${esc(a.p.name)}</td><td class="main"><b>${esc(a.label)}</b></td><td>${esc(BW.fmtDate(a.period))}</td><td>${esc(a.lender)}</td>
          <td class="num">${money(a.requested)}</td>
          <td>${a.submittedOn ? `${esc(BW.fmtDate(a.submittedOn))}${BW.PAY_WAITING.includes(a.status) ? `<div class="${daysSince(a.submittedOn) > 21 ? 'neg' : 'mute'} sm">${daysSince(a.submittedOn)} days</div>` : ''}` : '<span class="mute">—</span>'}</td>
          <td class="num">${a.status === 'Paid' ? money(a.paid) : '<span class="mute">—</span>'}</td>
          <td>${ro() ? pill(a.status) : statusSelect(a)}</td></tr>`).join('')}</tbody></table></div>`
        : `<div class="empty">${icon('receipt')}<h3>${all.length ? 'Nothing in this group' : 'No pay applications yet'}</h3><p>Open a job and choose Pay applications to start one.</p></div>`}`;
    el.querySelectorAll('[data-sf]').forEach(b => b.onclick = () => { S.st = b.dataset.sf; companyView(el); });
    el.querySelectorAll('[data-go]').forEach(tr => { const go = () => { S.open = tr.dataset.id; location.hash = `#p-${tr.dataset.go}-payapps`; }; tr.onclick = e => { if (!e.target.closest('select')) go(); }; tr.onkeydown = e => { if (e.key === 'Enter' && !e.target.closest('select')) go(); }; });
    bindStatus(el, () => companyView(el));
  }

  /* ================= the packet PDF ================= */
  async function buildPacket(a, btn) {
    const label = btn.innerHTML;
    const busy = t => { btn.disabled = true; btn.textContent = t; };
    busy('Building…');
    try {
      const PL = await BW.loadPdfLib();
      const { PDFDocument, StandardFonts, rgb } = PL;
      const p = BW.project(a.pid), r = a.rec;
      const out = await PDFDocument.create();
      out.setTitle(`${p.number || ''} ${p.name} ${a.label} payment application`.trim());
      out.setAuthor(db.d.settings.company || 'Blackwater Construction Group');
      out.setCreator('Blackwater PM');
      const font = await out.embedFont(StandardFonts.Helvetica), bold = await out.embedFont(StandardFonts.HelveticaBold);
      const ink = rgb(.08, .09, .11), mute = rgb(.42, .44, .48), line = rgb(.82, .84, .87), acc = rgb(.11, .56, .75);
      const T = s => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\x20-\x7E -ÿ]/g, '');
      const fit = (s, f, size, w) => { s = T(s); if (f.widthOfTextAtSize(s, size) <= w) return s; while (s.length > 1 && f.widthOfTextAtSize(s + '...', size) > w) s = s.slice(0, -1); return s + '...'; };
      const $m = v => { const n = +v || 0; return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
      const text = (pg, s, x, y, o = {}) => { const f = o.bold ? bold : font, size = o.size || 10; s = o.w ? fit(s, f, size, o.w) : T(s); const tw = f.widthOfTextAtSize(s, size); pg.drawText(s, { x: o.right ? x - tw : o.center ? x - tw / 2 : x, y, size, font: f, color: o.color || ink }); };
      const hr = (pg, x1, x2, y, c = line, t = .6) => pg.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: t, color: c });
      const sections = [], skipped = [];
      const section = async (title, fn) => { const start = out.getPageCount(); await fn(); const n = out.getPageCount() - start; if (n) sections.push({ title, start, n }); };
      const LET = [612, 792], LAND = [792, 612];

      /* a table that runs over as many pages as it needs */
      const table = (title, sub, cols, rows, totals, size = LET) => {
        const [W, H] = size, M = 40, rh = 15;
        let pg, y;
        const head = () => {
          pg = out.addPage(size); y = H - M;
          text(pg, title, M, y - 4, { bold: true, size: 15 }); y -= 20;
          if (sub) { text(pg, sub, M, y, { color: mute, size: 9.5, w: W - 2 * M }); y -= 18; }
          let x = M; cols.forEach(c => { text(pg, c.l, c.num ? x + c.w - 4 : x, y, { bold: true, size: 8, color: mute, right: c.num, w: c.w - 6 }); x += c.w; });
          y -= 6; hr(pg, M, W - M, y, ink, .8); y -= rh - 3;
        };
        head();
        rows.forEach((row, i) => {
          if (y < M + 30) head();
          let x = M; cols.forEach((c, k) => { text(pg, row[k], c.num ? x + c.w - 4 : x, y, { size: 8.5, right: c.num, w: c.w - 6 }); x += c.w; });
          y -= 4; if (i < rows.length - 1) hr(pg, M, W - M, y); y -= rh - 4;
        });
        if (totals) { if (y < M + 30) head(); hr(pg, M, W - M, y + rh - 6, ink, .8); let x = M; cols.forEach((c, k) => { if (totals[k] != null) text(pg, totals[k], c.num ? x + c.w - 4 : x, y - 2, { size: 8.5, bold: true, right: c.num, w: c.w - 6 }); x += c.w; }); }
      };

      const addFile = async (name, fileId, store, type) => {
        try {
          const bytes = await BW.files.bytes(fileId, store);
          if (type === 'application/pdf' || /\.pdf$/i.test(name)) {
            const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
            const pages = await out.copyPages(src, src.getPageIndices());
            pages.forEach(pg => out.addPage(pg));
          } else {
            const jpg = await toJpeg(bytes, type);
            const img = await out.embedJpg(jpg.data);
            const land = jpg.w > jpg.h * 1.1, [W, H] = land ? LAND : LET, M = 30;
            const s = Math.min((W - 2 * M) / jpg.w, (H - 2 * M - 14) / jpg.h);
            const pg = out.addPage([W, H]);
            pg.drawImage(img, { x: (W - jpg.w * s) / 2, y: (H - 14 - jpg.h * s) / 2 + 14, width: jpg.w * s, height: jpg.h * s });
          }
        } catch (e) {
          skipped.push(name);
          const pg = out.addPage(LET);
          text(pg, 'File not included', 40, 720, { bold: true, size: 16 });
          text(pg, name, 40, 696, { size: 11, w: 530 });
          text(pg, `It could not be read here (${e.message || 'unknown error'}). Attach it to the submission separately.`, 40, 676, { size: 10, color: mute, w: 530 });
        }
      };

      const docs = docsOf(a.id), exps = expOf(a.id);
      const kind = k => docs.filter(d => d.kind === k);

      /* 1. G702 / G703 */
      await section('G702 / G703', async () => {
        if (a.sov && r.packGen !== false) {
          busy('Writing the G703…');
          const calc = BW.sovCalc(a.pid, BW.sovCalc(a.pid).apps.findIndex(x => x.id === a.id));
          const cur = calc.cur, Tt = cur.T;
          const pg = out.addPage(LET); let y = 740;
          text(pg, 'Application and certificate for payment', 40, y, { bold: true, size: 17 }); y -= 18;
          text(pg, 'Summary in the form of AIA G702', 40, y, { size: 9.5, color: mute }); y -= 28;
          const info = [['Project', `${p.number ? p.number + ' ' : ''}${p.name}`], ['Address', [p.address, p.city].filter(Boolean).join(', ')], ['Owner', BW.ccompany(p.client)], ['Contractor', db.d.settings.company || 'Blackwater Construction Group'], ['Bank or lender', r.lender || ''], ['Application no.', String(r.number)], ['Period to', BW.fmtDate(r.periodTo)], ['Application date', BW.fmtDate(r.appDate)]];
          info.forEach(([k, v], i) => { const col = i % 2, x = 40 + col * 270, yy = y - Math.floor(i / 2) * 26; text(pg, k, x, yy, { size: 8, color: mute }); text(pg, v || '-', x, yy - 11, { size: 10, w: 255 }); });
          y -= Math.ceil(info.length / 2) * 26 + 16;
          const L = [['1', 'Original contract sum', calc.original], ['2', 'Net change by change orders', calc.coSum], ['3', 'Contract sum to date (1 + 2)', calc.contractToDate], ['4', 'Total completed and stored to date (G703 column G)', Tt.G],
            ['5a', `Retainage: ${r2(cur.rw * 100)}% of completed work`, (Tt.D + Tt.E) * cur.rw], ['5b', `Retainage: ${r2(cur.rs * 100)}% of stored material`, Tt.F * cur.rs], ['', 'Total retainage', Tt.I],
            ['6', 'Total earned less retainage (4 - 5)', Tt.earned], ['7', 'Less previous certificates for payment', cur.line7], ['8', 'Current payment due', cur.due], ['9', 'Balance to finish, including retainage (3 - 6)', calc.contractToDate - Tt.earned]];
          hr(pg, 40, 572, y + 12, ink, .8);
          L.forEach(([n, l, v]) => { const big = n === '8'; text(pg, n, 44, y, { bold: true, size: big ? 11 : 10 }); text(pg, l, 74, y, { size: big ? 11 : 10, bold: big, w: 360 }); text(pg, $m(v), 568, y, { right: true, size: big ? 12 : 10, bold: big }); y -= 6; hr(pg, 40, 572, y); y -= 15; });
          y -= 24;
          text(pg, 'The undersigned contractor certifies that, to the best of its knowledge, the work covered by this application has been', 40, y, { size: 8.5, color: mute }); y -= 11;
          text(pg, 'completed in accordance with the contract documents and that amounts previously paid have been paid to subcontractors and suppliers.', 40, y, { size: 8.5, color: mute }); y -= 44;
          hr(pg, 40, 300, y, ink); hr(pg, 340, 572, y, ink); y -= 12;
          text(pg, `Contractor: ${db.d.settings.company || 'Blackwater Construction Group'}`, 40, y, { size: 8.5, color: mute }); text(pg, 'Date', 340, y, { size: 8.5, color: mute });
          const cols = [{ l: 'Item', w: 40 }, { l: 'Description of work', w: 146 }, { l: 'Scheduled', w: 68, num: 1 }, { l: 'Previous', w: 66, num: 1 }, { l: 'This period', w: 64, num: 1 }, { l: 'Stored', w: 56, num: 1 }, { l: 'Completed to date', w: 86, num: 1 }, { l: '%', w: 30, num: 1 }, { l: 'Balance to finish', w: 84, num: 1 }, { l: 'Retainage', w: 72, num: 1 }];
          table(`Continuation sheet, application ${r.number}`, `${p.name} · period to ${BW.fmtDate(r.periodTo)} · in the form of AIA G703`, cols,
            cur.rows.map(x => [x.l.item || '', x.l.description || '', $m(x.C), $m(x.D), $m(x.E), $m(x.F), $m(x.G), Math.round(x.pct) + '%', $m(x.H), $m(x.I)]),
            ['', 'Grand total', $m(Tt.C), $m(Tt.D), $m(Tt.E), $m(Tt.F), $m(Tt.G), (Tt.C ? Math.round(Tt.G / Tt.C * 100) : 0) + '%', $m(Tt.H), $m(Tt.I)], LAND);
        }
        for (const d of kind('G703')) { busy(`Adding ${d.name}…`); await addFile(d.name, d.fileId, d.fileStore, d.fileType); }
      });

      /* 2. invoices and receipts */
      await section('Invoices and receipts', async () => {
        if (!exps.length) return;
        table('Invoice and receipt summary', `${p.name} · ${a.label} · ${exps.length} item${exps.length > 1 ? 's' : ''}`,
          [{ l: 'Date', w: 62 }, { l: 'Vendor', w: 140 }, { l: 'Invoice #', w: 70 }, { l: 'Cost code', w: 110 }, { l: 'Description', w: 82 }, { l: 'Amount', w: 68, num: 1 }],
          exps.map(e => [BW.fmtDate(e.date), e.vendor, e.invoiceNo, BW.codeLabel(BW.expCode(e)), e.description, e.amount === '' ? '' : $m(e.amount)]),
          ['', 'Total', '', '', '', $m(BW.sum(exps, e => +e.amount || 0))]);
        for (const e of exps.filter(x => x.fileId)) { busy(`Adding ${e.vendor || 'invoice'}…`); await addFile(e.fileName || e.vendor || 'Invoice', e.fileId, e.fileStore, e.fileType); }
      });

      /* 3. lien waivers */
      await section('Lien waivers', async () => {
        const ws = kind('Lien waiver');
        if (!ws.length) return;
        table('Lien waiver summary', `${p.name} · ${a.label}`, [{ l: 'Company', w: 190 }, { l: 'Waiver type', w: 140 }, { l: 'Through', w: 80 }, { l: 'Amount', w: 122, num: 1 }],
          ws.map(d => [BW.ccompany(d.vendor) || d.name, d.waiverType || '', BW.fmtDate(d.through), d.amount === '' || d.amount == null ? '' : $m(d.amount)]));
        for (const d of ws) { busy(`Adding ${d.name}…`); await addFile(d.name, d.fileId, d.fileStore, d.fileType); }
      });

      /* 4. other backup */
      await section('Other backup', async () => { for (const d of kind('Other')) { busy(`Adding ${d.name}…`); await addFile(d.name, d.fileId, d.fileStore, d.fileType); } });

      /* cover with contents (page 1), then page stamps */
      busy('Finishing…');
      const cv = out.insertPage(0, LET);
      let y = 736;
      try {
        const logo = await (await fetch('img/bw-logo.png')).arrayBuffer();
        const im = await out.embedPng(logo); const h = 46, w = im.width / im.height * h;
        cv.drawImage(im, { x: 40, y: y - h + 10, width: w, height: h }); y -= h + 14;
      } catch (e) { text(cv, db.d.settings.company || 'Blackwater Construction Group', 40, y, { bold: true, size: 13 }); y -= 26; }
      hr(cv, 40, 572, y, acc, 2); y -= 40;
      text(cv, 'Payment application', 40, y, { bold: true, size: 26 }); y -= 26;
      text(cv, `${p.name}${p.number ? ' · Job ' + p.number : ''}`, 40, y, { size: 13, w: 530 }); y -= 16;
      text(cv, [p.address, p.city].filter(Boolean).join(', '), 40, y, { size: 10.5, color: mute, w: 530 }); y -= 40;
      const facts = [['Application', a.sov ? `Application ${r.number}` : a.label], ['Period to', BW.fmtDate(a.period)], ['Owner', BW.ccompany(p.client)], ['Bank or lender', r.lender], ['Contractor', db.d.settings.company || 'Blackwater Construction Group'], ['Date', BW.fmtDate(BW.today())]];
      facts.forEach(([k, v], i) => { const x = 40 + (i % 2) * 270, yy = y - Math.floor(i / 2) * 30; text(cv, k, x, yy, { size: 8.5, color: mute }); text(cv, v || '-', x, yy - 13, { size: 11, w: 255 }); });
      y -= Math.ceil(facts.length / 2) * 30 + 18;
      cv.drawRectangle({ x: 40, y: y - 46, width: 532, height: 58, color: rgb(.95, .96, .97) });
      text(cv, 'Amount requested', 56, y - 8, { size: 9.5, color: mute });
      text(cv, $m(a.requested), 56, y - 32, { bold: true, size: 22 });
      if (exps.length) text(cv, `Backup invoices and receipts: ${$m(BW.sum(exps, e => +e.amount || 0))}`, 556, y - 30, { size: 9.5, color: mute, right: true });
      y -= 84;
      text(cv, 'Contents', 40, y, { bold: true, size: 13 }); y -= 8; hr(cv, 40, 572, y, ink, .8); y -= 18;
      sections.forEach(s => { const a1 = s.start + 2, a2 = s.start + s.n + 1; text(cv, s.title, 40, y, { size: 11 }); text(cv, a1 === a2 ? `Page ${a1}` : `Pages ${a1}-${a2}`, 572, y, { right: true, size: 11 }); y -= 6; hr(cv, 40, 572, y); y -= 16; });
      if (!sections.length) { text(cv, 'Nothing has been added to this packet yet.', 40, y, { size: 11, color: mute }); y -= 22; }
      if (skipped.length) { y -= 10; text(cv, `Not included (attach separately): ${skipped.join(', ')}`, 40, y, { size: 9.5, color: rgb(.7, .2, .15), w: 530 }); }
      const total = out.getPageCount();
      const stamp = T(`${p.number ? p.number + ' ' : ''}${p.name} · ${a.sov ? 'Application ' + r.number : a.label}`).replace(/·/g, '-');
      out.getPages().forEach((pg, i) => {
        if (!i) return;
        const rot = ((pg.getRotation().angle % 360) + 360) % 360;
        if (rot) return;
        const { width } = pg.getSize();
        const s = `${stamp}   Page ${i + 1} of ${total}`;
        pg.drawText(s, { x: width - 24 - font.widthOfTextAtSize(s, 7), y: 10, size: 7, font, color: mute });
      });
      const bytes = await out.save();
      const name = `${(p.number || p.name).replace(/[^\w.-]+/g, '-')} ${a.sov ? 'Pay App ' + r.number : a.label.replace(/[^\w.-]+/g, ' ')} packet.pdf`.replace(/\s+/g, ' ');
      await BW.download(name, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf');
      if (skipped.length) BW.toast(`${skipped.length} file${skipped.length > 1 ? 's' : ''} could not be read and ${skipped.length > 1 ? 'are' : 'is'} listed on the cover`);
      else if (!(window.claude && window.claude.use)) BW.toast(`Packet saved: ${total} pages`);
    } catch (e) {
      console.error(e);
      BW.toast(`The packet could not be built: ${e.message || e}`);
    } finally { btn.disabled = false; btn.innerHTML = label; }
  }

  /* any photo to JPEG bytes (pdf-lib embeds JPEG and PNG; this also flattens WebP, GIF and huge phone photos) */
  async function toJpeg(bytes, type) {
    const url = URL.createObjectURL(new Blob([bytes], { type: type || 'image/jpeg' }));
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('not an image')); i.src = url; });
      const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', .88));
      return { data: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height };
    } finally { URL.revokeObjectURL(url); }
  }
})(window.BW);
