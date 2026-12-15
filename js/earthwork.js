/* Blackwater PM — Site & earthwork: topography and cut/fill quantities for a job.
   Existing ground comes from one of two places:
     map:    outline the site on an aerial map; ground elevations come from USGS 3DEP bare-earth lidar
             (free, no key), or Open-Meteo's 90 m terrain model if USGS can't answer.
     survey: a surveyor's point file (CSV/TXT, PNEZD and similar) for existing grade, and optionally a second file
             of proposed grade points from the civil grading plan.
   Design grade is a flat pad, a sloped plane, or the proposed points. Volumes use the grid method in cubic yards.
   A record in the 'earthwork' collection:
   { projectId, name, mode: 'map'|'survey', boundary: [[lat,lng]...], exGrid: { x0,y0,cell,nx,ny,z:[ft|null],lat0,lng0,src,at,key },
     exPts: [[e,n,z]...], prPts: [[e,n,z]...], order, design: { kind:'pad'|'plane'|'points', elev, section, slope, falls },
     strip, shrink, swell, truck, cell } */
(function (BW) {
  const { esc, db, icon } = BW;
  const V = BW.views;
  const E = BW.earth;
  const COL = 'earthwork';
  if (!BW.COLLECTIONS.includes(COL)) BW.COLLECTIONS.push(COL); // saved, synced and backed up like every other record type
  const list = pid => (db.d[COL] = db.d[COL] || []).filter(r => r.projectId === pid);
  const save = rec => { db.d[COL] = db.d[COL] || []; return db.put(COL, rec); };
  const IN_CLAUDE = !!(window.claude && typeof window.claude.use === 'function');
  const S = (BW.ui.earth = BW.ui.earth || { sel: {}, view: {} });

  const USGS = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/getSamples';
  const OPEN_METEO = 'https://api.open-meteo.com/v1/elevation';
  const DEF = { strip: 4, shrink: 10, swell: 25, truck: 14 };
  const MAX_POINTS = 15000;

  const f1 = n => (Math.round(n * 10) / 10).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const f2 = n => (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const cy = n => `${Math.round(n).toLocaleString('en-US')} CY`;
  const acres = sf => `${(sf / 43560).toFixed(2)} ac`;
  const val = (v, d) => (v === '' || v == null || !isFinite(+v)) ? d : +v;

  /* ---------- the existing ground surface and the design surface on one grid ---------- */
  const cache = new Map(); // rec.id -> { key, surface }
  const ptsKey = pts => pts && pts.length ? `${pts.length}:${pts[0].join(',')}:${pts[pts.length - 1].join(',')}` : '0';

  function existing(rec) {
    if (rec.mode === 'map') {
      const g = rec.exGrid;
      if (!g || !g.z) return null;
      const ex = Float64Array.from(g.z, v => v == null ? NaN : v);
      const fr = E.localFrame(g.lat0, g.lng0);
      const poly = (rec.boundary || []).map(([a, b]) => fr.toXY(a, b));
      return { g, ex, cx: 0, cy: 0, poly, src: g.src, stale: g.key !== bKey(rec) };
    }
    const pts = rec.exPts || [];
    if (pts.length < 3) return null;
    const key = `${ptsKey(pts)}|${ptsKey(rec.prPts)}|${rec.cell || 5}`;
    const c = cache.get(rec.id);
    if (c && c.key === key) return c.surface;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pts) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
    const g = E.makeGrid(minX, minY, maxX, maxY, val(rec.cell, 5), 60000);
    const ex = E.tinToGrid(pts, E.delaunay(pts), g);
    let pr = null;
    if ((rec.prPts || []).length >= 3) pr = E.tinToGrid(rec.prPts, E.delaunay(rec.prPts), g);
    const surface = { g, ex, pr, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, poly: null, src: 'Survey points' };
    cache.set(rec.id, { key, surface });
    return surface;
  }
  function cellXY(g) {
    const xy = new Float64Array(g.nx * g.ny * 2);
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) { const k = j * g.nx + i; xy[2 * k] = E.gx(g, i); xy[2 * k + 1] = E.gy(g, j); }
    return xy;
  }
  const opts = rec => ({ strip: val(rec.strip, DEF.strip), shrink: val(rec.shrink, DEF.shrink), swell: val(rec.swell, DEF.swell), truck: val(rec.truck, DEF.truck) });

  function compute(rec) {
    const s = existing(rec);
    if (!s) return null;
    const d = rec.design || {};
    const xy = cellXY(s.g);
    const area = s.g.cell * s.g.cell;
    let bal = NaN;
    if (d.kind !== 'points') bal = E.balance(s.ex, xy, d, s.cx, s.cy, area, opts(rec));
    let pr;
    if (d.kind === 'points') {
      if (!s.pr) return { s, xy, bal, need: 'points' };
      const sec = val(d.section, 0) / 12;
      pr = sec ? s.pr.map(z => z - sec) : s.pr;
    } else {
      if (d.elev === '' || d.elev == null || !isFinite(+d.elev)) return { s, xy, bal, need: 'elev' };
      const f = E.designFn(d, s.cx, s.cy), sec = val(d.section, 0) / 12;
      pr = new Float64Array(s.ex.length);
      for (let k = 0; k < pr.length; k++) pr[k] = f(xy[2 * k], xy[2 * k + 1]) - sec;
    }
    return { s, xy, bal, pr, v: E.volumes(s.ex, pr, area, opts(rec)) };
  }

  /* ---------- the page ---------- */
  V.site = (el, pid) => {
    if (el._ew) { el._ew.remove(); el._ew = null; }
    const p = BW.project(pid);
    const ro = BW.sync && BW.sync.readOnly;
    const recs = list(pid);
    let rec = recs.find(r => r.id === S.sel[pid]) || recs[0];
    const head = BW.pageHead(p, 'Site & earthwork', ro || !recs.length ? '' : `<button class="btn" data-new>${icon('plus')} New area</button>`);
    if (!rec) {
      el.innerHTML = `${head}<div class="empty">${icon('area')}<h3>Cut and fill for this site</h3>
        <p class="mute">See the lay of the land and how much dirt moves. Outline the site on a map to use free USGS lidar ground elevations, or load your surveyor's point file for the most accurate numbers.</p>
        ${ro ? '' : `<div class="choices ew-start"><button class="choice" data-start="map"><b>Outline the site on a map</b><span>Tap the corners of the area to grade. Ground elevations come from USGS 3DEP bare-earth lidar. Good for bids and early budgets.</span></button>
        <button class="choice" data-start="survey"><b>Load survey points</b><span>A topo survey file (CSV or TXT, like PNEZD). Add the civil grading plan's proposed points too if you have them.</span></button></div>`}</div>`;
      el.querySelectorAll('[data-start]').forEach(b => b.onclick = () => create(pid, b.dataset.start));
      return;
    }
    S.sel[pid] = rec.id;
    rec.design = rec.design || { kind: 'pad' };
    const d = rec.design;
    const survey = rec.mode === 'survey';
    const kinds = [['pad', 'Flat pad'], ['plane', 'Sloped']].concat(survey ? [['points', 'Proposed points']] : []);
    if (d.kind === 'points' && !survey) d.kind = 'pad';
    const dis = ro ? 'disabled' : '';
    el.innerHTML = `${head}
      ${recs.length > 1 ? `<div class="seg ew-tabs" role="tablist">${recs.map(r => `<button role="tab" aria-selected="${r.id === rec.id}" class="${r.id === rec.id ? 'on' : ''}" data-sel="${esc(r.id)}">${esc(r.name || 'Site')}</button>`).join('')}</div>` : ''}
      <section class="card ew-src">
        <div class="ch"><h2>${icon(survey ? 'table' : 'area')} Existing ground</h2>
          <div class="row"><input class="ew-name" data-k="name" value="${esc(rec.name || '')}" aria-label="Area name" ${dis}>${ro ? '' : `<button class="icon-btn" data-del title="Delete this area" aria-label="Delete this area">${icon('trash')}</button>`}</div></div>
        ${survey ? surveyCard(rec, dis) : mapCard(rec, dis)}
      </section>
      <section class="card ew-design">
        <div class="ch"><h2>${icon('ruler')} Design grade</h2><div class="seg" role="radiogroup" aria-label="Design grade">${kinds.map(([k, l]) => `<button role="radio" aria-checked="${d.kind === k}" class="${d.kind === k ? 'on' : ''}" data-kind="${k}" ${dis}>${l}</button>`).join('')}</div></div>
        <div class="grid-f">
          ${d.kind === 'points' ? `<div class="fld"><p class="mute sm">Design grade comes from the proposed points file. Enter them as subgrade, or as finished grade and set the section below.</p></div>` : `
          <div class="fld half"><label for="ew-elev">Finished grade at site centre (ft)</label><input type="number" step="0.01" id="ew-elev" data-d="elev" value="${esc(d.elev ?? '')}" inputmode="decimal" ${dis}><small>From the civil grading plan, same datum as the ground (USGS is NAVD88).</small></div>`}
          <div class="fld half"><label for="ew-sec">Pavement or slab section (in)</label><input type="number" step="0.5" id="ew-sec" data-d="section" value="${esc(d.section ?? '')}" placeholder="0" inputmode="decimal" ${dis}><small>Depth from finished grade down to subgrade, e.g. 4 in slab + 4 in stone = 8.</small></div>
          ${d.kind === 'plane' ? `<div class="fld half"><label for="ew-slope">Slope (%)</label><input type="number" step="0.1" id="ew-slope" data-d="slope" value="${esc(d.slope ?? 1)}" inputmode="decimal" ${dis}></div>
          <div class="fld half"><label for="ew-falls">Falls toward</label><select id="ew-falls" data-d="falls" ${dis}>${Object.keys(E.FALLS).map(k => `<option ${(d.falls || 'S') === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>` : ''}
          <div class="fld half"><label for="ew-strip">Topsoil strip (in)</label><input type="number" step="0.5" id="ew-strip" data-k="strip" value="${esc(rec.strip ?? DEF.strip)}" inputmode="decimal" ${dis}></div>
          <div class="fld half"><label for="ew-shrink">Shrink (%)</label><input type="number" step="1" id="ew-shrink" data-k="shrink" value="${esc(rec.shrink ?? DEF.shrink)}" inputmode="decimal" ${dis}><small>Bank to compacted. Clay often 10 to 20.</small></div>
          <div class="fld half"><label for="ew-swell">Swell (%)</label><input type="number" step="1" id="ew-swell" data-k="swell" value="${esc(rec.swell ?? DEF.swell)}" inputmode="decimal" ${dis}><small>Bank to loose, for truck loads.</small></div>
          <div class="fld half"><label for="ew-truck">Truck load (CY)</label><input type="number" step="1" id="ew-truck" data-k="truck" value="${esc(rec.truck ?? DEF.truck)}" inputmode="decimal" ${dis}></div>
        </div>
      </section>
      <section class="card ew-res" id="ewRes" aria-live="polite"></section>`;

    el.querySelectorAll('[data-sel]').forEach(b => b.onclick = () => { S.sel[pid] = b.dataset.sel; BW.app.render(); });
    const nb = el.querySelector('[data-new]');
    if (nb) nb.onclick = () => newArea(pid);
    const del = el.querySelector('[data-del]');
    if (del) del.onclick = async () => {
      if (!(await BW.confirmBox('Delete this area?', `${rec.name || 'This area'} and its ground data will be removed.`, 'Delete area'))) return;
      const undo = db.del(COL, rec.id); cache.delete(rec.id); S.sel[pid] = '';
      BW.toast('Area deleted', undo); BW.app.render();
    };
    el.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => { d.kind = b.dataset.kind; if (d.kind === 'plane') { if (d.slope === '' || d.slope == null) d.slope = 1; d.falls = d.falls || 'S'; } save(rec); BW.app.render(); });
    el.querySelectorAll('[data-d]').forEach(i => i.onchange = () => { d[i.dataset.d] = i.value === '' ? '' : (i.tagName === 'SELECT' ? i.value : +i.value); save(rec); results(el, rec); });
    el.querySelectorAll('[data-k]').forEach(i => i.onchange = () => { rec[i.dataset.k] = i.dataset.k === 'name' ? i.value.trim() : (i.value === '' ? '' : +i.value); save(rec); if (i.dataset.k === 'name') { const t = el.querySelector(`[data-sel="${rec.id}"]`); if (t) t.textContent = rec.name || 'Site'; } else results(el, rec); });
    if (survey) wireSurvey(el, rec);
    else wireMap(el, rec, p).catch(err => { console.error(err); const m = el.querySelector('#ewMap'); if (m && m.isConnected) m.innerHTML = '<p class="mute">The map hit an error. Reload the page, or use survey points instead.</p>'; });
    results(el, rec);
  };

  function create(pid, mode) {
    const n = list(pid).length + 1;
    const rec = save({ projectId: pid, name: n > 1 ? `Area ${n}` : 'Site', mode, design: { kind: 'pad' }, strip: DEF.strip, shrink: DEF.shrink, swell: DEF.swell, truck: DEF.truck, cell: mode === 'map' ? 10 : 5 });
    S.sel[pid] = rec.id; BW.app.render();
  }
  function newArea(pid) {
    const d = document.createElement('dialog');
    d.className = 'dlg';
    d.innerHTML = `<form method="dialog"><h3>New area</h3><p>Where should the existing ground come from?</p><div class="row end"><button class="btn" value="">Cancel</button><button class="btn" value="survey">Survey points</button><button class="btn primary" value="map">Outline on a map</button></div></form>`;
    document.body.appendChild(d);
    d.addEventListener('close', () => { const v = d.returnValue; d.remove(); if (v) create(pid, v); });
    d.showModal();
  }

  /* ---------- results: numbers and the cut/fill map ---------- */
  function results(el, rec) {
    const box = el.querySelector('#ewRes');
    if (!box) return;
    let r;
    try { r = compute(rec); } catch (e) { console.error(e); box.innerHTML = `<p class="note bad">${icon('alert')} Couldn't work out the quantities: ${esc(e.message)}</p>`; return; }
    if (!r) { box.innerHTML = `<div class="ch"><h2>${icon('chart')} Cut and fill</h2></div><p class="mute">${rec.mode === 'map' ? 'Outline the site and get ground elevations to see cut and fill.' : 'Load an existing ground points file to see cut and fill.'}</p>`; return; }
    const ro = BW.sync && BW.sync.readOnly;
    const balTxt = isFinite(r.bal) ? `${f2(r.bal)} ft` : '';
    const useBal = isFinite(r.bal) && !ro ? `<button class="btn sm" data-bal>Use ${f2(r.bal)} ft</button>` : '';
    const staleNote = r.s.stale ? `<p class="note warn">${icon('warn')} The outline changed after the ground was read. Get ground elevations again for numbers that match it.</p>` : '';
    if (!r.v) {
      box.innerHTML = `<div class="ch"><h2>${icon('chart')} Cut and fill</h2></div>${staleNote}
        <p>${r.need === 'points' ? 'Load the proposed points file above, or pick Flat pad or Sloped.' : `Enter the finished grade elevation above.${balTxt ? ` The elevation that balances cut and fill is <b>${balTxt}</b>.` : ''}`}</p>
        ${useBal ? `<div class="row">${useBal}</div>` : ''}<div class="ew-plot"><canvas id="ewCv"></canvas><div class="ew-tip" hidden></div></div>${legend(r, true)}`;
      wireBal(box, rec, r);
      draw(box, r, null, 0);
      return;
    }
    const v = r.v, o = opts(rec);
    const haul = v.net >= 0 ? 'Haul off' : 'Bring in';
    const balanced = Math.abs(v.net) < Math.max(5, (v.cut + v.fillBank) * 0.01);
    box.innerHTML = `<div class="ch"><h2>${icon('chart')} Cut and fill</h2><div class="row"><button class="btn sm" data-csv>${icon('download')} Export grid</button></div></div>${staleNote}
      ${BW.kpiStrip([
        ['Cut', cy(v.cut)],
        ['Fill (compacted)', `${cy(v.fill)}${o.shrink ? ` <small>${cy(v.fillBank)} bank</small>` : ''}`],
        [balanced ? 'Balanced site' : haul, balanced ? 'About even' : `${cy(Math.abs(v.net))} <small>${cy(v.loose)} loose</small>`],
        ['Truck loads', balanced ? '—' : `${v.trucks.toLocaleString('en-US')} <small>at ${o.truck} CY</small>`],
        ['Topsoil strip', cy(v.topsoil)],
        ['Graded area', `${acres(v.area)} <small>${Math.round(v.area).toLocaleString('en-US')} sf</small>`],
      ])}
      <p class="sm">Deepest cut ${f1(v.maxCut)} ft, deepest fill ${f1(v.maxFill)} ft.${balTxt ? ` Cut and fill balance at a finished grade of <b>${balTxt}</b>.` : ''} ${useBal}</p>
      <div class="ew-plot"><canvas id="ewCv"></canvas><div class="ew-tip" hidden></div></div>${legend(r)}
      <p class="mute sm">${esc(r.s.src)}${r.s.g.at ? `, read ${esc(BW.fmtDate(r.s.g.at.slice(0, 10), true))}` : ''}. Grid method on ${f1(r.s.g.cell)} ft cells. Topsoil is stripped first and not counted in cut. Shrink and swell are your estimates; check them against the geotech report.${rec.mode === 'map' ? ' Lidar ground can be years old and misses recent grading, so confirm with a topo survey before you commit to a number.' : ''}</p>`;
    wireBal(box, rec, r);
    box.querySelector('[data-csv]').onclick = () => exportCSV(rec, r);
    draw(box, r, r.pr, o.strip / 12);
  }
  function wireBal(box, rec, r) {
    const b = box.querySelector('[data-bal]');
    if (b) b.onclick = () => { rec.design.elev = Math.round(r.bal * 100) / 100; save(rec); const i = document.getElementById('ew-elev'); if (i) i.value = rec.design.elev; results(document.getElementById('view'), rec); };
  }
  function legend(r, groundOnly) {
    const iv = contourInterval(r);
    return `<div class="ew-legend sm">${groundOnly ? '<span><i class="ew-sw gr"></i>Existing ground</span>' : '<span><i class="ew-sw cut"></i>Cut</span><span><i class="ew-sw fill"></i>Fill</span>'}${iv ? `<span><i class="ew-ln"></i>Existing contours every ${iv} ft</span>` : ''}<span>North is up</span></div>`;
  }
  function contourInterval(r) {
    let lo = Infinity, hi = -Infinity;
    for (const e of r.s.ex) if (e === e) { if (e < lo) lo = e; if (e > hi) hi = e; }
    return isFinite(lo) ? E.niceInterval(lo, hi) : 0;
  }

  function draw(box, r, pr, strip) {
    const cv = box.querySelector('#ewCv'), tip = box.querySelector('.ew-tip');
    const { g, ex } = r.s;
    const W = Math.max(280, box.clientWidth - 36), Hmax = Math.min(560, Math.max(260, window.innerHeight * 0.6));
    const sc = Math.min(W / g.nx, Hmax / g.ny);
    const w = Math.ceil(g.nx * sc), h = Math.ceil(g.ny * sc), dpr = window.devicePixelRatio || 1;
    cv.width = w * dpr; cv.height = h * dpr; cv.style.width = w + 'px'; cv.style.height = h + 'px';
    const c = cv.getContext('2d');
    c.scale(dpr, dpr);
    let lo = Infinity, hi = -Infinity, maxD = 0.5;
    for (let k = 0; k < ex.length; k++) {
      const e = ex[k];
      if (e === e) { if (e < lo) lo = e; if (e > hi) hi = e; }
      if (pr && e === e && pr[k] === pr[k]) maxD = Math.max(maxD, Math.abs(pr[k] - e));
    }
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
      const k = j * g.nx + i, e = ex[k];
      if (!(e === e)) continue;
      let col;
      if (pr) {
        const p = pr[k];
        if (!(p === p)) continue;
        const dz = p - (e - strip), a = Math.min(1, Math.abs(dz) / maxD);
        col = Math.abs(dz) < 0.05 ? 'rgba(140,150,160,.25)' : dz < 0 ? `rgba(196,98,40,${0.15 + 0.8 * a})` : `rgba(27,142,191,${0.15 + 0.8 * a})`;
      } else {
        const t = hi > lo ? (e - lo) / (hi - lo) : 0.5; // low ground darker green, high ground tan
        col = `rgb(${Math.round(92 + 110 * t)},${Math.round(130 + 50 * t)},${Math.round(86 + 40 * t)})`;
      }
      c.fillStyle = col;
      c.fillRect(i * sc, (g.ny - 1 - j) * sc, Math.ceil(sc), Math.ceil(sc));
    }
    // existing contours
    const iv = contourInterval(r);
    const segs = E.contours(ex, g, iv);
    c.lineWidth = 1;
    for (const [x1, y1, x2, y2, lev] of segs) {
      const major = Math.abs(lev / (iv * 5) - Math.round(lev / (iv * 5))) < 1e-6;
      c.strokeStyle = major ? 'rgba(40,30,20,.75)' : 'rgba(40,30,20,.38)';
      c.lineWidth = major ? 1.4 : 0.8;
      c.beginPath(); c.moveTo((x1 + 0.5) * sc, (g.ny - y1 - 0.5) * sc); c.lineTo((x2 + 0.5) * sc, (g.ny - y2 - 0.5) * sc); c.stroke();
    }
    // site outline
    if (r.s.poly && r.s.poly.length > 2) {
      c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 2; c.setLineDash([6, 4]);
      c.beginPath();
      r.s.poly.forEach(([x, y], n) => { const px = ((x - g.x0) / g.cell + 0.5) * sc, py = (g.ny - (y - g.y0) / g.cell - 0.5) * sc; if (n) c.lineTo(px, py); else c.moveTo(px, py); });
      c.closePath(); c.stroke(); c.setLineDash([]);
    }
    // scale bar
    const ftPerPx = g.cell / sc, nice = [10, 20, 25, 50, 100, 200, 250, 500, 1000].find(n => n / ftPerPx >= 60) || 1000, bw = nice / ftPerPx;
    c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(8, h - 26, bw + 50, 18);
    c.fillStyle = '#fff'; c.fillRect(12, h - 19, bw, 4); c.font = '11px system-ui,sans-serif'; c.fillText(`${nice} ft`, bw + 16, h - 13);
    cv.setAttribute('role', 'img');
    cv.setAttribute('aria-label', pr ? 'Map of cut in orange and fill in blue over existing contours' : 'Map of existing ground with contours');
    // hover readout
    cv.onmousemove = e => {
      const rc = cv.getBoundingClientRect(), i = Math.floor((e.clientX - rc.left) / sc), j = g.ny - 1 - Math.floor((e.clientY - rc.top) / sc);
      const k = j * g.nx + i;
      if (i < 0 || j < 0 || i >= g.nx || j >= g.ny || !(ex[k] === ex[k])) { tip.hidden = true; return; }
      const p = pr ? pr[k] : NaN;
      let t = `Existing ${f2(ex[k])} ft`;
      if (p === p) { const dz = p - (ex[k] - strip); t += `<br>Subgrade ${f2(p)} ft<br><b>${dz < 0 ? 'Cut' : 'Fill'} ${f2(Math.abs(dz))} ft</b>`; }
      tip.innerHTML = t; tip.hidden = false;
      tip.style.left = Math.min(e.clientX - rc.left + 14, w - 150) + 'px'; tip.style.top = (e.clientY - rc.top + 14) + 'px';
    };
    cv.onmouseleave = () => { tip.hidden = true; };
  }
  function exportCSV(rec, r) {
    const { g, ex } = r.s, pr = r.pr, strip = opts(rec).strip / 12;
    const fr = rec.mode === 'map' && g.lat0 != null ? E.localFrame(g.lat0, g.lng0) : null;
    const rows = [];
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
      const k = j * g.nx + i;
      if (!(ex[k] === ex[k]) || !(pr[k] === pr[k])) continue;
      const x = E.gx(g, i), y = E.gy(g, j), dz = pr[k] - (ex[k] - strip);
      const ll = fr ? fr.toLL(x, y) : null;
      rows.push([f2(x).replace(/,/g, ''), f2(y).replace(/,/g, ''), ll ? ll[0].toFixed(7) : '', ll ? ll[1].toFixed(7) : '', ex[k].toFixed(2), pr[k].toFixed(2), dz < 0 ? (-dz).toFixed(2) : '0.00', dz > 0 ? dz.toFixed(2) : '0.00']);
    }
    const p = BW.project(rec.projectId) || {};
    BW.downloadCSV(`${p.number || 'job'}-${rec.name || 'site'}-cut-fill`, [fr ? 'East (ft from centre)' : 'Easting (ft)', fr ? 'North (ft from centre)' : 'Northing (ft)', 'Latitude', 'Longitude', 'Existing (ft)', 'Design subgrade (ft)', 'Cut (ft)', 'Fill (ft)'], rows);
  }

  /* ---------- survey files ---------- */
  function surveyCard(rec, dis) {
    const info = (pts, what) => {
      if (!pts || !pts.length) return `<span class="mute">No ${what} points yet</span>`;
      let lo = Infinity, hi = -Infinity; for (const p of pts) { if (p[2] < lo) lo = p[2]; if (p[2] > hi) hi = p[2]; }
      return `<b>${pts.length.toLocaleString('en-US')}</b> ${what} points, elevations ${f1(lo)} to ${f1(hi)} ft`;
    };
    return `<p class="mute sm">CSV or TXT from the surveyor or the civil engineer, in feet. Existing and proposed files must use the same coordinates (state plane or the same local grid). A header row and point descriptions are fine.</p>
      <div class="grid-f">
        <div class="fld half"><label for="ew-order">Column order</label><select id="ew-order" ${dis}>${Object.entries(E.ORDERS).map(([k, o]) => `<option value="${k}" ${(rec.order || 'PNEZD') === k ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div>
        <div class="fld half"><label for="ew-cell">Grid cell (ft)</label><input type="number" id="ew-cell" step="1" min="1" value="${esc(rec.cell ?? 5)}" inputmode="decimal" ${dis}><small>Smaller is more exact and slower.</small></div>
      </div>
      <div class="ew-files">
        <div class="ew-file"><div>${info(rec.exPts, 'existing ground')}</div>${dis ? '' : `<label class="btn sm" for="ew-exf">${icon('upload')} ${rec.exPts && rec.exPts.length ? 'Replace' : 'Load'} existing</label><input type="file" id="ew-exf" accept=".csv,.txt,.pnezd,.xyz,text/csv,text/plain" hidden>`}</div>
        <div class="ew-file"><div>${info(rec.prPts, 'proposed grade')}</div>${dis ? '' : `<label class="btn sm" for="ew-prf">${icon('upload')} ${rec.prPts && rec.prPts.length ? 'Replace' : 'Load'} proposed</label><input type="file" id="ew-prf" accept=".csv,.txt,.pnezd,.xyz,text/csv,text/plain" hidden>${rec.prPts && rec.prPts.length ? `<button class="btn sm ghost" data-clrpr>Remove</button>` : ''}`}</div>
      </div><p class="ew-msg sm" aria-live="polite"></p>`;
  }
  const lastText = {}; // rec.id -> { ex, pr } raw file text, so a new column order can re-read without reloading
  function wireSurvey(el, rec) {
    const msg = el.querySelector('.ew-msg');
    const load = (which, text) => {
      const { pts, skipped } = E.parsePoints(text, rec.order || 'PNEZD');
      if (pts.length < 3) { msg.className = 'ew-msg sm note bad'; msg.textContent = `Found ${pts.length} usable points${skipped ? ` (${skipped} lines skipped)` : ''}. Check the column order.`; return false; }
      if (pts.length > MAX_POINTS) { msg.className = 'ew-msg sm note bad'; msg.textContent = `That file has ${pts.length.toLocaleString('en-US')} points. The limit is ${MAX_POINTS.toLocaleString('en-US')}; thin it or split the site.`; return false; }
      rec[which === 'ex' ? 'exPts' : 'prPts'] = pts.map(p => p.map(n => Math.round(n * 1000) / 1000));
      if (which === 'pr') rec.design.kind = 'points';
      save(rec); cache.delete(rec.id);
      BW.toast(`${pts.length.toLocaleString('en-US')} points loaded${skipped ? `, ${skipped} lines skipped` : ''}`);
      return true;
    };
    for (const which of ['ex', 'pr']) {
      const inp = el.querySelector(`#ew-${which}f`);
      if (inp) inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        if (f.size > 8e6) { BW.toast('That file is over 8 MB'); return; }
        const t = await f.text();
        (lastText[rec.id] = lastText[rec.id] || {})[which] = t;
        if (load(which, t)) BW.app.render();
      };
    }
    const ord = el.querySelector('#ew-order');
    if (ord) ord.onchange = () => {
      rec.order = ord.value; save(rec);
      const t = lastText[rec.id] || {};
      let n = 0; for (const w of ['ex', 'pr']) if (t[w] && load(w, t[w])) n++;
      if (!n && (rec.exPts || []).length) BW.toast('Load the file again to read it with the new column order');
      BW.app.render();
    };
    const cell = el.querySelector('#ew-cell');
    if (cell) cell.onchange = () => { rec.cell = Math.max(1, +cell.value || 5); save(rec); results(el, rec); };
    const clr = el.querySelector('[data-clrpr]');
    if (clr) clr.onclick = () => { rec.prPts = []; if (rec.design.kind === 'points') rec.design.kind = 'pad'; save(rec); cache.delete(rec.id); BW.app.render(); };
  }

  /* ---------- map outline and USGS ground ---------- */
  const bKey = rec => (rec.boundary || []).map(([a, b]) => `${a.toFixed(6)},${b.toFixed(6)}`).join(';') + `|${rec.cell || 10}`;
  function mapCard(rec, dis) {
    const n = (rec.boundary || []).length, g = rec.exGrid;
    let polyTxt = '';
    if (n > 2) { const fr = E.localFrame(rec.boundary[0][0], rec.boundary[0][1]); const sf = E.polyArea(rec.boundary.map(([a, b]) => fr.toXY(a, b))); polyTxt = `Outline: ${acres(sf)} (${Math.round(sf).toLocaleString('en-US')} sf).`; }
    return `${IN_CLAUDE ? `<p class="note warn">${icon('warn')} The map and USGS ground data only load on the web copy of Blackwater PM, not inside Claude. Survey files work here.</p>` : ''}
      <form class="row ew-find" ${dis ? 'hidden' : ''}><input type="search" id="ew-addr" placeholder="Go to an address" aria-label="Go to an address"><button class="btn sm">${icon('search')} Find</button></form>
      <div class="ew-map" id="ewMap"><p class="mute">Loading map…</p></div>
      ${dis ? '' : `<div class="row ew-tools"><button class="btn sm" data-draw>${icon('area')} ${n ? 'Redraw outline' : 'Draw outline'}</button><button class="btn sm" data-undo hidden>${icon('undo')} Undo point</button><button class="btn sm primary" data-done hidden>${icon('check')} Done</button><span class="mute sm ew-hint"></span></div>`}
      <div class="row ew-ground"><span class="sm">${polyTxt} ${g && g.z ? `Ground: ${esc(g.src)}, ${g.z.filter(v => v != null).length.toLocaleString('en-US')} points on ${f1(g.cell)} ft spacing.` : n > 2 ? 'No ground elevations yet.' : 'Tap the corners of the area to grade.'}</span>
        ${dis || n < 3 ? '' : `<button class="btn sm ${g && g.z && g.key === bKey(rec) ? '' : 'primary'}" data-ground>${icon('download')} ${g && g.z ? 'Read ground again' : 'Get ground elevations'}</button>`}
        <label class="sm ew-cellsel" ${n < 3 ? 'hidden' : ''}>Spacing <select id="ew-mcell" ${dis}>${[5, 10, 15, 20, 25].map(c => `<option ${+(rec.cell || 10) === c ? 'selected' : ''} value="${c}">${c} ft</option>`).join('')}</select></label></div>
      <p class="ew-msg sm" aria-live="polite"></p>`;
  }

  let lfP = null;
  function loadLeaflet() {
    if (window.L && window.L.map) return Promise.resolve(window.L);
    return lfP || (lfP = new Promise((res, rej) => {
      const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'js/vendor/leaflet/leaflet.css'; document.head.appendChild(l);
      const s = document.createElement('script'); s.src = 'js/vendor/leaflet/leaflet.js';
      s.onload = () => res(window.L); s.onerror = () => { lfP = null; rej(new Error('Map did not load')); };
      document.head.appendChild(s);
    }));
  }
  const getJSON = async (url, init = {}, ms = 30000) => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
    try { const r = await fetch(url, Object.assign({ signal: ctl.signal }, init)); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); }
    finally { clearTimeout(t); }
  };
  async function geocode(q) {
    const a = await getJSON('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=' + encodeURIComponent(q), {}, 12000);
    return a && a[0] ? [+a[0].lat, +a[0].lon] : null;
  }
  const siteAddr = p => [p.address, p.city].map(s => String(s || '').trim()).filter(Boolean).join(', ');

  async function wireMap(el, rec, p) {
    const box = el.querySelector('#ewMap'), msg = el.querySelector('.ew-msg'), hint = el.querySelector('.ew-hint');
    const say = (t, cls = '') => { msg.className = `ew-msg sm ${cls}`; msg.innerHTML = t; };
    let L;
    try { L = await loadLeaflet(); } catch (e) { box.innerHTML = `<p class="mute">The map couldn't load. Check the connection, or use survey points instead.</p>`; return; }
    if (!box.isConnected) return;
    box.innerHTML = '';
    const map = L.map(box, { zoomControl: true, attributionControl: true });
    el._ew = map;
    const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 19, maxZoom: 21, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' });
    const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 21, attribution: '&copy; OpenStreetMap contributors' });
    sat.addTo(map);
    L.control.layers({ Aerial: sat, Streets: osm }, {}, { position: 'topright' }).addTo(map);
    L.control.scale({ imperial: true, metric: false }).addTo(map);

    let pts = (rec.boundary || []).map(x => x.slice());
    let drawing = false;
    const poly = L.polygon(pts, { color: '#1b8ebf', weight: 2, fillOpacity: 0.12 }).addTo(map);
    const handles = L.layerGroup().addTo(map);
    const pin = L.divIcon({ className: 'ew-vtx', iconSize: [14, 14] });
    const commit = () => { rec.boundary = pts.map(([a, b]) => [Math.round(a * 1e7) / 1e7, Math.round(b * 1e7) / 1e7]); save(rec); };
    const redraw = () => {
      poly.setLatLngs(pts);
      handles.clearLayers();
      if (BW.sync && BW.sync.readOnly) return;
      pts.forEach((ll, n) => {
        const m = L.marker(ll, { icon: pin, draggable: true, keyboard: false, title: `Corner ${n + 1}` }).addTo(handles);
        m.on('drag', e => { pts[n] = [e.latlng.lat, e.latlng.lng]; poly.setLatLngs(pts); });
        m.on('dragend', () => { if (!drawing) { commit(); BW.app.render(); } });
      });
      const ub = el.querySelector('[data-undo]'), db_ = el.querySelector('[data-done]');
      if (ub) ub.hidden = !drawing || !pts.length;
      if (db_) db_.hidden = !drawing;
      if (hint) hint.textContent = drawing ? (pts.length < 3 ? `Tap each corner of the area to grade (${pts.length} so far).` : `${pts.length} corners. Tap Done when the outline is closed.`) : '';
    };
    // where to look
    const v = S.view[rec.id];
    if (v) map.setView(v.c, v.z);
    else if (pts.length > 2) map.fitBounds(poly.getBounds(), { padding: [30, 30] });
    else {
      map.setView([33.95, -84.1], 9); // north Georgia until the job address is found
      const a = siteAddr(p);
      if (a) geocode(a).then(ll => { if (ll && !S.view[rec.id]) map.setView(ll, 18); }).catch(() => {});
    }
    map.on('moveend', () => { S.view[rec.id] = { c: map.getCenter(), z: map.getZoom() }; });
    redraw();

    map.on('click', e => { if (!drawing) return; pts.push([e.latlng.lat, e.latlng.lng]); redraw(); });
    const drawBtn = el.querySelector('[data-draw]');
    if (drawBtn) drawBtn.onclick = () => { drawing = true; pts = []; map.doubleClickZoom.disable(); redraw(); drawBtn.hidden = true; box.classList.add('drawing'); };
    const undo = el.querySelector('[data-undo]');
    if (undo) undo.onclick = () => { pts.pop(); redraw(); };
    const done = el.querySelector('[data-done]');
    if (done) done.onclick = () => {
      if (pts.length < 3) { BW.toast('Tap at least 3 corners'); return; }
      drawing = false; commit(); S.view[rec.id] = { c: map.getCenter(), z: map.getZoom() }; BW.app.render();
    };
    const find = el.querySelector('.ew-find');
    if (find) find.onsubmit = async e => {
      e.preventDefault();
      const q = el.querySelector('#ew-addr').value.trim(); if (!q) return;
      try { const ll = await geocode(q); if (ll) map.setView(ll, 18); else BW.toast('Address not found'); } catch (err) { BW.toast("Couldn't look up that address"); }
    };
    const mcell = el.querySelector('#ew-mcell');
    if (mcell) mcell.onchange = () => { rec.cell = +mcell.value; save(rec); BW.app.render(); };
    const gb = el.querySelector('[data-ground]');
    if (gb) gb.onclick = async () => {
      gb.disabled = true;
      try {
        const g = await sampleGround(rec, t => say(t));
        rec.exGrid = g;
        if (rec.design.elev === '' || rec.design.elev == null) {
          const r = compute(rec); // fill in the balance elevation as a starting design grade
          if (r && isFinite(r.bal)) rec.design.elev = Math.round(r.bal * 100) / 100;
        }
        save(rec); BW.toast('Ground elevations read'); BW.app.render();
      } catch (err) {
        console.error(err);
        say(`${icon('alert')} ${esc(err.message || "Couldn't read ground elevations")}`, 'note bad');
        gb.disabled = false;
      }
    };
  }

  // Sample the ground at every grid cell centre inside the outline. USGS 3DEP first, Open-Meteo if USGS can't answer.
  async function sampleGround(rec, progress) {
    const b = rec.boundary;
    let la = 0, ln = 0; for (const [a, c] of b) { la += a; ln += c; }
    const fr = E.localFrame(la / b.length, ln / b.length);
    const poly = b.map(([a, c]) => fr.toXY(a, c));
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
    const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs), maxY = Math.max(...ys);
    const fillRatio = Math.max(0.05, E.polyArea(poly) / Math.max(1, (maxX - minX) * (maxY - minY)));
    const g = E.makeGrid(minX, minY, maxX, maxY, val(rec.cell, 10), Math.round(4000 / fillRatio));
    const idx = [], lls = [];
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
      const x = E.gx(g, i), y = E.gy(g, j);
      if (E.inPoly(x, y, poly)) { idx.push(j * g.nx + i); lls.push(fr.toLL(x, y)); }
    }
    if (!lls.length) throw new Error('The outline is too small for the grid spacing. Pick a smaller spacing.');
    const z = new Array(g.nx * g.ny).fill(null);
    let src = 'USGS 3DEP bare-earth lidar';
    let vals;
    try { vals = await fromUSGS(lls, n => progress(`Reading ground from USGS: ${n.toLocaleString('en-US')} of ${lls.length.toLocaleString('en-US')} points…`)); }
    catch (e) { console.warn('USGS', e); vals = null; }
    const good = vals ? vals.filter(v => v === v).length : 0;
    if (!vals || good < lls.length * 0.9) {
      progress('USGS did not answer for this site. Trying Open-Meteo terrain (coarser)…');
      try { vals = await fromOpenMeteo(lls, n => progress(`Reading ground from Open-Meteo: ${n.toLocaleString('en-US')} of ${lls.length.toLocaleString('en-US')} points…`)); }
      catch (e) { throw new Error("Couldn't reach USGS or Open-Meteo for ground elevations. Check the connection and try again."); }
      src = 'Open-Meteo 90 m terrain model (coarse: use for rough checks only)';
    }
    vals.forEach((v, n) => { if (v === v) z[idx[n]] = Math.round(v * 100) / 100; });
    progress('');
    return { x0: g.x0, y0: g.y0, cell: g.cell, nx: g.nx, ny: g.ny, z, lat0: fr.lat0, lng0: fr.lng0, src, at: new Date().toISOString(), key: bKey(rec) };
  }
  async function fromUSGS(lls, step) {
    const out = new Array(lls.length).fill(NaN), B = 400;
    for (let s = 0; s < lls.length; s += B) {
      const part = lls.slice(s, s + B);
      const body = new URLSearchParams({
        geometry: JSON.stringify({ points: part.map(([a, b]) => [+b.toFixed(7), +a.toFixed(7)]), spatialReference: { wkid: 4326 } }),
        geometryType: 'esriGeometryMultipoint', returnFirstValueOnly: 'true', interpolation: 'RSP_BilinearInterpolation', f: 'json',
      });
      const j = await getJSON(USGS, { method: 'POST', body });
      if (j.error) throw new Error(j.error.message || 'USGS error');
      for (const smp of j.samples || []) {
        const v = parseFloat(smp.value), k = +smp.locationId;
        if (isFinite(v) && v > -500 && k >= 0 && k < part.length) out[s + k] = v * E.FT; // metres -> feet
      }
      step(Math.min(lls.length, s + B));
    }
    return out;
  }
  async function fromOpenMeteo(lls, step) {
    const out = new Array(lls.length).fill(NaN), B = 100;
    for (let s = 0; s < lls.length; s += B) {
      const part = lls.slice(s, s + B);
      const j = await getJSON(`${OPEN_METEO}?latitude=${part.map(p => p[0].toFixed(6)).join(',')}&longitude=${part.map(p => p[1].toFixed(6)).join(',')}`);
      (j.elevation || []).forEach((v, k) => { if (isFinite(v)) out[s + k] = v * E.FT; });
      step(Math.min(lls.length, s + B));
      if (s + B < lls.length) await new Promise(r => setTimeout(r, 150));
    }
    return out;
  }

  // take the map down when leaving the page
  window.addEventListener('hashchange', () => {
    const el = document.getElementById('view');
    if (el && el._ew && !/-site$/.test(location.hash)) { el._ew.remove(); el._ew = null; }
  });
})(window.BW);
