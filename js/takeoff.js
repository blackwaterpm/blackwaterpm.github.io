/* Blackwater PM — Takeoff pricing: unit prices on plan measurements, extended costs and totals.
   A price lives on the measurement itself in the plan record: sheets[page].marks[i] = { t, pts, name, price, code }.
   price is dollars per unit (lf for lengths, sf for areas, ea for counts). code is an optional cost code.
   Nothing is priced until someone types a price. */
(function (BW) {
  const { esc, db, icon } = BW;
  const V = BW.views;

  const UNIT = { len: 'lf', area: 'sf', count: 'ea' };
  const KIND = { len: 'Length', area: 'Area', count: 'Count' };
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const polyLen = pts => pts.slice(1).reduce((t, p, i) => t + dist(pts[i], p), 0);
  const polyArea = pts => Math.abs(pts.reduce((t, p, i) => { const q = pts[(i + 1) % pts.length]; return t + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

  /** Quantity in lf, sf or ea. null when a length or area has no sheet scale yet. */
  const qty = (m, sh) => {
    const k = (sh && sh.ftPerUnit) || 0;
    if (m.t === 'count') return m.pts.length;
    if (!k) return null;
    return m.t === 'len' ? polyLen(m.pts) * k : polyArea(m.pts) * k * k;
  };
  const hasPrice = m => m.price !== undefined && m.price !== null && m.price !== '' && isFinite(+m.price);
  /** Extended cost, or null when there is no price or no quantity. */
  const cost = (m, sh) => { if (!hasPrice(m)) return null; const q = qty(m, sh); return q == null ? null : q * +m.price; };
  const fmtPrice = n => `$${(+n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fmtQty = (q, unit) => q == null ? '—' : `${(unit === 'ea' ? Math.round(q) : Math.round(q * 10) / 10).toLocaleString('en-US')} ${unit}`;
  const label = (m, i) => m.name || `${KIND[m.t]} ${i + 1}`;
  const keyOf = s => String(s || '').trim().toLowerCase();

  /** Every measurement in a job, one row each. */
  const items = pid => {
    const out = [];
    for (const rec of db.list('plans', pid)) {
      for (const [page, sh] of Object.entries(rec.sheets || {})) {
        (sh.marks || []).forEach((m, i) => {
          if (!UNIT[m.t]) return;
          out.push({ rec, page: +page, i, m, sh, name: label(m, i), unit: UNIT[m.t], qty: qty(m, sh), price: hasPrice(m) ? +m.price : null, cost: cost(m, sh), code: m.code || '' });
        });
      }
    }
    return out;
  };
  /** The price and cost code already given to another measurement with the same name in this job. */
  const remembered = (pid, name, t) => {
    const k = keyOf(name);
    if (!k) return null;
    const hit = items(pid).filter(x => keyOf(x.m.name) === k && x.m.t === t && x.price != null).pop();
    return hit ? { price: hit.price, code: hit.code } : null;
  };
  /** Change one measurement in place. */
  const setMark = (recId, page, i, patch) => {
    if (BW.sync.readOnly) return;
    const r = JSON.parse(JSON.stringify(db.get('plans', recId)));
    const m = r && r.sheets && r.sheets[page] && r.sheets[page].marks && r.sheets[page].marks[i];
    if (!m) return;
    Object.assign(m, patch);
    db.put('plans', r);
  };
  /** Read a typed price: '' clears it, a bad value returns undefined. */
  const readPrice = s => {
    s = String(s || '').replace(/[$,\s]/g, '');
    if (!s) return '';
    const n = Number(s);
    return isFinite(n) && n >= 0 ? Math.round(n * 10000) / 10000 : undefined;
  };
  /** Priced total of one sheet page. */
  const sheetTotal = sh => BW.sum((sh && sh.marks) || [], m => cost(m, sh) || 0);

  BW.takeoff = { UNIT, qty, cost, hasPrice, fmtPrice, fmtQty, items, remembered, setMark, readPrice, sheetTotal };

  /* ================= job takeoff page ================= */
  const TS = BW.ui.takeoff = BW.ui.takeoff || { by: 'code' };

  V.takeoff = (el, pid) => {
    const p = BW.project(pid);
    const ro = BW.sync.readOnly;
    const all = items(pid);
    const priced = all.filter(x => x.cost != null);
    const noScale = all.filter(x => x.qty == null).length;
    const total = BW.sum(priced, 'cost');
    const budget = Object.fromEntries(BW.fin(pid).rows.map(r => [r.code, r.revised]));
    const codes = db.d.costCodes;
    const byCode = TS.by === 'code';
    const keyFn = byCode ? x => x.code : x => x.rec.id;
    const groupLabel = (k, list) => byCode ? (k ? `${k} ${BW.codeName(k)}` : 'No cost code') : `${list[0].rec.number ? list[0].rec.number + ' ' : ''}${list[0].rec.title}`;
    const keys = [...new Set(all.map(keyFn))].sort((a, b) => byCode ? (!a) - (!b) || a.localeCompare(b) : 0);
    const groups = keys.map(k => { const list = all.filter(x => keyFn(x) === k); return { k, list, label: groupLabel(k, list), total: BW.sum(list, x => x.cost || 0) }; });

    const codeSel = x => `<select class="cin tk-code" data-code="${esc(x.rec.id)}:${x.page}:${x.i}" aria-label="Cost code, ${esc(x.name)}" ${ro ? 'disabled' : ''}><option value="">—</option>${codes.map(c => `<option value="${esc(c.code)}" ${c.code === x.code ? 'selected' : ''}>${esc(c.code)} ${esc(c.name)}</option>`).join('')}</select>`;
    const row = x => `<tr>
      <td class="n">${esc(x.rec.number || x.rec.title)}${x.rec.pages > 1 ? ` p${x.page}` : ''}</td>
      <td class="main"><button class="linkish" data-open="${esc(x.rec.id)}:${x.page}">${esc(x.name)}</button></td>
      <td>${codeSel(x)}</td>
      <td class="num">${x.qty == null ? '<span class="mute" title="Set the scale on this sheet">No scale</span>' : esc(fmtQty(x.qty, x.unit))}</td>
      <td class="num"><span class="tk-in">$<input class="cin" data-price="${esc(x.rec.id)}:${x.page}:${x.i}" value="${x.price == null ? '' : x.price}" inputmode="decimal" placeholder="0.00" aria-label="Price per ${x.unit}, ${esc(x.name)}" ${ro ? 'readonly' : ''}><small class="mute">/${x.unit}</small></span></td>
      <td class="num"><b>${x.cost == null ? '<span class="mute">—</span>' : BW.money(x.cost)}</b></td></tr>`;

    el.innerHTML = `${BW.pageHead(p, 'Takeoff', `${all.length ? `<button class="btn" data-csv>${icon('download')} Export</button>` : ''}<a class="btn" href="#p-${esc(pid)}-plans" data-plans>${icon('layers')} Plan sheets</a>`)}
      ${all.length ? `${BW.kpiStrip([['Priced total', BW.money(total)], ['Items priced', `${priced.length} of ${all.length}`], ['Budget', BW.money(BW.sum(Object.values(budget), v => v))]])}
        ${noScale ? `<p class="note warn">${noScale} measurement${noScale > 1 ? 's are' : ' is'} on a sheet with no scale, so ${noScale > 1 ? 'they have' : 'it has'} no quantity or cost yet. Open the sheet and set its scale.</p>` : ''}
        <div class="toolbar"><div class="seg" role="group" aria-label="Group by">${[['code', 'By cost code'], ['sheet', 'By sheet']].map(([k, l]) => `<button data-by="${k}" class="${TS.by === k ? 'on' : ''}" aria-pressed="${TS.by === k}">${l}</button>`).join('')}</div>
          <span class="mute sm">Type a price per unit. Items with the same name in this job pick up the last price you gave that name.</span></div>
        <div class="tbl-wrap"><table class="t stack tk">
          <thead><tr><th>Sheet</th><th>Item</th><th>Cost code</th><th class="num">Quantity</th><th class="num">Unit price</th><th class="num">Cost</th></tr></thead>
          <tbody>${groups.map(g => `<tr class="grp"><td></td><td class="main" colspan="2"><b>${esc(g.label)}</b><div class="mute sm">${g.list.length} item${g.list.length > 1 ? 's' : ''}${byCode && g.k && budget[g.k] ? ` · budget ${BW.money(budget[g.k])}${g.total ? `, takeoff is ${BW.money(Math.abs(budget[g.k] - g.total))} ${g.total > budget[g.k] ? 'over' : 'under'}` : ''}` : ''}</div></td><td></td><td></td><td class="num"><b>${BW.money(g.total)}</b></td></tr>
            ${g.list.map(row).join('')}`).join('')}</tbody>
          <tfoot><tr><td></td><td>Total</td><td></td><td></td><td></td><td class="num">${BW.money(total)}</td></tr></tfoot>
        </table></div>
        <p class="foot mute">Lengths are priced per linear foot, areas per square foot and counts per each. Prices are only what you type here or on the sheet.</p>`
      : `<div class="empty">${icon('ruler')}<h3>No measurements yet</h3><p>Open a plan sheet, set its scale and measure lengths, areas and counts. Each one shows up here so you can put a price on it.</p><a class="btn primary" href="#p-${esc(pid)}-plans" data-plans>${icon('layers')} Plan sheets</a></div>`}`;

    const rerender = focusSel => setTimeout(() => { V.takeoff(el, pid); if (focusSel) { const n = el.querySelector(focusSel); if (n) n.focus(); } }, 0);
    el.querySelectorAll('[data-plans]').forEach(a => a.onclick = () => { if (BW.ui.plans) BW.ui.plans.open = null; });
    el.querySelectorAll('[data-by]').forEach(b => b.onclick = () => { TS.by = b.dataset.by; V.takeoff(el, pid); });
    el.querySelectorAll('[data-open]').forEach(b => b.onclick = () => {
      const [id, pg] = b.dataset.open.split(':');
      Object.assign(BW.ui.plans = BW.ui.plans || {}, { open: id, page: +pg, mode: 'sheet' });
      location.hash = `#p-${pid}-plans`;
    });
    el.querySelectorAll('[data-price]').forEach(inp => inp.onchange = () => {
      const v = readPrice(inp.value);
      if (v === undefined) { BW.toast('Enter a price like 12.50'); return; }
      const [id, pg, i] = inp.dataset.price.split(':');
      setMark(id, +pg, +i, { price: v });
      const rows = [...el.querySelectorAll('[data-price]')], nx = rows[rows.indexOf(inp) + 1];
      rerender(nx ? `[data-price="${nx.dataset.price}"]` : '');
    });
    el.querySelectorAll('[data-code]').forEach(sel => sel.onchange = () => {
      const [id, pg, i] = sel.dataset.code.split(':');
      setMark(id, +pg, +i, { code: sel.value });
      rerender();
    });
    const csv = el.querySelector('[data-csv]');
    if (csv) csv.onclick = () => BW.downloadCSV(`${p.number}-takeoff`, ['Sheet', 'Page', 'Item', 'Type', 'Cost code', 'Cost code name', 'Quantity', 'Unit', 'Unit price', 'Cost'],
      all.map(x => [x.rec.number || x.rec.title, x.page, x.name, KIND[x.m.t], x.code, x.code ? BW.codeName(x.code) : '', x.qty == null ? '' : Math.round(x.qty * 100) / 100, x.unit, x.price == null ? '' : x.price, x.cost == null ? '' : Math.round(x.cost * 100) / 100]));
  };
})(window.BW);
