/* Blackwater PM — Subcontracts: each subcontract or PO with its payment ledger
   (work billed, retainage held and released, amount paid, check number, lien waiver).
   Project tool: Subcontracts. Company page: Subcontracts across every job, grouped by trade partner. */
(function (BW) {
  const { esc, db, money, icon } = BW;
  const V = BW.views;
  BW.ui = BW.ui || {};
  const SS = BW.ui.subs = BW.ui.subs || { q: '', pid: '', f: '' };
  const ro = () => BW.sync.readOnly;
  const pctBar = (n, cls = '') => `<span class="bar ${cls}"><i style="width:${BW.clamp(n, 0, 100)}%"></i></span>`;
  const waiverPill = s => !s.pays.length ? '<span class="mute sm">No payments</span>' : s.waiversOut ? BW.pill(`${s.waiversOut} waiver${s.waiversOut > 1 ? 's' : ''} due`, 'warn') : BW.pill('Waivers in', 'ok');

  function row(c, showProject) {
    const s = BW.subStats(c), p = BW.project(c.projectId) || {};
    return `<tr data-sub="${esc(c.id)}" tabindex="0" class="${c.status === 'Void' ? 'done' : ''}">
      <td class="n">${esc(c.number || '')}</td>
      <td class="main">${showProject ? `${BW.dot(p)}<b>${esc(p.number || "")} ${esc(p.name || "")}</b>` : `<b>${esc(BW.ccompany(c.vendor) || BW.cname(c.vendor) || "No company")}</b>`}<div class="mute sm">${esc(c.title)}</div></td>
      <td class="num">${money(s.revised)}${s.co ? `<div class="mute sm">${money(s.original)} + ${money(s.co)} CO</div>` : ''}</td>
      <td class="num">${money(s.billed)}<div class="mute sm">${BW.pct(s.pctBilled)}</div></td>
      <td class="num">${money(s.retainage)}</td>
      <td class="num"><b>${money(s.paid)}</b><div>${pctBar(s.pctPaid, 'ok')}</div></td>
      <td class="num">${money(s.left)}</td>
      <td>${s.last ? esc(BW.fmtDate(s.last.date)) : '<span class="mute">—</span>'}</td>
      <td>${waiverPill(s)}</td></tr>`;
  }
  const HEAD = `<thead><tr><th>#</th><th>Company and scope</th><th class="num">Contract</th><th class="num">Billed</th><th class="num">Retainage held</th><th class="num">Paid</th><th class="num">Left to pay</th><th>Last paid</th><th>Lien waivers</th></tr></thead>`;
  const kpis = list => {
    const T = BW.subTotals(list);
    return BW.kpiStrip([['Committed', money(T.revised)], ['Billed to date', money(T.billed)], ['Paid to date', `${money(T.paid)} <small>${BW.pct(T.revised ? T.paid / T.revised * 100 : 0)}</small>`],
      ['Retainage held', money(T.retainage)], ['Left to pay', money(T.revised - T.paid)], ['Lien waivers due', `${T.waiversOut}`]]);
  };
  const bindRows = el => el.querySelectorAll('[data-sub]').forEach(tr => { tr.onclick = () => BW.openSub(tr.dataset.sub); tr.onkeydown = e => { if (e.key === 'Enter') BW.openSub(tr.dataset.sub); }; });
  const exportCSV = (name, subs) => {
    const rows = [];
    for (const c of subs) {
      const s = BW.subStats(c), p = BW.project(c.projectId) || {};
      if (!s.pays.length) rows.push([p.number, p.name, c.number, BW.ccompany(c.vendor), c.title, s.revised, '', '', '', '', '', '', '']);
      for (const x of s.pays) rows.push([p.number, p.name, c.number, BW.ccompany(c.vendor), c.title, s.revised, x.kind, x.date, x.payApp, x.gross, x.retainage, x.paid, x.checkNo, x.waiver]);
    }
    BW.downloadCSV(name, ['Job', 'Project', 'Subcontract', 'Company', 'Scope', 'Contract', 'Payment type', 'Date paid', 'Sub pay app', 'Billed', 'Retainage', 'Paid', 'Check #', 'Lien waiver'], rows);
  };

  /* ================= project tool ================= */
  V.commitments = (el, pid) => {
    const p = BW.project(pid);
    let list = db.list('commitments', pid);
    const all = list;
    if (SS.f) list = list.filter(c => (c.type || 'Subcontract') === SS.f);
    if (SS.q) { const q = SS.q.toLowerCase(); list = list.filter(c => [c.number, c.title, BW.ccompany(c.vendor), c.code].join(' ').toLowerCase().includes(q)); }
    list = list.slice().sort((a, b) => String(a.number || '').localeCompare(String(b.number || ''), undefined, { numeric: true }));
    el.innerHTML = `${BW.pageHead(p, 'Subcontracts', `<button class="btn" data-csv>${icon('download')} Export payments</button>${ro() ? '' : `<button class="btn primary" data-new>${icon('plus')} New subcontract</button>`}`)}
      ${kpis(all)}
      <div class="toolbar"><label class="srch">${icon('search')}<input type="search" id="subQ" placeholder="Search subcontracts" value="${esc(SS.q)}" aria-label="Search subcontracts"></label>
        <div class="chips">${[['', 'All'], ['Subcontract', 'Subcontracts'], ['Purchase order', 'Purchase orders']].map(([v, l]) => `<button class="chip ${SS.f === v ? 'on' : ''}" data-f="${esc(v)}">${esc(l)} <b>${v ? all.filter(c => (c.type || 'Subcontract') === v).length : all.length}</b></button>`).join('')}</div></div>
      ${list.length ? `<div class="tbl-wrap"><table class="t stack subs">${HEAD}<tbody>${list.map(c => row(c)).join('')}</tbody></table></div>
        <p class="foot mute">Click a subcontract to see its payments, record a new one or release retainage.</p>`
      : `<div class="empty">${icon('contract')}<h3>No subcontracts yet</h3><p>Add each sub's contract amount and retainage, then record payments as they bill.</p>${ro() ? '' : `<button class="btn primary" data-new>${icon('plus')} New subcontract</button>`}</div>`}`;
    bindRows(el);
    el.querySelectorAll('[data-new]').forEach(b => b.onclick = () => BW.editRecord('commitments', null, { pid, defaults: { type: 'Subcontract', retainage: 10, status: 'Executed' }, onSaved: r => setTimeout(() => BW.openSub(r.id), 50) }));
    el.querySelector('[data-csv]').onclick = () => exportCSV(`${p.number} subcontract payments`, all);
    el.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { SS.f = b.dataset.f; V.commitments(el, pid); });
    const q = el.querySelector('#subQ');
    q.oninput = () => { SS.q = q.value; const pos = q.selectionStart; V.commitments(el, pid); const n = el.querySelector('#subQ'); n.focus(); n.setSelectionRange(pos, pos); };
  };

  /* ================= company page: every subcontract, grouped by trade partner ================= */
  V.subs = el => {
    let list = db.d.commitments.filter(c => BW.project(c.projectId));
    const all = list;
    if (SS.pid) list = list.filter(c => c.projectId === SS.pid);
    if (SS.q) { const q = SS.q.toLowerCase(); list = list.filter(c => [c.number, c.title, BW.ccompany(c.vendor), BW.pname(c.projectId)].join(' ').toLowerCase().includes(q)); }
    const by = new Map();
    for (const c of list) { const k = BW.ccompany(c.vendor) || BW.cname(c.vendor) || 'No company'; if (!by.has(k)) by.set(k, []); by.get(k).push(c); }
    const groups = [...by.entries()].map(([k, cs]) => [k, cs, BW.subTotals(cs)]).sort((a, b) => b[2].revised - a[2].revised);
    const projects = db.d.projects.filter(p => all.some(c => c.projectId === p.id));
    el.innerHTML = `<div class="ph"><div><h1>Subcontracts</h1><p class="sub">What every trade partner is owed and has been paid, across all jobs.</p></div>
      <div class="row"><button class="btn" data-csv>${icon('download')} Export payments</button></div></div>
      ${kpis(list)}
      <div class="toolbar"><label class="srch">${icon('search')}<input type="search" id="subQ" placeholder="Search company, scope or job" value="${esc(SS.q)}" aria-label="Search subcontracts"></label>
        <select id="subP" aria-label="Project"><option value="">All projects</option>${projects.map(p => `<option value="${esc(p.id)}" ${SS.pid === p.id ? 'selected' : ''}>${esc(p.number)} ${esc(p.name)}</option>`).join('')}</select></div>
      ${groups.length ? `<div class="tbl-wrap"><table class="t stack subs">${HEAD}<tbody>${groups.map(([k, cs, T]) => `
        <tr class="grp"><td></td><td class="main"><b>${esc(k)}</b><div class="mute sm">${cs.length} contract${cs.length > 1 ? 's' : ''}</div></td><td class="num"><b>${money(T.revised)}</b></td><td class="num">${money(T.billed)}</td><td class="num">${money(T.retainage)}</td><td class="num"><b>${money(T.paid)}</b></td><td class="num"><b>${money(T.revised - T.paid)}</b></td><td></td><td>${T.waiversOut ? BW.pill(`${T.waiversOut} due`, 'warn') : ''}</td></tr>
        ${cs.map(c => row(c, true)).join('')}`).join('')}</tbody></table></div>`
      : `<div class="empty">${icon('contract')}<h3>No subcontracts${SS.q || SS.pid ? ' match' : ' yet'}</h3><p>Add subcontracts from a project's Subcontracts page.</p></div>`}`;
    bindRows(el);
    el.querySelector('[data-csv]').onclick = () => exportCSV('Subcontract payments', list);
    el.querySelector('#subP').onchange = e => { SS.pid = e.target.value; V.subs(el); };
    const q = el.querySelector('#subQ');
    q.oninput = () => { SS.q = q.value; const pos = q.selectionStart; V.subs(el); const n = el.querySelector('#subQ'); n.focus(); n.setSelectionRange(pos, pos); };
  };

  /* ================= ledger drawer ================= */
  BW.openSub = id => {
    const c = db.get('commitments', id);
    if (!c) return;
    const s = BW.subStats(c), p = BW.project(c.projectId) || {};
    const body = `
      <div class="ledger">
        <div><span>Contract</span><b>${money(s.revised)}</b>${s.co ? `<small>${money(s.original)} + ${money(s.co)} in change orders</small>` : `<small>Retainage ${esc(c.retainage || 0)}%</small>`}</div>
        <div><span>Billed to date</span><b>${money(s.billed)}</b><small>${BW.pct(s.pctBilled)} of contract</small></div>
        <div><span>Retainage held</span><b>${money(s.retainage)}</b><small>${s.retainage > 0 ? 'Owed at release' : 'None held'}</small></div>
        <div><span>Paid to date</span><b>${money(s.paid)}</b><small>${pctBar(s.pctPaid, 'ok')}</small></div>
        <div><span>Left to pay</span><b>${money(s.left)}</b><small>${money(s.balance)} not yet billed</small></div>
      </div>
      ${ro() ? '' : `<div class="row"><button type="button" class="btn primary sm" data-pay>${icon('plus')} Record payment</button>${s.retainage > 0.005 ? `<button type="button" class="btn sm" data-release>${icon('pay')} Release retainage</button>` : ''}<button type="button" class="btn sm" data-edit>${icon('settings')} Edit subcontract</button></div>`}
      <h3 class="dh">Payments</h3>
      ${s.pays.length ? `<div class="tbl-wrap"><table class="t ptab"><thead><tr><th>Date</th><th class="num">Billed</th><th class="num">Retainage</th><th class="num">Paid</th><th>Waiver</th></tr></thead>
        <tbody>${s.pays.map(x => `<tr data-payid="${esc(x.id)}" tabindex="0"><td><b>${esc(BW.fmtDate(x.date))}</b><div class="mute sm">${esc([x.kind !== 'Progress payment' ? x.kind : '', x.payApp ? 'App ' + x.payApp : '', x.checkNo ? (x.method || 'Check') + ' ' + x.checkNo : ''].filter(Boolean).join(' · '))}</div></td><td class="num">${money(x.gross)}</td><td class="num">${money(x.retainage)}</td><td class="num"><b>${money(x.paid)}</b></td>
          <td>${x.waiver === 'Unconditional received' ? BW.pill('Uncond.', 'ok') : x.waiver === 'Conditional received' ? BW.pill('Cond.', 'warn') : (+x.paid > 0 ? BW.pill('Missing', 'bad') : '')}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td>Totals</td><td class="num">${money(s.billed)}</td><td class="num">${money(s.retainage)}</td><td class="num">${money(s.paid)}</td><td></td></tr></tfoot></table></div><p class="foot mute">Lien waivers: Cond. means the conditional waiver is in, Uncond. means the unconditional waiver is in.</p>`
      : `<p class="mute">No payments yet.${(+c.billed || 0) ? ` This subcontract shows ${money(c.billed)} billed from before payments were tracked.` : ''}</p>`}
      ${c.notes ? `<h3 class="dh">Notes</h3><p class="prewrap">${esc(c.notes)}</p>` : ''}`;
    const form = BW.drawer.open({ title: `${c.number ? c.number + ' ' : ''}${BW.ccompany(c.vendor) || c.title}`, sub: `${esc(p.number || '')} · ${esc(p.name || '')} · ${esc(c.title)}`, body });
    const q = sel => form.querySelector(sel);
    if (q('[data-pay]')) q('[data-pay]').onclick = () => BW.editPayment(c, null);
    if (q('[data-release]')) q('[data-release]').onclick = () => BW.editPayment(c, null, 'Retainage release');
    if (q('[data-edit]')) q('[data-edit]').onclick = () => BW.editRecord('commitments', c, { onSaved: () => setTimeout(() => BW.openSub(c.id), 50) });
    form.querySelectorAll('[data-payid]').forEach(tr => { const open = () => !ro() && BW.editPayment(c, db.get('subPayments', tr.dataset.payid)); tr.onclick = open; tr.onkeydown = e => { if (e.key === 'Enter') open(); }; });
  };

  BW.editPayment = (c, pay, kind) => {
    const reg = BW.REG.subPayments, s = BW.subStats(c);
    const rate = +c.retainage || 0;
    const isNew = !pay;
    const base = pay || { kind: kind || 'Progress payment', date: BW.today(), payApp: String(s.pays.filter(x => x.kind !== 'Retainage release').length + 1), method: 'Check', waiver: 'Not received' };
    if (isNew && base.kind === 'Retainage release') Object.assign(base, { gross: 0, retainage: -Math.round(s.retainage * 100) / 100, paid: Math.round(s.retainage * 100) / 100, payApp: '' });
    const form = BW.drawer.open({
      title: isNew ? (base.kind === 'Retainage release' ? 'Release retainage' : 'Record payment') : 'Edit payment',
      sub: `${esc(BW.ccompany(c.vendor) || '')} · ${esc(c.title)} · ${rate}% retainage`,
      saveLabel: isNew ? 'Save payment' : 'Save changes',
      body: `<div class="grid-f">${reg.fields.map(f => BW.fieldHtml(f, base[f.k], reg)).join('')}</div>
        <p class="sm mute" id="payNote">Billed ${money(s.billed)} of ${money(s.revised)} so far. Retainage fills in at ${rate}% and the amount paid fills in as billed less retainage; change either if the check was different.</p>`,
      onSave: f => {
        const v = BW.readForm(reg.fields, f);
        const rec = Object.assign({}, pay || {}, v, { projectId: c.projectId, commitmentId: c.id });
        const after = s.billed - (+(pay && pay.gross) || 0) + (+rec.gross || 0);
        db.put('subPayments', rec);
        BW.toast(after > s.revised + .005 ? `Saved. Billing is now ${money(after - s.revised)} over the contract.` : 'Payment saved');
        setTimeout(() => BW.openSub(c.id), 50);
        BW.app.render();
      },
      onDelete: isNew ? null : () => {
        const undo = db.del('subPayments', pay.id);
        BW.toast('Payment deleted', () => { undo(); setTimeout(() => BW.openSub(c.id), 50); });
        setTimeout(() => BW.openSub(c.id), 50);
        BW.app.render();
      },
    });
    const g = form.querySelector('[name=gross]'), r = form.querySelector('[name=retainage]'), pd = form.querySelector('[name=paid]'), k = form.querySelector('[name=kind]');
    let rTouched = !isNew, pTouched = !isNew;
    const fill = () => {
      const gross = +g.value || 0;
      if (!rTouched) r.value = (Math.round(gross * rate) / 100).toFixed(2);
      if (!pTouched) pd.value = (gross - (+r.value || 0)).toFixed(2);
    };
    g.addEventListener('input', fill);
    r.addEventListener('input', () => { rTouched = true; if (!pTouched) pd.value = ((+g.value || 0) - (+r.value || 0)).toFixed(2); });
    pd.addEventListener('input', () => { pTouched = true; });
    k.addEventListener('change', () => {
      if (k.value === 'Retainage release') { g.value = 0; r.value = (-s.retainage).toFixed(2); pd.value = s.retainage.toFixed(2); rTouched = pTouched = true; }
    });
  };
})(window.BW);
