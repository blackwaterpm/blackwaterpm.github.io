/* Blackwater PM — AIA G702/G703: schedule of values and pay applications for each job.
   Lines live in `sov`, applications in `payApps` (lines: { [lineId]: { e: work this period, f: materials presently stored } }).
   Every number on this page comes from BW.sovCalc in store.js. */
(function (BW) {
  const { esc, db, money, icon } = BW;
  const V = BW.views;
  BW.ui = BW.ui || {};
  const SV = BW.ui.sov = BW.ui.sov || { sel: {} };
  const ro = () => BW.sync.readOnly;
  const STATUSES = BW.PAY_STATUSES;
  const TONE = BW.PAY_TONE;
  const r2 = n => Math.round((+n || 0) * 100) / 100;
  const endOfMonth = () => { const d = new Date(); return BW.iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)); };
  const num = v => { const n = parseFloat(String(v).replace(/[$,\s]/g, '').replace(/^\((.*)\)$/, '-$1')); return isFinite(n) ? n : NaN; };

  V.sov = (el, pid) => {
    const p = BW.project(pid);
    const calc = BW.sovCalc(pid, SV.sel[pid]);
    const { lines, apps, cur, k } = calc;
    const a = cur.a;
    const edit = !!a && a.status === 'Draft' && !ro();
    const fin = BW.fin(pid);
    const T = cur.T;
    const diff = fin.revisedContract ? calc.contractToDate - fin.revisedContract : 0;
    const latest = calc.perApp[calc.perApp.length - 1];
    const heldNow = latest ? latest.T.I : 0;

    el.innerHTML = `${BW.pageHead(p, 'Schedule of values', `${lines.length ? `<button class="btn" data-csv>${icon('download')} Export G703</button><button class="btn" data-print>${icon('print')} Print or save</button>` : ''}${ro() || !lines.length ? '' : `<button class="btn primary" data-newapp>${icon('plus')} New pay application</button>`}`)}
      ${lines.length ? `${BW.kpiStrip([
        ['Contract sum to date', money(calc.contractToDate)],
        ['Completed and stored', `${money(latest ? latest.T.G : 0)} <small>${BW.pct(calc.contractToDate ? (latest ? latest.T.G : 0) / calc.contractToDate * 100 : 0)}</small>`],
        ['Retainage held by owner', money(heldNow)],
        ['Paid by owner', `${money(calc.ownerPaid)} <small>${BW.pct(calc.contractToDate ? calc.ownerPaid / calc.contractToDate * 100 : 0)}</small>`],
        ['Left to be paid', money(calc.contractToDate - calc.ownerPaid)],
        ['Balance to finish', money(latest ? latest.T.H : calc.contractToDate)],
      ])}
      ${Math.abs(diff) > .5 ? `<p class="note warn">The schedule of values totals ${money(calc.contractToDate)}, which is ${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than the contract on file (${money(fin.revisedContract)}).</p>` : ''}
      <div class="apps" role="tablist" aria-label="Pay applications">${apps.length ? apps.map((x, i) => `<button role="tab" aria-selected="${i === k}" class="papp ${i === k ? 'on' : ''}" data-app="${i}"><b>App ${esc(x.number)}</b><span>${esc(BW.fmtDate(x.periodTo))}</span>${BW.pill(x.status, TONE[x.status])}</button>`).join('') : '<p class="mute">No pay applications yet. The table shows the schedule of values with nothing billed.</p>'}</div>
      <div class="sovgrid">
        <section class="card flush g703"><header class="ch pad"><h2>${a ? `Continuation sheet, application ${esc(a.number)}` : 'Schedule of values'}</h2><span class="mute sm">${edit ? 'Type this period\'s work, stored materials, or a % complete to date.' : a ? `${esc(a.status)}. Set it back to Draft to change amounts.` : ''}</span></header>
          <div class="tbl-wrap bare"><table class="t sov">
            <thead><tr><th>Item</th><th>Description of work</th><th class="num">Scheduled value</th><th class="num">From previous</th><th class="num">This period</th><th class="num">Materials stored</th><th class="num">Completed and stored to date</th><th class="num">%</th><th class="num">Balance to finish</th><th class="num">Retainage</th><th class="num">Paid to date</th><th class="num">Left to pay</th></tr></thead>
            <tbody>${cur.rows.map(r => `<tr class="${r.l.coId ? 'co' : ''}">
              <td class="n">${esc(r.l.item || '')}</td>
              <td class="main"><button class="linkish" data-line="${esc(r.l.id)}">${esc(r.l.description || 'Untitled line')}</button>${r.l.coId ? ' <span class="tag info">Change order</span>' : ''}</td>
              <td class="num">${money(r.C)}</td>
              <td class="num">${money(r.D)}</td>
              <td class="num">${edit ? `<input class="cin" data-e="${esc(r.l.id)}" value="${r.E ? r2(r.E) : ''}" inputmode="decimal" aria-label="This period, ${esc(r.l.description)}">` : money(r.E)}</td>
              <td class="num">${edit ? `<input class="cin" data-f="${esc(r.l.id)}" value="${r.F ? r2(r.F) : ''}" inputmode="decimal" aria-label="Materials stored, ${esc(r.l.description)}">` : money(r.F)}</td>
              <td class="num"><b>${money(r.G)}</b></td>
              <td class="num">${edit ? `<input class="cin pct" data-p="${esc(r.l.id)}" value="${r.C ? Math.round(r.pct * 10) / 10 : ''}" inputmode="decimal" aria-label="Percent complete, ${esc(r.l.description)}">` : `${BW.bar(r.pct)} ${Math.round(r.pct)}%`}</td>
              <td class="num">${money(r.H)}</td>
              <td class="num">${money(r.I)}</td>
              <td class="num pos">${money(r.paid)}</td>
              <td class="num">${money(r.left)}</td></tr>`).join('')}</tbody>
            <tfoot><tr><td></td><td>Grand total</td><td class="num">${money(T.C)}</td><td class="num">${money(T.D)}</td><td class="num">${money(T.E)}</td><td class="num">${money(T.F)}</td><td class="num">${money(T.G)}</td><td class="num">${BW.pct(T.C ? T.G / T.C * 100 : 0)}</td><td class="num">${money(T.H)}</td><td class="num">${money(T.I)}</td><td class="num">${money(T.paid)}</td><td class="num">${money(T.C - T.paid)}</td></tr></tfoot>
          </table></div>
          ${ro() ? '' : `<div class="row pad">${linesButtons()}</div>`}
        </section>
        ${a ? g702(calc, cur, a, p) : ''}
      </div>
      <p class="foot mute">Paid to date spreads each paid application back over the lines it billed, less retainage. If the owner paid less than the amount due, each line gets the same share.</p>`
      : `<div class="empty">${icon('receipt')}<h3>No schedule of values yet</h3><p>Paste it from Excel, build it from this job's budget, or add lines one at a time. Then create a pay application each month and track what the owner has paid on every line.</p>${ro() ? '' : `<div class="row center">${linesButtons()}</div>`}</div>`}`;

    function linesButtons() {
      return `<button class="btn sm" data-addline>${icon('plus')} Add line</button><button class="btn sm" data-paste>${icon('copy')} Paste from Excel</button><button class="btn sm" data-frombudget>${icon('dollar')} Build from budget</button>${db.list('changeOrders', pid).some(c => c.status === 'Approved' && !lines.some(l => l.coId === c.id)) ? `<button class="btn sm" data-cos>${icon('swap')} Add approved change orders</button>` : ''}`;
    }
    const $ = s => el.querySelector(s), $$ = s => el.querySelectorAll(s);
    const rerender = () => setTimeout(() => {
      const ae = document.activeElement, key = ae && ae.dataset && ['e', 'f', 'p'].map(x => ae.dataset[x] ? x + ':' + ae.dataset[x] : '').join('');
      V.sov(el, pid);
      if (key) { const [x, id] = key.split(':'); const n = el.querySelector(`[data-${x}="${id}"]`); if (n) { n.focus(); n.select(); } }
    }, 0);
    $$('[data-app]').forEach(b => b.onclick = () => { SV.sel[pid] = +b.dataset.app; V.sov(el, pid); });
    $$('[data-line]').forEach(b => b.onclick = () => !ro() && editLine(pid, db.get('sov', b.dataset.line)));
    $$('[data-addline]').forEach(b => b.onclick = () => editLine(pid, null));
    $$('[data-paste]').forEach(b => b.onclick = () => paste(pid));
    $$('[data-frombudget]').forEach(b => b.onclick = () => fromBudget(pid));
    $$('[data-cos]').forEach(b => b.onclick = () => addCOs(pid));
    if ($('[data-newapp]')) $('[data-newapp]').onclick = () => newApp(pid, calc);
    if ($('[data-csv]')) $('[data-csv]').onclick = () => exportG703(p, calc, cur);
    if ($('[data-print]')) $('[data-print]').onclick = () => BW.printView(el, `${p.number} G703 app ${a ? a.number : ''}`);

    /* editable cells */
    const save = (lineId, patch) => {
      const app = JSON.parse(JSON.stringify(db.get('payApps', a.id)));
      app.lines = app.lines || {};
      const v = app.lines[lineId] = Object.assign({ e: 0, f: 0 }, app.lines[lineId], patch);
      if (!v.e && !v.f) delete app.lines[lineId];
      db.put('payApps', app);
      rerender();
    };
    $$('[data-e]').forEach(i => i.onchange = () => { const v = i.value.trim() === '' ? 0 : num(i.value); if (isNaN(v)) { BW.toast('Enter an amount'); return; } save(i.dataset.e, { e: r2(v) }); });
    $$('[data-f]').forEach(i => i.onchange = () => { const v = i.value.trim() === '' ? 0 : num(i.value); if (isNaN(v)) { BW.toast('Enter an amount'); return; } save(i.dataset.f, { f: r2(v) }); });
    $$('[data-p]').forEach(i => i.onchange = () => {
      const r = cur.rows.find(x => x.l.id === i.dataset.p);
      const v = num(i.value);
      if (isNaN(v) || !r) { BW.toast('Enter a percent'); return; }
      save(r.l.id, { e: r2(r.C * BW.clamp(v, 0, 100) / 100 - r.D - r.F) });
    });
    $$('.cin').forEach(i => i.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); const all = [...el.querySelectorAll(`.cin[data-${Object.keys(i.dataset)[0]}]`)]; const n = all[all.indexOf(i) + 1]; i.dispatchEvent(new Event('change')); if (n) setTimeout(() => { const m = el.querySelector(`[data-${Object.keys(n.dataset)[0]}="${Object.values(n.dataset)[0]}"]`); if (m) { m.focus(); m.select(); } }, 20); } });

    /* G702 controls */
    $$('[data-g]').forEach(i => i.onchange = () => {
      const app = JSON.parse(JSON.stringify(db.get('payApps', a.id)));
      let v = i.value;
      if (['retWork', 'retStored', 'paidAmount'].includes(i.dataset.g)) { v = i.value === '' ? '' : num(i.value); if (v !== '' && isNaN(v)) { BW.toast('Enter a number'); return; } }
      app[i.dataset.g] = v;
      if (i.dataset.g === 'status') { BW.setPayStatus({ col: 'payApps', id: a.id, requested: cur.due }, v); BW.toast(`Application ${a.number} marked ${v}`); V.sov(el, pid); return; }
      db.put('payApps', app);
      BW.toast(i.dataset.g === 'status' ? `Application ${app.number} marked ${v}` : 'Saved');
      V.sov(el, pid);
    });
    if ($('[data-delapp]')) $('[data-delapp]').onclick = async () => {
      if (!(await BW.confirmBox(`Delete application ${a.number}?`, 'Its amounts are removed from the schedule of values. Earlier applications stay as they are.', 'Delete application'))) return;
      const undo = db.del('payApps', a.id);
      SV.sel[pid] = null;
      BW.toast(`Application ${a.number} deleted`, () => { undo(); V.sov(el, pid); });
      V.sov(el, pid);
    };
  };

  function g702(calc, cur, a, p) {
    const T = cur.T, isLast = calc.k === calc.apps.length - 1, dis = ro() ? 'disabled' : '';
    const L = [
      ['1', 'Original contract sum', calc.original],
      ['2', 'Net change by change orders', calc.coSum],
      ['3', 'Contract sum to date', calc.contractToDate],
      ['4', 'Total completed and stored to date', T.G],
      ['5a', `Retainage, ${r2(cur.rw * 100)}% of completed work`, (T.D + T.E) * cur.rw],
      ['5b', `Retainage, ${r2(cur.rs * 100)}% of stored material`, T.F * cur.rs],
      ['6', 'Total earned less retainage', T.earned],
      ['7', 'Less previous certificates for payment', cur.line7],
      ['8', 'Current payment due', cur.due, 'big'],
      ['9', 'Balance to finish, including retainage', calc.contractToDate - T.earned],
    ];
    return `<section class="card g702"><header class="ch"><h2>Application ${esc(a.number)} summary</h2>${BW.pill(a.status, TONE[a.status])}</header>
      <p class="sm"><a href="#p-${esc(p.id)}-payapps" onclick="BW.openPacket('${esc(a.id)}')">${icon('doc')} Packet for the bank: invoices, lien waivers and backup</a></p>
      <p class="mute sm">G702 for ${esc(p.name)}, period to ${esc(BW.fmtDate(a.periodTo))}</p>
      <dl class="g7">${L.map(([n, l, v, c]) => `<div class="${c || ''}"><dt><span>${n}</span>${esc(l)}</dt><dd>${money(v)}</dd></div>`).join('')}</dl>
      <div class="grid-f">
        <div class="fld half"><label for="gSt">Status</label><select id="gSt" data-g="status" ${dis}>${STATUSES.map(s => `<option ${s === a.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
        <div class="fld half"><label for="gPt">Period to</label><input type="date" id="gPt" data-g="periodTo" value="${esc(a.periodTo || '')}" ${dis}></div>
        <div class="fld half"><label for="gAd">Application date</label><input type="date" id="gAd" data-g="appDate" value="${esc(a.appDate || '')}" ${dis}></div>
        <div class="fld q"><label for="gRw">Retainage %</label><input id="gRw" data-g="retWork" inputmode="decimal" value="${esc(a.retWork ?? 10)}" ${dis}></div>
        <div class="fld q"><label for="gRs">Stored %</label><input id="gRs" data-g="retStored" inputmode="decimal" value="${esc(a.retStored ?? a.retWork ?? 10)}" ${dis}></div>
        ${a.status === 'Paid' ? `<div class="fld half"><label for="gPa">Amount paid by owner</label><input id="gPa" data-g="paidAmount" inputmode="decimal" value="${esc(a.paidAmount ?? '')}" ${dis}></div>
        <div class="fld half"><label for="gPd">Date paid</label><input type="date" id="gPd" data-g="paidDate" value="${esc(a.paidDate || '')}" ${dis}></div>` : ''}
        <div class="fld"><label for="gNo">Notes</label><textarea id="gNo" data-g="notes" rows="2" ${dis}>${esc(a.notes || '')}</textarea></div>
      </div>
      ${a.status === 'Paid' && Math.abs((+a.paidAmount || 0) - cur.due) > .5 ? `<p class="note warn">Owner paid ${money(a.paidAmount)} against ${money(cur.due)} due (${money(cur.due - (+a.paidAmount || 0))} short).</p>` : ''}
      ${!ro() && isLast ? `<button class="btn ghost danger-t sm" data-delapp>${icon('trash')} Delete application ${esc(a.number)}</button>` : ''}
    </section>`;
  }

  function newApp(pid, calc) {
    const draft = calc.apps.find(x => x.status === 'Draft');
    if (draft) { SV.sel[pid] = calc.apps.indexOf(draft); BW.toast(`Application ${draft.number} is still a draft. Finish it first.`); BW.app.render(); return; }
    const last = calc.apps[calc.apps.length - 1];
    const n = (last ? +last.number || calc.apps.length : 0) + 1;
    db.put('payApps', { projectId: pid, number: n, periodTo: endOfMonth(), appDate: BW.today(), status: 'Draft', retWork: last ? last.retWork ?? 10 : 10, retStored: last ? last.retStored ?? last.retWork ?? 10 : 10, lines: {}, paidAmount: '', paidDate: '' });
    SV.sel[pid] = null;
    BW.toast(`Application ${n} started. Fill in this period's work.`);
    BW.app.render();
  }

  function editLine(pid, line) {
    const fields = [BW.F('item', 'Item no.', 'text', { half: 1 }), BW.F('code', 'Cost code', 'code', { half: 1 }), BW.F('description', 'Description of work', 'text', { req: 1 }), BW.F('scheduled', 'Scheduled value', 'money', { half: 1, req: 1 })];
    const lines = BW.sovLines(pid);
    const base = line || { item: String(lines.length + 1), order: (lines.length ? Math.max(...lines.map(l => +l.order || 0)) : 0) + 1 };
    const billed = line && db.list('payApps', pid).some(a => a.lines && a.lines[line.id] && (+a.lines[line.id].e || +a.lines[line.id].f));
    BW.drawer.open({
      title: line ? `Line ${line.item || ''}` : 'New line', saveLabel: line ? 'Save line' : 'Add line',
      body: `<div class="grid-f">${fields.map(f => BW.fieldHtml(f, base[f.k], {})).join('')}</div>${billed ? '<p class="note warn">This line has been billed. Changing its scheduled value changes the percent complete on every application.</p>' : ''}`,
      onSave: form => { db.put('sov', Object.assign({}, line || {}, base, BW.readForm(fields, form), { projectId: pid })); BW.toast(line ? 'Line saved' : 'Line added'); BW.app.render(); },
      onDelete: line ? async () => {
        if (billed && !(await BW.confirmBox('Delete a billed line?', 'Amounts billed on this line in every application are removed with it.', 'Delete line'))) return;
        const undo = db.del('sov', line.id); BW.toast('Line deleted', undo); BW.app.render();
      } : null,
    });
  }

  function parseRows(txt) {
    const out = [];
    for (const raw of txt.split(/\r?\n/)) {
      if (!raw.trim()) continue;
      let cells = raw.includes('\t') ? raw.split('\t') : raw.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
      cells = cells.map(c => c.trim().replace(/^"|"$/g, '')).filter((c, i, a) => c !== '' || i < a.length - 1);
      let ai = -1;
      for (let i = cells.length - 1; i >= 0; i--) if (cells[i] !== '' && !isNaN(num(cells[i])) && /\d/.test(cells[i])) { ai = i; break; }
      if (ai < 1) continue;
      const amt = num(cells[ai]);
      const before = cells.slice(0, ai).filter(Boolean);
      let item = '';
      if (before.length > 1 && /^[\w.-]{1,8}$/.test(before[0])) item = before.shift();
      const description = before.join(' ').trim();
      if (!description || /scheduled value|description of work/i.test(description)) continue;
      out.push({ item, description, scheduled: r2(amt) });
    }
    return out;
  }
  function paste(pid) {
    const form = BW.drawer.open({
      title: 'Paste a schedule of values', saveLabel: 'Add lines',
      body: `<p class="mute sm">Copy the rows from Excel (item number, description, scheduled value) and paste them here. Header and total rows are skipped.</p>
        <div class="fld"><label for="sovPaste">Rows</label><textarea id="sovPaste" rows="10" placeholder="1&#9;General conditions&#9;48,500&#10;2&#9;Site work&#9;212,000"></textarea></div><div id="sovPrev" class="sm"></div>`,
      onSave: () => {
        const rows = parseRows(form.querySelector('#sovPaste').value);
        if (!rows.length) { BW.toast('No rows with an amount were found'); return false; }
        const lines = BW.sovLines(pid);
        let order = lines.length ? Math.max(...lines.map(l => +l.order || 0)) : 0;
        rows.forEach((r, i) => db.put('sov', { projectId: pid, item: r.item || String(lines.length + i + 1), description: r.description, scheduled: r.scheduled, order: ++order }));
        BW.toast(`${rows.length} line${rows.length > 1 ? 's' : ''} added, ${money(BW.sum(rows, 'scheduled'))}`);
        BW.app.render();
      },
    });
    const ta = form.querySelector('#sovPaste'), pv = form.querySelector('#sovPrev');
    ta.oninput = () => { const rows = parseRows(ta.value); pv.innerHTML = rows.length ? `<b>${rows.length} line${rows.length > 1 ? 's' : ''}, ${money(BW.sum(rows, 'scheduled'))}</b><ul class="plist">${rows.slice(0, 6).map(r => `<li>${esc(r.item)} ${esc(r.description)} <span class="mute">${money(r.scheduled)}</span></li>`).join('')}${rows.length > 6 ? `<li class="mute">and ${rows.length - 6} more</li>` : ''}</ul>` : ''; };
  }
  async function fromBudget(pid) {
    const f = BW.fin(pid);
    const rows = f.rows.filter(r => r.revised > 0);
    if (!rows.length) { BW.toast('This job has no budget yet. Add budget lines first, or paste the SOV from Excel.'); return; }
    const total = BW.sum(rows, 'revised');
    const target = f.contract || total;
    if (BW.sovLines(pid).length && !(await BW.confirmBox('Add lines from the budget?', 'Lines are added after the ones already on the schedule of values.', 'Add lines'))) return;
    let left = r2(target), order = BW.sovLines(pid).length;
    rows.forEach((r, i) => {
      const v = i === rows.length - 1 ? left : r2(Math.round(r.revised / total * target));
      left = r2(left - v);
      db.put('sov', { projectId: pid, item: String(++order), description: r.name, code: r.code, scheduled: v, order });
    });
    BW.toast(f.contract ? `${rows.length} lines added. Overhead and fee are spread across them to match the ${money(f.contract)} contract.` : `${rows.length} lines added at budget cost. Enter the contract on the project to spread fee across them.`);
    BW.app.render();
  }
  function addCOs(pid) {
    const lines = BW.sovLines(pid);
    const cos = db.list('changeOrders', pid).filter(c => c.status === 'Approved' && !lines.some(l => l.coId === c.id));
    let order = lines.length ? Math.max(...lines.map(l => +l.order || 0)) : 0;
    cos.forEach(c => db.put('sov', { projectId: pid, item: `CO ${c.number || ''}`.trim(), description: c.title || 'Change order', code: c.code || '', scheduled: +c.amount || 0, coId: c.id, order: ++order }));
    BW.toast(`${cos.length} change order${cos.length > 1 ? 's' : ''} added as lines`);
    BW.app.render();
  }
  function exportG703(p, calc, cur) {
    const a = cur.a;
    const rows = cur.rows.map(r => [r.l.item, r.l.description, r2(r.C), r2(r.D), r2(r.E), r2(r.F), r2(r.G), Math.round(r.pct * 10) / 10, r2(r.H), r2(r.I), r2(r.paid), r2(r.left)]);
    const T = cur.T;
    rows.push(['', 'Grand total', r2(T.C), r2(T.D), r2(T.E), r2(T.F), r2(T.G), T.C ? Math.round(T.G / T.C * 1000) / 10 : 0, r2(T.H), r2(T.I), r2(T.paid), r2(T.C - T.paid)]);
    if (a) rows.push([], ['', 'Current payment due (G702 line 8)', r2(cur.due)], ['', 'Less previous certificates (line 7)', r2(cur.line7)], ['', 'Total earned less retainage (line 6)', r2(T.earned)]);
    BW.downloadCSV(`${p.number} G703${a ? ' app ' + a.number : ''}`, ['Item', 'Description of work', 'Scheduled value', 'From previous application', 'This period', 'Materials presently stored', 'Total completed and stored to date', '% complete', 'Balance to finish', 'Retainage', 'Paid to date', 'Left to pay'], rows);
  }
})(window.BW);
