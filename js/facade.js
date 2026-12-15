/* Blackwater PM — read the exterior elevations for the shape of the building's front.
   BW.planFacade(rec) looks through every PDF sheet in the job for views titled "... ELEVATION", reads each one's
   height markers (0'-0" floor, parapet, canopy, sill, tower peak) to know where the floor is and how many points make
   a foot, then measures the drawing itself:
     storefront: runs of mullions standing on a sill (or the floor) up to a head height, with every mullion position
     towers: stretches where the building rises well above the parapet, with their eave and peak heights
     pilasters: tall narrow columns standing proud of the wall
     canopies: horizontal bands at the "bottom of canopy" marker
   and the notes for materials (wood-look tower paneling, standing seam roof color, black canopies and coping, wall lights).
   Positions are in feet from the left end of the elevation, as seen from outside. The 3D model lines them up with the
   floor plan's front wall. */
(function (BW) {
  const { db } = BW;
  const cache = new Map();
  const MAX_PAGES = 160;
  const DIM = /^\s*(?:EL\.?\s*)?(-?\d{1,3})\s*'\s*-?\s*(\d{1,2}(?:\.\d+)?)?(?:\s+(\d)\/(\d{1,2}))?\s*"?\s*$/;
  const feet = s => { const m = DIM.exec(String(s).replace(/[‘’′`]/g, "'").replace(/[“”″]/g, '"')); if (!m) return null; const v = Math.abs(+m[1]) + (+m[2] || 0) / 12 + (m[3] ? +m[3] / +m[4] / 12 : 0); return m[1].startsWith('-') ? -v : v; };
  const median = a => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

  BW.planFacade = async (rec, opts = {}) => {
    const sets = db.list('plans', rec.projectId).filter(r => r.kind !== 'image' && r.fileId);
    const key = sets.map(r => r.fileId).sort().join(',');
    if (cache.has(key)) return cache.get(key);
    const p = read(sets, opts).catch(e => { cache.delete(key); return { elevations: [], error: String((e && e.message) || e) }; });
    cache.set(key, p);
    return p;
  };

  async function read(sets, { progress }) {
    const out = { elevations: [], words: {} };
    let pages = 0;
    const words = out.words;
    for (const r of sets) {
      let doc;
      try { doc = await BW.planDoc(r); } catch (e) { continue; }
      for (let n = 1; n <= doc.numPages && pages < MAX_PAGES; n++, pages++) {
        let page, tc;
        try { page = await doc.getPage(n); tc = await page.getTextContent(); } catch (e) { continue; }
        const all = tc.items.map(i => i.str).join(' ').toUpperCase();
        noteWords(all, words);
        if (!/ELEVATION/.test(all)) continue;
        if (progress) progress(`Reading the elevations… sheet ${pages + 1}`);
        let d;
        try { d = await BW.autoPlan.readVector(page); } catch (e) { continue; }
        for (const v of views(d)) out.elevations.push(Object.assign(v, { sheet: n, file: r.id }));
      }
    }
    out.front = out.elevations.slice().sort((a, b) => score(b) - score(a))[0] || null;
    return out;
  }
  const glassLen = v => v.glass.reduce((t, g) => t + g.x1 - g.x0, 0);
  const score = v => glassLen(v) + (/FRONT|ENTRY|ENTRANCE/.test(v.title) ? 15 : 0) + v.towers.length * 3;

  /* the notes say what the special parts are made of */
  function noteWords(s, w) {
    const tally = (k, v) => { w[k] = w[k] || {}; w[k][v] = (w[k][v] || 0) + 1; };
    if (/WOOD\s*PANEL|WOOD[\s-]*LOOK|NICHIHA|VINTAGEWOOD|CEDAR|FIBER\s*CEMENT\s*(PANEL|SIDING)|WOOD\s*SIDING|TIMBER/.test(s)) tally('accent', 'wood');
    if (/STANDING\s*SEAM/.test(s)) tally('towerRoof', 'metal');
    const color = (re, k) => { const m = s.match(re); if (m) { const c = /BLACK/.test(m[0]) ? 'black' : /BRONZE/.test(m[0]) ? 'bronze' : /WHITE/.test(m[0]) ? 'white' : /GR[AE]Y|SILVER|CLEAR/.test(m[0]) ? 'gray' : /RED/.test(m[0]) ? 'red' : /GREEN/.test(m[0]) ? 'green' : null; if (c) tally(k, c); } };
    color(/(METAL\s*ROOF(ING)?|MATERIAL\s*ROOFING|ROOFING\s*:)[^.|]{0,60}?(BLACK|BRONZE|WHITE|GR[AE]Y|RED|GREEN|SILVER)/, 'roofColor');
    color(/STANDING\s*SEAM[^.|]{0,60}?(BLACK|BRONZE|WHITE|GR[AE]Y|RED|GREEN|SILVER)/, 'roofColor');
    color(/(CANOPY|AWNING)[^.|]{0,60}?(BLACK|BRONZE|WHITE|GR[AE]Y|SILVER|CLEAR)/, 'canopyColor');
    color(/COPING[^.|]{0,40}?(BLACK|BRONZE|WHITE|GR[AE]Y|SILVER)/, 'copingColor');
    if (/WALL\s*(MOUNTED|PACK)\s*(LIGHT|FIXTURE)|GOOSENECK|SCONCE/.test(s)) tally('lights', 'yes');
    if (/SHADE\s*CANOPY|AWNING|METAL\s*CANOPY|ALUM(INUM)?\.?\s*CANOPY|B\.?\s*O\.?\s*CANOPY/.test(s)) tally('canopy', 'yes');
    if (/\bSIGN(AGE)?\b/.test(s)) tally('sign', 'yes');
  }

  /* ---------- one sheet: find each exterior elevation and measure it ---------- */
  function views(d) {
    const T = d.texts.map(t => Object.assign({}, t, { s: t.str.toUpperCase().replace(/[‘’′`]/g, "'").replace(/[“”″]/g, '"') }));
    const hs = T.map(t => t.h).sort((a, b) => a - b), med = hs[Math.floor(hs.length / 2)] || 8;
    const titles = T.filter(t => t.h >= Math.max(med * 1.45, 10) && /ELEVATION|ELEV\b/.test(t.s) && !/INTERIOR|INT\.|TLT|TOILET|BATH|RESTROOM|KITCHEN|ENLARGED|CASEWORK|MILLWORK|SECTION|DETAIL|COUNTER|DOOR|WINDOW\s*TYPE|LEGEND|MARKER/.test(t.s));
    const notes = BW.autoPlan.scaleNotes(d.texts);
    const segs = d.segs.filter(s => s[4] !== -1);
    const out = [];
    const blobs = drawings(segs, d);
    for (const title of titles) {
      // scale note closest under or beside the title
      let sc = null, sd = Infinity;
      for (const n of notes) { const dd = Math.hypot(n.at.x - title.x, (n.at.y - title.y) * 1.5); if (dd < sd) { sd = dd; sc = n; } }
      if (!sc || sd > 260) continue;
      // the drawing this title names: the nearest good-sized cluster of linework above it (not one further up)
      const cand = blobs.filter(b => b.y1 <= title.y + b.cs * 2 && b.y1 >= title.y - d.H * .3 && title.x >= b.x0 - 60 && title.x <= b.x1 + 60);
      const big = Math.max(0, ...cand.map(b => b.n));
      const reg = cand.filter(b => b.n >= big * .2).sort((a, b) => (title.y - a.y1) - (title.y - b.y1))[0];
      if (!reg) continue;
      const v = measure(title, 1 / sc.k, T, segs, reg);
      if (v) out.push(v);
    }
    return out;
  }

  /* split a sheet into its separate drawings: linework clusters with clear space between them.
     Very long lines (sheet border, title block) are left out so they don't join everything together. */
  function drawings(segs, d) {
    const cs = Math.max(d.W, d.H) / 220, gw = Math.ceil(d.W / cs) + 1, gh = Math.ceil(d.H / cs) + 1;
    const occ = new Uint8Array(gw * gh), lim = Math.max(d.W, d.H) * .25;
    for (const s of segs) {
      const L = Math.hypot(s[2] - s[0], s[3] - s[1]); if (L > lim) continue;
      const n = Math.max(1, Math.ceil(L / cs));
      for (let i = 0; i <= n; i++) { const gx = Math.floor((s[0] + (s[2] - s[0]) * i / n) / cs), gy = Math.floor((s[1] + (s[3] - s[1]) * i / n) / cs); if (gx >= 0 && gy >= 0 && gx < gw && gy < gh) occ[gy * gw + gx] = 1; }
    }
    const lab = new Int32Array(gw * gh).fill(-1), out = [];
    for (let i = 0; i < occ.length; i++) {
      if (!occ[i] || lab[i] >= 0) continue;
      const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, n: 0, cs }, q = [i]; lab[i] = out.length;
      while (q.length) {
        const c = q.pop(), cx = c % gw, cy = (c - cx) / gw;
        b.n++; b.x0 = Math.min(b.x0, cx * cs); b.x1 = Math.max(b.x1, (cx + 1) * cs); b.y0 = Math.min(b.y0, cy * cs); b.y1 = Math.max(b.y1, (cy + 1) * cs);
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const j = ny * gw + nx; if (occ[j] && lab[j] < 0) { lab[j] = out.length; q.push(j); }
        }
      }
      if (b.n >= 30) out.push(b);
    }
    return out;
  }

  function measure(title, ppf0, T, segs, reg) {
    // only this drawing's linework and lettering
    const pad = reg.cs * 3, inReg = (x, y) => x >= reg.x0 - pad && x <= reg.x1 + pad && y >= reg.y0 - pad && y <= reg.y1 + pad;
    T = T.filter(t => inReg(t.x, t.y));
    segs = segs.filter(s => inReg(s[0], s[1]) && inReg(s[2], s[3]));
    const yTop = reg.y0 - pad, yBot = Math.min(title.y - 4, reg.y1 + pad);
    // height markers: a feet-inch value next to a word like PARAPET, CANOPY, FLOOR on its own level line
    const marks = [];
    for (const t of T) {
      if (t.y < yTop || t.y > yBot) continue;
      const v = feet(t.s);
      if (v == null || Math.abs(v) > 300) continue;
      const lab = T.filter(u => u !== t && Math.abs(u.y - t.y) < t.h * 2.6 && Math.abs(u.x - t.x) < t.h * 14 && /[A-Z]{3,}/.test(u.s) && feet(u.s) == null).sort((a, b) => (Math.abs(a.y - t.y) + Math.abs(a.x - t.x) * .45) - (Math.abs(b.y - t.y) + Math.abs(b.x - t.x) * .45))[0];
      // the level line: a horizontal stroke just below or through the marker text
      let ly = t.y + t.h * .7, best = Infinity;
      for (const s of segs) {
        if (Math.abs(s[1] - s[3]) > .3) continue;
        const y = s[1], x0 = Math.min(s[0], s[2]), x1 = Math.max(s[0], s[2]);
        if (x1 - x0 < t.h * 2 || t.x < x0 - t.h * 8 || t.x > x1 + t.h * 8) continue;
        const dy = Math.abs(y - t.y); if (dy < best && dy < t.h * 2.2) { best = dy; ly = y; }
      }
      marks.push({ v, y: ly, x: t.x, label: lab ? lab.s : '' });
    }
    const floorM = marks.find(m => /FLOOR|SLAB|F\.?F\.?E|FIN\.?\s*FL/.test(m.label) && Math.abs(m.v) < 0.01) || marks.find(m => Math.abs(m.v) < .01) || marks.find(m => /FLOOR|SLAB|F\.?F\.?E|FIN\.?\s*FL/.test(m.label));
    if (!floorM) return null;
    const y0 = floorM.y, v0 = floorM.v;
    // check the scale against the markers (the tallest one gives the best fix)
    let ppf = ppf0;
    const tall = marks.filter(m => m.v - v0 > 6 && m.y < y0).sort((a, b) => b.v - a.v);
    if (tall.length) { const fit = (y0 - tall[0].y) / (tall[0].v - v0); if (fit > ppf0 * .7 && fit < ppf0 * 1.4) ppf = fit; }
    const H = y => (y0 - y) / ppf; // height above the floor, feet
    const levels = {};
    for (const m of marks) {
      const h = m.v - v0, L = m.label;
      if (h < 0 || h > 80) continue;
      if (/PARAPET|COPING/.test(L)) levels.parapet = Math.max(levels.parapet || 0, h);
      else if (/TOWER|PEAK|RIDGE/.test(L)) levels.peak = Math.max(levels.peak || 0, h);
      else if (/CANOPY|AWNING/.test(L)) levels.canopy = h;
      else if (/SILL|MULLION/.test(L)) levels.sill = h;
      else if (/BEARING|STEEL|JOIST|PLATE|T\.?\s*O\.?\s*(WALL|MASONRY)/.test(L)) levels.wall = h;
    }
    const maxH = Math.max(30, ...marks.map(m => m.v - v0)) + 4;
    const near = (x, y) => T.some(t => Math.abs(t.x - x) < t.w / 2 + t.h * 1.2 && Math.abs(t.y - y) < t.h * 1.4);
    const S = segs.filter(s => {
      const ya = Math.max(s[1], s[3]), yb = Math.min(s[1], s[3]);
      return yb > y0 - maxH * ppf && ya < y0 + ppf * .6 && yb > yTop && ya < yBot && Math.hypot(s[2] - s[0], s[3] - s[1]) > ppf * .25;
    });
    // the building: tall vertical edges standing near the floor line, in the cluster nearest the title
    // vertical lines, with pieces of the same line (a mullion broken at each transom bar) joined back together
    const raw = S.filter(s => Math.abs(s[2] - s[0]) < ppf * .05).map(s => ({ x: (s[0] + s[2]) / 2, lo: H(Math.max(s[1], s[3])), hi: H(Math.min(s[1], s[3])) })).sort((a, b) => a.x - b.x || a.lo - b.lo);
    const verts = [];
    for (let i = 0; i < raw.length;) {
      let j = i; while (j + 1 < raw.length && raw[j + 1].x - raw[i].x < ppf * .04) j++;
      const col = raw.slice(i, j + 1).sort((a, b) => a.lo - b.lo);
      let cur = null;
      for (const v of col) { if (cur && v.lo <= cur.hi + .6) cur.hi = Math.max(cur.hi, v.hi); else { if (cur) verts.push(cur); cur = { x: v.x, lo: v.lo, hi: v.hi }; } }
      if (cur) verts.push(cur);
      i = j + 1;
    }
    const stand = verts.filter(v => v.lo < 5 && v.hi - v.lo > 5).sort((a, b) => a.x - b.x);
    if (stand.length < 2) return null;
    // edges belong to one building when a wall line (coursing, parapet, base) runs across the gap between them
    const hzAll = S.filter(s => Math.abs(s[1] - s[3]) < ppf * .05 && Math.abs(s[2] - s[0]) > ppf * 2 && !(near(s[0], s[1]) || near(s[2], s[3]))).map(s => ({ a: Math.min(s[0], s[2]), b: Math.max(s[0], s[2]), h: H(s[1]) })).filter(s => s.h > .2 && s.h < maxH - 3);
    const bridged = (a, b) => hzAll.some(s => s.a <= a + ppf * .5 && s.b >= b - ppf * .5);
    const groups = [];
    for (const v of stand) { const g = groups[groups.length - 1]; if (g && (v.x - g.x1 < ppf * 20 || bridged(g.x1, v.x))) { g.x1 = v.x; g.n++; } else groups.push({ x0: v.x, x1: v.x, n: 1 }); }
    const g = groups.sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - title.x) / (a.x1 - a.x0 + 1) - Math.abs((b.x0 + b.x1) / 2 - title.x) / (b.x1 - b.x0 + 1))[0];
    const X0 = g.x0, X1 = g.x1, W = (X1 - X0) / ppf;
    if (W < 15) return null;
    const ex = x => (x - X0) / ppf;
    const inside = S.filter(s => Math.min(s[0], s[2]) > X0 - ppf * 3 && Math.max(s[0], s[2]) < X1 + ppf * 3 && !(near(s[0], s[1]) || near(s[2], s[3])));
    // level lines (TOWER PEAK, PARAPET ... drawn across the whole view, often dashed) are not the building's outline
    const levelYs = marks.map(m => m.y);
    const leader = leaders(S, T, ppf, X0, X1, y0 - (Math.max(20, ...marks.map(m => m.v - v0)) + 1) * ppf);
    const isLevel = s => leader.has(s) || (Math.abs(s[1] - s[3]) < ppf * .05 && levelYs.some(y => Math.abs(y - s[1]) < ppf * .15));

    if (BW.planFacade.debug) BW.planFacade.debug.push({ title: title.s, S, T, ppf, y0, X0, X1 });
    // silhouette: the highest thing drawn over each half foot
    const bins = Math.ceil(W * 2) + 1, top = new Array(bins).fill(0);
    for (const s of S.filter(s => Math.max(s[0], s[2]) > X0 - ppf && Math.min(s[0], s[2]) < X1 + ppf && !isLevel(s) && !(near(s[0], s[1]) || near(s[2], s[3])))) {
      const xa = Math.max(0, ex(Math.min(s[0], s[2]))), xb = Math.min(W, ex(Math.max(s[0], s[2])));
      for (let b = Math.floor(xa * 2); b <= Math.ceil(xb * 2) && b < bins; b++) {
        const x = b / 2, t = s[2] !== s[0] ? (X0 + x * ppf - s[0]) / (s[2] - s[0]) : 0;
        const y = s[2] !== s[0] ? s[1] + clamp01(t) * (s[3] - s[1]) : Math.min(s[1], s[3]);
        top[b] = Math.max(top[b], H(y));
      }
    }
    const parapet = levels.parapet || median(top.filter(h => h > 8));
    // towers: stretches rising well above the usual roofline (a metal band or a parapet cap can sit a bit above the parapet marker)
    const lows = top.filter(h => h > 6).sort((a, b) => a - b);
    const roofline = Math.max(parapet, lows[Math.floor(lows.length * .35)] || 0);
    const towers = [];
    let run = null;
    for (let b = 0; b <= bins; b++) {
      const hi = b < bins && top[b] > roofline + 2.5;
      if (hi && !run) run = { b0: b, b1: b };
      else if (hi) run.b1 = b;
      else if (run && b - run.b1 > 2) { if ((run.b1 - run.b0) / 2 >= 5) towers.push(run); run = null; }
    }
    if (run && (run.b1 - run.b0) / 2 >= 5) towers.push(run);
    const tw = towers.map(r => {
      // widen to the eaves: keep going while the outline still slopes down and stays above the roofline
      while (r.b0 > 0 && top[r.b0 - 1] <= top[r.b0] + .05 && top[r.b0 - 1] > roofline + .4) r.b0--;
      while (r.b1 < bins - 1 && top[r.b1 + 1] <= top[r.b1] + .05 && top[r.b1 + 1] > roofline + .4) r.b1++;
      const hsr = top.slice(r.b0, r.b1 + 1), peak = Math.max(...hsr);
      const edge = median(hsr.slice(0, 3).concat(hsr.slice(-3)));
      return { x0: r.b0 / 2, x1: r.b1 / 2, peak: levels.peak && Math.abs(levels.peak - peak) < 4 ? levels.peak : peak, eave: edge, shape: peak - edge > 1.2 ? 'pitched' : 'flat' };
    });

    // storefront: mullions standing on the sill or the floor, up to a head between 6.5 and 14 feet
    const mull = verts.filter(v => v.lo < 4.5 && v.hi > 6.5 && v.hi < 14.5 && v.hi - v.lo > 3.5 && v.x > X0 - ppf && v.x < X1 + ppf).sort((a, b) => a.x - b.x);
    const headGuess = mull.length ? median(mull.map(v => v.hi)) : 0;
    // pilasters: tall narrow columns away from the ends, standing well above the glass
    const tallV = verts.filter(v => v.lo < 5 && v.hi > Math.max(Math.min(parapet, 14) - 2, headGuess + 1.5) && v.hi - v.lo > 8 && ex(v.x) > 1.5 && ex(v.x) < W - 1.5).sort((a, b) => a.x - b.x);
    const pil = [];
    for (const v of tallV) { const p = pil[pil.length - 1]; if (p && v.x - p.xb < ppf * 3.5 && v.x - p.xa < ppf * 4.5) { p.xb = v.x; p.top = Math.max(p.top, v.hi); p.n++; } else pil.push({ xa: v.x, xb: v.x, top: v.hi, n: 1 }); }
    const pilasters = pil.filter(p => p.n >= 2 && (p.xb - p.xa) / ppf >= .9).map(p => ({ x0: ex(p.xa), x1: ex(p.xb), top: p.top }));
    const pilBetween = (a, b) => pilasters.some(p => ex(a) < p.x1 && ex(b) > p.x0);
    // glass runs: mullions close together, split wherever a pilaster stands between them
    const runs = [];
    for (const v of mull) { const r = runs[runs.length - 1]; if (r && v.x - r.x1 < ppf * 7 && !pilBetween(r.x1 + 1e-3, v.x - 1e-3)) { r.x1 = v.x; r.list.push(v); } else runs.push({ x0: v.x, x1: v.x, list: [v] }); }
    // the line pieces as drawn (not joined) say where the sill is and which frames are door jambs
    const pieces = (a, b) => raw.filter(v => v.x >= a - ppf * .1 && v.x <= b + ppf * .1);
    const glass = runs.filter(r => r.list.length >= 3 && (r.x1 - r.x0) / ppf >= 3).map(r => {
      const head = median(r.list.map(v => v.hi));
      const pc = pieces(r.x0, r.x1);
      const sills = pc.filter(v => v.lo > 1 && v.lo < 4.5 && v.hi > head - 1.5).map(v => v.lo);
      const xs = []; for (const v of r.list) { const x = ex(v.x); if (!xs.length || x - xs[xs.length - 1] > .7) xs.push(x); }
      const jambs = pc.filter(v => v.lo < .8 && v.hi > 6.3);
      const doorish = jambs.filter(v => v.hi < head - .6);
      // door openings: jambs standing on the floor inside the run (not its two end jambs), 2.5 to 9 feet apart
      const fl = []; for (const v of jambs.slice().sort((a, b) => a.x - b.x)) { const x = ex(v.x); if (x - ex(r.x0) < 1 || ex(r.x1) - x < 1) continue; if (!fl.length || x - fl[fl.length - 1].x1 > .9) fl.push({ x0: x, x1: x }); else fl[fl.length - 1].x1 = x; }
      const doorSpans = [];
      for (let i = 0; i + 1 < fl.length; i++) {
        let j = i + 1; while (j + 1 < fl.length && fl[j + 1].x1 - fl[i].x0 <= 8.5) j++;
        const a = fl[i].x1, b = fl[j].x0;
        if (b - a >= 2.5 && b - a <= 9) { doorSpans.push([a, b]); i = j; }
      }
      return { doorSpans, x0: ex(r.x0), x1: ex(r.x1), head, sill: sills.length >= 2 ? median(sills) : 0, mull: xs, doorHead: doorish.length ? median(doorish.map(v => v.hi)) : null };
    });

    // canopies: horizontal bands at the canopy marker (or just over the storefront head)
    const cy = levels.canopy || (glass.length ? median(glass.map(gl => gl.head)) : 0);
    const canopies = [];
    if (cy) {
      const hz = inside.filter(s => !isLevel(s) && Math.abs(s[1] - s[3]) < ppf * .05 && Math.abs(s[2] - s[0]) > ppf * 3).map(s => ({ y: H(s[1]), a: ex(Math.min(s[0], s[2])), b: ex(Math.max(s[0], s[2])) })).filter(s => s.y > cy - .3 && s.y < cy + 1.6);
      const iv = hz.filter(s => s.y > cy + .2).map(s => [s.a, s.b, s.y]).sort((a, b) => a[0] - b[0]);
      for (const [a, b, y] of iv) { const c = canopies[canopies.length - 1]; if (c && a <= c.x1 + .5) { c.x1 = Math.max(c.x1, b); c.top = Math.max(c.top, y); } else canopies.push({ x0: a, x1: b, y: cy, top: y }); }
    }
    return {
      title: title.s, w: W, ppf, levels, parapet, roofline, band: roofline - parapet > 1.2 && roofline - parapet < 6 ? { y0: parapet, y1: roofline } : null, sil: top.filter((_, i) => i % 2 === 0).map(h => Math.round(h)), marks: marks.map(m => [Math.round(m.v * 100) / 100, m.label]),
      glass, towers: tw, pilasters,
      canopies: canopies.filter(c => c.x1 - c.x0 >= 4 && c.x1 - c.x0 < W * .9),
    };
  }
  const clamp01 = t => Math.max(0, Math.min(1, t));

  /* note leaders: a line (often a short level shoulder, then a slant) from a callout's text to the thing it names.
     Start at loose ends that sit by lettering, above the highest level marker or out past the building's ends,
     and follow the line through its bends (points where only two lines meet). */
  function leaders(S, T, ppf, X0, X1, yHigh) {
    const tol = ppf * .12, key = (x, y) => `${Math.round(x / tol)},${Math.round(y / tol)}`;
    const at = new Map();
    const add = (x, y, i) => { for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) { const k = `${Math.round(x / tol) + dx},${Math.round(y / tol) + dy}`; if (!at.has(k)) at.set(k, new Set()); at.get(k).add(i); } };
    S.forEach((s, i) => { add(s[0], s[1], i); add(s[2], s[3], i); });
    // the same line drawn twice counts once
    const canon = s => { const a = key(s[0], s[1]), b = key(s[2], s[3]); return a < b ? a + '/' + b : b + '/' + a; };
    const cid = S.map(canon);
    const others = (x, y, i) => [...(at.get(key(x, y)) || [])].filter(j => cid[j] !== cid[i]).filter((j, n, arr) => arr.findIndex(m => cid[m] === cid[j]) === n);
    const byText = (x, y) => T.some(t => Math.abs(x - t.x) < t.w / 2 + t.h * 6 && Math.abs(y - t.y) < t.h * 1.4); // text positions are centers
    const loose = (x, y) => byText(x, y) || y < yHigh || x < X0 - ppf || x > X1 + ppf;
    const out = new Set(), q = [];
    S.forEach((s, i) => { for (const e of [0, 2]) if (!others(s[e], s[e + 1], i).length && loose(s[e], s[e + 1])) { out.add(s); q.push([i, e]); } });
    while (q.length) {
      const [i, e] = q.pop(), s = S[i], fx = s[2 - e], fy = s[3 - e]; // the other end
      const nb = others(fx, fy, i);
      // a bend joins two lines; above the drawing or by the lettering a leader can also fan out to several things
      if (nb.length !== 1 && !(nb.length > 1 && loose(fx, fy))) continue;
      for (const j of nb) {
        const t = S[j];
        if (out.has(t)) continue;
        out.add(t);
        q.push([j, Math.hypot(t[0] - fx, t[1] - fy) < tol * 1.5 ? 0 : 2]);
      }
    }
    const ids = new Set([...out].map(s => cid[S.indexOf(s)]));
    S.forEach((s, i) => { if (ids.has(cid[i])) out.add(s); });
    return out;
  }
})(window.BW);
