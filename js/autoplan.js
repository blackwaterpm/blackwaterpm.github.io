/* Blackwater PM — reads a floor plan sheet and builds a rough 3D model from it, with no tracing.
   PDFs from CAD: walls are pairs of parallel lines 3.5"–14" apart, door swings are quarter arcs, windows are
   extra lines inside a wall, equipment is closed shapes named by nearby text ("FRYER", "GONDOLA", "WC").
   Scans and images: walls are solid dark bands, or pairs of straight drawn lines, found in the pixels.
   Scale comes from the sheet (if set), the "1/4" = 1'-0"" note, door swing sizes, or typical wall thickness.
   It is meant to look right, not to be exact: anything unknown gets a reasonable stand-in.
   Result (sheet units, heights in feet):
   { ok, source, k, scaleFrom, scaleLabel, height, walls:[{a,b,t,ext}], openings:[{a,b,t,kind,leaves}], items:[{kind,cx,cy,w,d,rot,label}], bbox, notes } */
(function (BW) {
  const cache = new Map();
  const tick = () => new Promise(r => setTimeout(r, 0));
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

  /* ---------- equipment words ---------- */
  const KINDS = [
    [/WALK[\s-]*IN|BEER\s*CAVE|COOLER\s*BOX|FREEZER\s*BOX/, 'walkin'],
    [/REACH[\s-]*IN|COOLER\s*DOOR|GLASS\s*DOOR|DOOR\s*COOLER|MERCHANDISER|DISPLAY\s*COOLER|OPEN\s*AIR/, 'coolerdoors'],
    [/\bICE\b|ICE\s*MERCH|ICE\s*CHEST|ICE\s*BIN|ICE\s*MAKER/, 'ice'],
    [/HOOD|EXHAUST/, 'hood'],
    [/FRYER|GRIDDLE|RANGE|OVEN|CHAR\s*BROIL|GRILL|STEAM|WARMER|HOLDING|MAKE[\s-]*LINE|MAKE\s*TABLE|PREP|PIZZA|PROOF|TOASTER|MICROWAVE|ROLLER|HOT\s*CASE|HOT\s*FOOD|DUMP\s*STATION|FOOD\s*WELL/, 'kitchen'],
    [/3[\s-]*COMP|SINK|\bLAV\b|LAVATORY|MOP|BASIN|DISH\s*WASH|DISHWASHER/, 'sink'],
    [/\bW\.?\s?C\.?\b|TOILET|WATER\s*CLOSET/, 'toilet'],
    [/URINAL|\bUR\b/, 'urinal'],
    [/GONDOLA|SHELV|SHELF|\bRACK|DISPLAY|END\s*CAP|ENDCAP|FIXTURE|MERCH/, 'shelf'],
    [/COUNTER|CASH\s*WRAP|CASHWRAP|CHECK\s*OUT|CHECKOUT|REGISTER|\bPOS\b|TRANSACTION|SERVICE\s*COUNTER/, 'counter'],
    [/COFFEE|FOUNTAIN|SODA|BEVERAGE|DISPENSER|SLUSH|FROZEN\s*BEV|CAPPUCCINO|TEA\b/, 'bev'],
    [/REFRIG|FRIDGE|FREEZER|COOLER/, 'fridge'],
    [/\bATM\b/, 'atm'],
    [/WATER\s*HEATER|\bW\.?\s?H\.?\b|\bEWH\b|\bHWH\b/, 'heater'],
    [/DESK|WORK\s*STATION|WORKSTATION/, 'desk'],
    [/TABLE/, 'table'],
    [/BOOTH|BENCH|BANQUETTE|SEATING/, 'booth'],
    [/CHAIR|STOOL/, 'chair'],
    [/LOCKER|CABINET|CASEWORK|STORAGE\s*SHELV|MILLWORK/, 'cabinet'],
    [/\bSAFE\b/, 'safe'],
    [/ELEC.*PANEL|\bPANEL\b|\bMDP\b|SWITCHBOARD|DISCONNECT/, 'panel'],
  ];
  const kindOf = s => { s = String(s || '').toUpperCase(); for (const [re, k] of KINDS) if (re.test(s)) return k; return ''; };
  BW.autoKindOf = kindOf;

  /* ---------- scale notes ---------- */
  const frac = s => { s = s.trim(); const m = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(s); if (m) return +m[1] + m[2] / m[3]; const f = /^(\d+)\s*\/\s*(\d+)$/.exec(s); if (f) return f[1] / f[2]; return parseFloat(s); };
  function scaleNotes(texts) {
    const out = [];
    const norm = s => s.replace(/[″”“]/g, '"').replace(/[′’‘`]/g, "'").replace(/\s+/g, ' ');
    const arch = /(\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d*\.\d+|\d+)\s*"\s*=\s*1\s*'\s*(?:-\s*0\s*"?)?/g;
    const eng = /1\s*"\s*=\s*(\d+(?:\.\d+)?)\s*'/g;
    for (let i = 0; i < texts.length; i++) {
      const s = norm([texts[i].str, texts[i + 1] && texts[i + 1].str, texts[i + 2] && texts[i + 2].str, texts[i + 3] && texts[i + 3].str].filter(Boolean).join(' '));
      let m;
      arch.lastIndex = 0;
      while ((m = arch.exec(s))) { if (m.index > texts[i].str.length + 2) break; const x = frac(m[1]); if (x > 0 && x <= 3) out.push({ k: 1 / (72 * x), label: `${m[1].replace(/\s+/g, ' ')}" = 1'-0"`, at: texts[i] }); }
      eng.lastIndex = 0;
      while ((m = eng.exec(s))) { if (m.index > texts[i].str.length + 2) break; const n = +m[1]; if (n >= 5 && n <= 200) out.push({ k: n / 72, label: `1" = ${n}'`, at: texts[i] }); }
    }
    const seen = new Set();
    return out.filter(o => { const key = o.at.x.toFixed(0) + o.at.y.toFixed(0) + o.label; if (seen.has(key)) return false; seen.add(key); return true; });
  }
  function pickScale(notes, texts) {
    if (!notes.length) return null;
    const plans = texts.filter(t => /PLAN/i.test(t.str) && !/SITE|ROOF|CEILING|REFLECT|ELECTRIC|PLUMB|MECH|LIGHT|POWER|DEMO|FOUNDATION|FRAMING|KEY\s*PLAN/i.test(t.str));
    if (plans.length) {
      // the note under the biggest plan title belongs to the main drawing (small views have their own scales)
      let best = null, bd = Infinity;
      for (const n of notes) for (const p of plans) { const d = dist([n.at.x, n.at.y], [p.x, p.y]) / Math.max(1, p.h || 1); if (d < bd) { bd = d; best = n; } }
      if (best) return Object.assign({}, best, { titled: bd * 1 < 12 });
    }
    const counts = new Map();
    notes.forEach(n => counts.set(n.label, (counts.get(n.label) || 0) + 1));
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    return notes.find(n => n.label === top);
  }
  function ceilingHeight(texts) {
    const all = texts.map(t => t.str).join(' ').replace(/[′’‘]/g, "'").replace(/[″”“]/g, '"');
    const m = /(?:CLG\.?|CEILING)\s*(?:HT\.?|HEIGHT)?\s*(?:@|AT|=|:)?\s*(\d{1,2})\s*'\s*-?\s*(\d{1,2})?/i.exec(all) || /(\d{1,2})\s*'\s*-?\s*(\d{1,2})?\s*"?\s*(?:A\.?F\.?F\.?)?\s*(?:CLG|CEILING)/i.exec(all);
    if (!m) return null;
    const h = +m[1] + (m[2] ? +m[2] / 12 : 0);
    return h >= 8 && h <= 24 ? h : null;
  }

  /* ================= PDF vector reading ================= */
  async function readVector(pdfPage) {
    const lib = window.pdfjsLib, OPS = lib.OPS;
    const vp = pdfPage.getViewport({ scale: 1 });
    const [ol, tc] = await Promise.all([pdfPage.getOperatorList(), pdfPage.getTextContent().catch(() => ({ items: [] }))]);
    const segs = [], arcs = [], shapes = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [], wstack = [];
    let lw = 1;
    const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
    const P = (x, y) => { const X = ctm[0] * x + ctm[2] * y + ctm[4], Y = ctm[1] * x + ctm[3] * y + ctm[5]; return vp.convertToViewportPoint(X, Y); };
    let pending = [];
    const bez = (p0, c1, c2, p3, t) => { const u = 1 - t; return [u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p3[1]]; };
    const circle = (a, b, c) => {
      const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
      if (Math.abs(d) < 1e-9) return null;
      const a2 = a[0] * a[0] + a[1] * a[1], b2 = b[0] * b[0] + b[1] * b[1], c2 = c[0] * c[0] + c[1] * c[1];
      const x = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d, y = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
      return { c: [x, y], r: Math.hypot(a[0] - x, a[1] - y) };
    };
    const addPath = (ops, args) => {
      let j = 0, sub = null, cur = null, start = null;
      const begin = p => { sub = { pts: [p], segs: [], curved: false, closed: false, arcs: [] }; pending.push(sub); start = cur = p; };
      for (const op of ops) {
        if (op === OPS.moveTo) { begin(P(args[j], args[j + 1])); j += 2; }
        else if (op === OPS.lineTo) { const p = P(args[j], args[j + 1]); j += 2; if (!sub) begin(cur || p); sub.segs.push([cur, p]); sub.pts.push(p); cur = p; }
        else if (op === OPS.curveTo || op === OPS.curveTo2 || op === OPS.curveTo3) {
          let c1, c2, p3;
          if (op === OPS.curveTo) { c1 = P(args[j], args[j + 1]); c2 = P(args[j + 2], args[j + 3]); p3 = P(args[j + 4], args[j + 5]); j += 6; }
          else if (op === OPS.curveTo2) { c1 = cur; c2 = P(args[j], args[j + 1]); p3 = P(args[j + 2], args[j + 3]); j += 4; }
          else { c1 = P(args[j], args[j + 1]); c2 = p3 = P(args[j + 2], args[j + 3]); j += 4; }
          if (!sub) begin(cur || p3);
          const p0 = cur;
          for (let t = 1; t <= 6; t++) sub.pts.push(bez(p0, c1, c2, p3, t / 6));
          sub.curved = true;
          const ci = circle(p0, bez(p0, c1, c2, p3, .5), p3);
          if (ci) {
            const a0 = Math.atan2(p0[1] - ci.c[1], p0[0] - ci.c[0]), a1 = Math.atan2(p3[1] - ci.c[1], p3[0] - ci.c[0]);
            let sw = Math.abs(a1 - a0); if (sw > Math.PI) sw = 2 * Math.PI - sw;
            const last = sub.arcs[sub.arcs.length - 1];
            if (last && dist(last.c, ci.c) < ci.r * .04 && Math.abs(last.r - ci.r) < ci.r * .04 && dist(last.p1, p0) < ci.r * .02) { last.p1 = p3; last.sweep += sw; }
            else sub.arcs.push({ c: ci.c, r: ci.r, p0, p1: p3, sweep: sw });
          }
          cur = p3;
        }
        else if (op === OPS.closePath) { if (sub && start && cur && dist(start, cur) > 1e-6) sub.segs.push([cur, start]); if (sub) sub.closed = true; cur = start; }
        else if (op === OPS.rectangle) {
          const x = args[j], y = args[j + 1], w = args[j + 2], h = args[j + 3]; j += 4;
          const a = P(x, y), b = P(x + w, y), c = P(x + w, y + h), d = P(x, y + h);
          pending.push({ pts: [a, b, c, d], segs: [[a, b], [b, c], [c, d], [d, a]], curved: false, closed: true, arcs: [], rect: true });
          cur = start = a; sub = null;
        }
      }
    };
    const FILL = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
    const STROKE = new Set([OPS.stroke, OPS.closeStroke]);
    const commit = filled => {
      for (const s of pending) {
        for (const [p, q] of s.segs) segs.push([p[0], p[1], q[0], q[1], filled === true ? -1 : Math.round(lw * Math.hypot(ctm[0], ctm[1]) * 100) / 100]);
        for (const a of s.arcs) arcs.push(a);
        if ((s.closed || (s.pts.length > 3 && dist(s.pts[0], s.pts[s.pts.length - 1]) < 1e-3)) && s.pts.length >= 3) shapes.push({ pts: s.pts, curved: s.curved, filled, rect: !!s.rect });
      }
      pending = [];
    };
    const { fnArray: fn, argsArray: ar } = ol;
    for (let i = 0; i < fn.length; i++) {
      const f = fn[i], a = ar[i];
      if (f === OPS.save) { stack.push(ctm); wstack.push(lw); }
      else if (f === OPS.restore) { ctm = stack.pop() || ctm; if (wstack.length) lw = wstack.pop(); }
      else if (f === OPS.setLineWidth) lw = a[0];
      else if (f === OPS.transform) ctm = mul(ctm, a);
      else if (f === OPS.paintFormXObjectBegin) { stack.push(ctm); if (a && a[0]) ctm = mul(ctm, a[0]); }
      else if (f === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
      else if (f === OPS.constructPath) addPath(a[0], a[1]);
      else if (f === OPS.fillStroke || f === OPS.eoFillStroke || f === OPS.closeFillStroke || f === OPS.closeEOFillStroke) commit(lw * Math.hypot(ctm[0], ctm[1]) < .05 ? true : 'both');
      else if (FILL.has(f)) commit(true);
      else if (STROKE.has(f)) commit(false);
      else if (f === OPS.endPath) pending = [];
      if (segs.length > 400000) break;
    }
    const texts = [];
    for (const it of tc.items || []) {
      if (!it.str || !it.str.trim()) continue;
      const t = it.transform;
      const p = vp.convertToViewportPoint(t[4], t[5]);
      const sx = Math.hypot(t[0], t[1]) || 1, h = Math.hypot(t[2], t[3]) || 1;
      const ux = t[0] / sx, uy = -t[1] / sx, vx = t[2] / h, vy = -t[3] / h;
      const w = it.width || it.str.length * h * .55;
      texts.push({ str: it.str.trim(), x: p[0] + ux * w / 2 + vx * h / 2, y: p[1] + uy * w / 2 + vy * h / 2, w, h });
    }
    return { segs, arcs, shapes, texts, W: vp.width, H: vp.height };
  }

  /* ---------- parallel line pairs → wall pieces ---------- */
  function lineList(segs, minLen) {
    const L = [];
    for (const s of segs) {
      const dx = s[2] - s[0], dy = s[3] - s[1], len = Math.hypot(dx, dy);
      if (len < minLen) continue;
      let ang = Math.atan2(dy, dx); if (ang < 0) ang += Math.PI; if (ang >= Math.PI) ang -= Math.PI;
      L.push({ s, ang, len });
    }
    return L;
  }
  function clusters(lines) {
    const deg = l => l.ang * 180 / Math.PI;
    const bins = new Map();
    for (const l of lines) { const b = Math.round(deg(l) * 2) % 360; if (!bins.has(b)) bins.set(b, []); bins.get(b).push(l); }
    const keys = [...bins.keys()].sort((a, b) => a - b);
    const groups = [];
    let g = null, lastKey = -99;
    for (const k of keys) { if (!g || k - lastKey > 1) { g = []; groups.push(g); } g.push(...bins.get(k)); lastKey = k; }
    if (groups.length > 1 && keys[0] === 0 && keys[keys.length - 1] === 359) { groups[0].push(...groups.pop()); }
    return groups.map(list => {
      let sx = 0, sy = 0;
      for (const l of list) { sx += Math.cos(2 * l.ang) * l.len; sy += Math.sin(2 * l.ang) * l.len; }
      const ang = Math.atan2(sy, sx) / 2;
      const dx = Math.cos(ang), dy = Math.sin(ang);
      const items = list.map(l => {
        const [x1, y1, x2, y2] = l.s;
        const a = x1 * dx + y1 * dy, b = x2 * dx + y2 * dy;
        return { o: (-dy * (x1 + x2) + dx * (y1 + y2)) / 2, s0: Math.min(a, b), s1: Math.max(a, b), len: l.len };
      }).sort((p, q) => p.o - q.o);
      return { ang, dx, dy, items };
    });
  }
  function spacingPeak(groups, lo, hi) {
    const hist = new Map();
    for (const g of groups) {
      const it = g.items;
      for (let i = 0; i < it.length; i++) for (let j = i + 1; j < it.length && it[j].o - it[i].o <= hi; j++) {
        const gap = it[j].o - it[i].o;
        if (gap < lo) continue;
        const ov = Math.min(it[i].s1, it[j].s1) - Math.max(it[i].s0, it[j].s0);
        if (ov <= Math.min(it[i].len, it[j].len) * .5) continue;
        const b = Math.round(gap * 4) / 4;
        hist.set(b, (hist.get(b) || 0) + ov);
      }
    }
    let best = 0, bw = 0;
    for (const [b, w] of hist) { const s = w + (hist.get(b - .25) || 0) * .5 + (hist.get(b + .25) || 0) * .5; if (s > bw) { bw = s; best = b; } }
    return best;
  }
  function pairPieces(groups, k) {
    const tmin = .29 / k, tmax = 1.17 / k, minOv = 1 / k;
    const pieces = [];
    for (const g of groups) {
      const it = g.items, cand = [];
      for (let i = 0; i < it.length; i++) for (let j = i + 1; j < it.length && it[j].o - it[i].o <= tmax; j++) {
        const gap = it[j].o - it[i].o;
        if (gap < tmin) continue;
        const s0 = Math.max(it[i].s0, it[j].s0), s1 = Math.min(it[i].s1, it[j].s1);
        if (s1 - s0 < minOv) continue;
        // the two faces of a real wall usually run the same length; a wall face next to a fixture does not
        cand.push({ lo: it[i].o, hi: it[j].o, s0, s1, gap, i, j, q: (s1 - s0) / Math.max(it[i].len, it[j].len) });
        if (cand.length > 60000) break;
      }
      cand.sort((a, b) => b.q - a.q || a.gap - b.gap);
      // a stretch of line can be the face of one wall only, and a wall band has no other lines running inside it
      const used = new Map();
      const usedOver = (n, a, b) => (used.get(n) || []).reduce((t, [p, q]) => t + Math.max(0, Math.min(b, q) - Math.max(a, p)), 0);
      const kept = [];
      for (const c of cand) {
        // cut out the stretches where other lines run inside the band (window glass, a fixture's edge)
        let parts = [[c.s0, c.s1]];
        for (let n = c.i + 1; n < c.j; n++) {
          const l = it[n];
          if (l.o <= c.lo + c.gap * .08 || l.o >= c.hi - c.gap * .08) continue;
          parts = parts.flatMap(([a, b]) => (l.s1 <= a || l.s0 >= b) ? [[a, b]] : [[a, l.s0], [l.s1, b]]).filter(([a, b]) => b - a > 1e-6);
        }
        for (const [a, b] of parts) {
          if (b - a < minOv) continue;
          if (usedOver(c.i, a, b) > (b - a) * .5 || usedOver(c.j, a, b) > (b - a) * .5) continue;
          kept.push(Object.assign({}, c, { s0: a, s1: b }));
          for (const n of [c.i, c.j]) { if (!used.has(n)) used.set(n, []); used.get(n).push([a, b]); }
        }
      }
      // drop regular patterns (tile grids, stacked dimension lines): chains of 3+ equal bands side by side
      const tol = t => t * .15;
      const adj = kept.map(() => []);
      for (let a = 0; a < kept.length; a++) for (let b = 0; b < kept.length; b++) {
        if (a === b) continue;
        const A = kept[a], B = kept[b];
        if (Math.abs(A.hi - B.lo) < tol(A.gap) && Math.abs(A.gap - B.gap) < A.gap * .2 && Math.min(A.s1, B.s1) - Math.max(A.s0, B.s0) > 0) { adj[a].push(b); adj[b].push(a); }
      }
      const bad = new Set();
      kept.forEach((_, a) => { if (adj[a].length >= 2) { bad.add(a); adj[a].forEach(b => bad.add(b)); } });
      kept.forEach((c, a) => { if (!bad.has(a)) pieces.push({ ang: g.ang, dx: g.dx, dy: g.dy, o: (c.lo + c.hi) / 2, s0: c.s0, s1: c.s1, t: c.gap }); });
    }
    return pieces;
  }

  /* ---------- shared: pieces → wall runs with openings ---------- */
  function runsFrom(pieces, k, inner, arcs) {
    const ft = x => x * k, un = f => f / k;
    pieces.sort((a, b) => a.ang - b.ang || a.o - b.o);
    const groups = [];
    for (const p of pieces) {
      const g = groups.find(q => Math.abs(q.ang - p.ang) < .02 && Math.abs(q.o - p.o) < Math.max(q.t, p.t) * .45 && Math.max(q.t, p.t) / Math.min(q.t, p.t) < 1.7);
      if (g) { g.list.push(p); g.o = (g.o * g.w + p.o * (p.s1 - p.s0)) / (g.w + (p.s1 - p.s0)); g.w += p.s1 - p.s0; }
      else groups.push({ ang: p.ang, dx: p.dx, dy: p.dy, o: p.o, t: p.t, w: p.s1 - p.s0, list: [p] });
    }
    const runs = [];
    for (const g of groups) {
      g.t = g.list.map(p => p.t).sort((a, b) => a - b)[Math.floor(g.list.length / 2)];
      const iv = g.list.map(p => [p.s0, p.s1]).sort((a, b) => a[0] - b[0]);
      const merged = [];
      for (const [a, b] of iv) {
        const last = merged[merged.length - 1];
        if (last && a - last[1] < un(1.2)) last[1] = Math.max(last[1], b); else merged.push([a, b]);
      }
      const total = merged.reduce((s, [a, b]) => s + b - a, 0);
      if (ft(total) < 1.5) continue;
      const P = s => [g.dx * s - g.dy * g.o, g.dy * s + g.dx * g.o];
      const run = { ang: g.ang, dx: g.dx, dy: g.dy, o: g.o, t: g.t, P, solids: [], openings: [] };
      for (let i = 0; i < merged.length; i++) {
        run.solids.push(merged[i]);
        if (i < merged.length - 1) {
          const a = merged[i][1], b = merged[i + 1][0], w = ft(b - a);
          if (w <= 30) run.openings.push({ s0: a, s1: b, kind: w <= 9 ? 'door' : 'open', leaves: [] });
          else if (w <= 90) run.openings.push({ s0: a, s1: b, kind: 'open', wide: true, leaves: [] });
        }
      }
      // windows: lines inside the wall band
      if (inner) {
        const lines = inner(run);
        const cov = [];
        for (const [a, b] of lines.sort((p, q) => p[0] - q[0])) { const last = cov[cov.length - 1]; if (last && a <= last[1] + un(.3)) last[1] = Math.max(last[1], b); else cov.push([a, b]); }
        const runLen = run.solids[run.solids.length - 1][1] - run.solids[0][0];
        for (const [a, b] of cov) {
          const w = ft(b - a);
          if (w < 1.5 || w > 24 || (b - a) > runLen * .75) continue;
          const op = run.openings.find(o => Math.min(o.s1, b) - Math.max(o.s0, a) > (o.s1 - o.s0) * .5);
          if (op) { op.kind = ft(op.s1 - op.s0) >= 6 ? 'storefront' : 'window'; continue; }
          // window drawn inside a continuous wall: cut it out of the solid
          for (let i = 0; i < run.solids.length; i++) {
            const [s0, s1] = run.solids[i];
            if (a > s0 + un(.5) && b < s1 - un(.5)) { run.solids.splice(i, 1, [s0, a], [b, s1]); run.openings.push({ s0: a, s1: b, kind: w >= 8 ? 'storefront' : 'window', leaves: [] }); break; }
          }
        }
      }
      runs.push(run);
    }
    // door swings
    for (const a of arcs || []) {
      const r = ft(a.r);
      if (r < 1.6 || r > 4.6 || a.sweep < 1.2 || a.sweep > 1.85) continue;
      let best = null, bd = Infinity;
      for (const run of runs) for (const op of run.openings) {
        if (op.kind === 'open' && ft(op.s1 - op.s0) > 9) continue;
        const J0 = run.P(op.s0), J1 = run.P(op.s1), g = ft(op.s1 - op.s0);
        for (const [J, end] of [[J0, 0], [J1, 1]]) {
          const d = ft(dist(J, a.c));
          if (d > ft(run.t) + .8) continue;
          const single = Math.abs(r - g) < g * .35, double = Math.abs(2 * r - g) < g * .3;
          if (!single && !double) continue;
          if (d < bd) { bd = d; best = { run, op, end, double }; }
        }
      }
      if (!best) continue;
      const { run, op, end } = best;
      op.kind = 'door';
      const s = end === 0 ? op.s0 : op.s1;
      const along = end === 0 ? [run.dx, run.dy] : [-run.dx, -run.dy];
      const far = dist(a.p0, a.c) > 0 && Math.abs((a.p0[0] - a.c[0]) * run.dx + (a.p0[1] - a.c[1]) * run.dy) < Math.abs((a.p1[0] - a.c[0]) * run.dx + (a.p1[1] - a.c[1]) * run.dy) ? a.p0 : a.p1;
      const n = [-run.dy, run.dx];
      const side = ((far[0] - a.c[0]) * n[0] + (far[1] - a.c[1]) * n[1]) >= 0 ? n : [-n[0], -n[1]];
      if (!op.leaves.some(l => Math.abs(l.s - s) < 1e-6)) op.leaves.push({ s, hinge: run.P(s), along, side, w: Math.min(a.r, op.s1 - op.s0) });
    }
    return runs;
  }

  /* keep the main building: the biggest connected set of walls, plus anything inside its outline */
  function mainBuilding(runs, k) {
    const segOf = r => [r.P(r.solids[0][0]), r.P(r.solids[r.solids.length - 1][1])];
    const segDist = (a, b) => {
      const pd = (p, s) => { const dx = s[1][0] - s[0][0], dy = s[1][1] - s[0][1], L2 = dx * dx + dy * dy; const u = L2 ? Math.max(0, Math.min(1, ((p[0] - s[0][0]) * dx + (p[1] - s[0][1]) * dy) / L2)) : 0; return Math.hypot(p[0] - s[0][0] - u * dx, p[1] - s[0][1] - u * dy); };
      return Math.min(pd(a[0], b), pd(a[1], b), pd(b[0], a), pd(b[1], a));
    };
    const S = runs.map(segOf);
    const len = runs.map(r => r.solids.reduce((s, [a, b]) => s + b - a, 0));
    const comp = runs.map(() => -1);
    let nc = 0;
    for (let i = 0; i < runs.length; i++) {
      if (comp[i] >= 0) continue;
      const q = [i]; comp[i] = nc;
      while (q.length) {
        const a = q.pop();
        for (let b = 0; b < runs.length; b++) if (comp[b] < 0 && segDist(S[a], S[b]) <= (runs[a].t + runs[b].t) / 2 + 1.5 / k) { comp[b] = nc; q.push(b); }
      }
      nc++;
    }
    const tot = Array(nc).fill(0); comp.forEach((c, i) => { tot[c] += len[i]; });
    const main = tot.indexOf(Math.max(...tot));
    const bb = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const grow = p => { bb.x0 = Math.min(bb.x0, p[0]); bb.y0 = Math.min(bb.y0, p[1]); bb.x1 = Math.max(bb.x1, p[0]); bb.y1 = Math.max(bb.y1, p[1]); };
    runs.forEach((r, i) => { if (comp[i] === main) S[i].forEach(grow); });
    const inBox = p => p[0] >= bb.x0 && p[0] <= bb.x1 && p[1] >= bb.y0 && p[1] <= bb.y1;
    const keep = runs.filter((r, i) => comp[i] === main || (tot[comp[i]] > 3 / k && inBox(S[i][0]) && inBox(S[i][1])));
    return { runs: keep, bbox: bb };
  }

  /* ---------- room names on the plan, so each room can get its own floor and wall finish ---------- */
  const ROOMS = [
    [/\b(KITCHEN|PREP(ARATION)?|FOOD\s*(PREP|SERVICE)|DELI|PIZZA|GRILL|COOK(ING|LINE)?|DISH(WASH(ING)?)?|BAKERY|SCULLERY|HOT\s*FOOD|QSR)\b/, 'kitchen'],
    [/\b(RESTROOMS?|TOILETS?|MEN'?S|WOMEN'?S|UNISEX|LAV(ATORY)?|R\.?R\.?|BATH(ROOM)?|SHOWER)\b/, 'restroom'],
    [/\b(COOLER|FREEZER|WALK[\s-]*IN|BEER\s*CAVE|REFRIG(ERATED)?)\b/, 'cold'],
    [/\b(SALES(\s*(AREA|FLOOR))?|RETAIL|STORE|SHOP|MERCHANDISE|DINING|SEATING|LOBBY|VESTIBULE|CHECK[\s-]*OUT|CASHIER|C-STORE|CONVENIENCE)\b/, 'sales'],
    [/\b(OFFICE|MANAGER|BREAK(\s*ROOM)?|EMPLOYEE|CONFERENCE|CASH\s*ROOM|SAFE\s*ROOM)\b/, 'office'],
    [/\b(STORAGE|STOCK(\s*ROOM)?|BACK\s*ROOM|RECEIVING|DRY\s*STORAGE|WAREHOUSE)\b/, 'storage'],
    [/\b(JAN(ITOR)?|MOP|MECH(ANICAL)?|ELEC(TRICAL)?|UTILITY|RISER|FIRE\s*RISER|SPRINKLER|SERVER|DATA|IT\s*ROOM|LAUNDRY|WATER\s*HEATER)\b/, 'utility'],
    [/\b(CORRIDOR|HALL(WAY)?|PASSAGE)\b/, 'hall'],
  ];
  const NOT_ROOM = /\b(SEE|NOTE|TYP|PLAN|SCHEDULE|DETAIL|SHEET|SCALE|ELEV|SECTION|PROVIDE|INSTALL|MOUNT|BY\s*OWNER|EQUIP|SIGN|LIGHT|PANEL|DOOR|WALL|ABOVE|BELOW|BEYOND|EXIST|FURN|CONTRACTOR)\b/;
  function rooms(texts, bbox) {
    const out = [];
    for (const t of texts) {
      const s = String(t.str || '').toUpperCase().trim();
      if (s.length < 2 || s.length > 32 || NOT_ROOM.test(s) || (s.match(/\d/g) || []).length > 4) continue;
      const cx = t.x, cy = t.y; // text positions are already their centers
      if (cx < bbox.x0 || cx > bbox.x1 || cy < bbox.y0 || cy > bbox.y1) continue;
      for (const [re, kind] of ROOMS) if (re.test(s)) { out.push({ x: cx, y: cy, name: s, kind }); break; }
    }
    return out;
  }

  /* ---------- does this read look like a real building? 100 = passes everything ---------- */
  function check(m) {
    const k = m.k, issues = [], passed = [];
    let s = 100;
    const len = o => Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]) * k;
    const bw = (m.bbox.x1 - m.bbox.x0) * k, bh = (m.bbox.y1 - m.bbox.y0) * k, area = Math.max(1, bw * bh);
    if (!m.walls.length) return { score: 0, issues: ['no walls found'], passed, scaleOff: false };
    // size
    if (Math.min(bw, bh) < 12 || Math.max(bw, bh) > 900 || area < 250) { s -= 45; issues.push(`a ${Math.round(bw)} x ${Math.round(bh)} ft building is not believable`); }
    else passed.push(`size ${Math.round(bw)} x ${Math.round(bh)} ft`);
    // how much wall for the floor area (shelving and casework read as walls push this up)
    const wl = m.walls.reduce((t, w) => t + len(w), 0), dens = wl / area;
    if (dens > .3) { s -= Math.min(40, (dens - .3) * 150); issues.push('more walls than a building this size would have'); }
    else if (dens < .012) { s -= 25; issues.push('very few walls for the floor area'); }
    else passed.push('wall amount');
    // the outside wall should run most of the way round the outline (measured along the outline, so scraps
    // piled on one side don't count twice), and outside walls should sit on that outline, not all over the sheet
    const bb = m.bbox, extM = m.walls.concat(m.openings).filter(o => o.ext);
    const sides = [[0, bb.y0, bb.x0, bb.x1], [0, bb.y1, bb.x0, bb.x1], [1, bb.x0, bb.y0, bb.y1], [1, bb.x1, bb.y0, bb.y1]];
    let onLine = 0, covered = 0;
    for (const [vert, c, lo, hi] of sides) {
      const iv = [];
      for (const o of extM) {
        const tol = o.t / 2 + 2.5 / k, p = vert ? [o.a[0], o.b[0]] : [o.a[1], o.b[1]];
        if (Math.abs(p[0] - c) > tol || Math.abs(p[1] - c) > tol) continue;
        const q = vert ? [o.a[1], o.b[1]] : [o.a[0], o.b[0]];
        iv.push([Math.max(lo, Math.min(q[0], q[1])), Math.min(hi, Math.max(q[0], q[1]))]);
      }
      iv.sort((a, b) => a[0] - b[0]);
      let end = -Infinity;
      for (const [a, b] of iv) { if (b <= end) continue; covered += b - Math.max(a, end); end = b; }
    }
    for (const o of extM) if (sides.some(([vert, c]) => { const tol = o.t / 2 + 2.5 / k, p = vert ? [o.a[0], o.b[0]] : [o.a[1], o.b[1]]; return Math.abs(p[0] - c) <= tol && Math.abs(p[1] - c) <= tol; })) onLine += len(o);
    const cover = covered * k / (2 * (bw + bh)), extLen = extM.reduce((t, o) => t + len(o), 0), off = extLen ? 1 - onLine / extLen : 1;
    if (cover < .7) { s -= Math.min(40, (.7 - cover) * 100); issues.push(`the outside wall only goes ${Math.round(cover * 100)}% of the way round`); }
    else passed.push('outside wall closed');
    if (off > .35) { s -= Math.min(30, (off - .35) * 60); issues.push('heavy walls scattered inside the outline (maybe not a floor plan)'); }
    // a floor plan has ways in and rooms inside
    if (!m.openings.some(o => o.kind === 'door' || o.kind === 'storefront' || o.kind === 'open')) { s -= 25; issues.push('no doors found'); }
    else passed.push('doors found');
    if (area > 600 && m.walls.filter(w => !w.ext).length < 2) { s -= 15; issues.push('no inside walls found'); }
    // square to each other: most wall length on two perpendicular directions
    const bins = new Array(90).fill(0);
    for (const w of m.walls) { const a = ((Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180 / Math.PI) % 90 + 90) % 90; bins[Math.round(a) % 90] += len(w); }
    const peak = bins.indexOf(Math.max(...bins)), near = [-2, -1, 0, 1, 2].reduce((t, d) => t + bins[(peak + d + 90) % 90], 0), aligned = near / (wl || 1);
    if (aligned < .8) { s -= Math.min(30, (.8 - aligned) * 60); issues.push('a lot of walls at odd angles'); }
    else passed.push('walls square');
    // scraps
    const frag = m.walls.filter(w => len(w) < 1.5).length / m.walls.length;
    if (frag > .35) { s -= Math.min(20, (frag - .35) * 40); issues.push('a lot of wall scraps'); }
    // scale: outside walls about as thick as walls, door leaves about as wide as doors
    let scaleOff = false;
    const extT = m.walls.filter(w => w.ext).map(w => w.t * k).sort((a, b) => a - b), tMed = extT[Math.floor(extT.length / 2)] || 0;
    if (tMed && (tMed < .28 || tMed > 2.2)) { s -= 20; scaleOff = true; issues.push(`outside walls come out ${tMed < 1 ? Math.round(tMed * 12) + ' in' : tMed.toFixed(1) + ' ft'} thick`); }
    else if (tMed) passed.push('wall thickness');
    const leaves = m.openings.flatMap(o => o.leaves || []).map(l => l.w * k).sort((a, b) => a - b);
    if (leaves.length >= 2) {
      const lm = leaves[Math.floor(leaves.length / 2)];
      if (lm < 2 || lm > 4.6) { s -= 20; scaleOff = true; issues.push(`doors come out ${lm.toFixed(1)} ft wide`); }
      else passed.push('door widths');
    }
    if (m.walls.length < 4) { s -= 40; issues.push('only a few walls found'); }
    return { score: Math.round(Math.max(0, Math.min(100, s))), issues, passed, scaleOff };
  }

  function toModel(runs, bbox, k) {
    const walls = [], openings = [];
    const near = (p, v) => Math.min(Math.abs(p[0] - bbox.x0), Math.abs(p[0] - bbox.x1), Math.abs(p[1] - bbox.y0), Math.abs(p[1] - bbox.y1)) < v;
    for (const r of runs) {
      const a0 = r.P(r.solids[0][0]), a1 = r.P(r.solids[r.solids.length - 1][1]);
      const ext = r.t * k >= .7 || (near(a0, r.t + 2 / k) && near(a1, r.t + 2 / k) && Math.abs(((a0[0] + a1[0]) / 2 - (bbox.x0 + bbox.x1) / 2)) + Math.abs(((a0[1] + a1[1]) / 2 - (bbox.y0 + bbox.y1) / 2)) > Math.min(bbox.x1 - bbox.x0, bbox.y1 - bbox.y0) * .35);
      for (const [s0, s1] of r.solids) walls.push({ a: r.P(s0), b: r.P(s1), t: r.t, ext });
      for (const o of r.openings) {
        // a long gap in an outside wall is glass (storefront or curtain wall); inside, a wide gap is just open
        if (o.wide && !ext) continue;
        const kind = ext && o.kind === 'open' && (o.s1 - o.s0) * k > 9 ? 'storefront' : o.kind;
        openings.push({ a: r.P(o.s0), b: r.P(o.s1), t: r.t, kind, ext, leaves: o.leaves });
      }
    }
    return { walls, openings };
  }

  /* ---------- equipment from closed shapes ---------- */
  function obb(pts) {
    let best = 0, ang = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length], l = dist(p, q); if (l > best) { best = l; ang = Math.atan2(q[1] - p[1], q[0] - p[0]); } }
    const c = Math.cos(-ang), s = Math.sin(-ang);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) { const x = p[0] * c - p[1] * s, y = p[0] * s + p[1] * c; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, ci = Math.cos(ang), si = Math.sin(ang);
    let w = x1 - x0, d = y1 - y0, rot = ang;
    if (d > w) { [w, d] = [d, w]; rot += Math.PI / 2; }
    let area = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; }
    return { cx: mx * ci - my * si, cy: mx * si + my * ci, w, d, rot, area: Math.abs(area) / 2 };
  }
  const inOBB = (o, x, y, pad = 0) => { const c = Math.cos(-o.rot), s = Math.sin(-o.rot), dx = x - o.cx, dy = y - o.cy; const u = dx * c - dy * s, v = dx * s + dy * c; return Math.abs(u) <= o.w / 2 + pad && Math.abs(v) <= o.d / 2 + pad; };
  function equipment(shapes, texts, model, k, bbox) {
    const ft = x => x * k;
    const pad = 3 / k;
    const inside = (x, y) => x > bbox.x0 - pad && x < bbox.x1 + pad && y > bbox.y0 - pad && y < bbox.y1 + pad;
    const nearWall = (o) => {
      for (const w of model.walls) {
        const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L2 = dx * dx + dy * dy; if (!L2) continue;
        const u = Math.max(0, Math.min(1, ((o.cx - w.a[0]) * dx + (o.cy - w.a[1]) * dy) / L2));
        const d = Math.hypot(o.cx - w.a[0] - u * dx, o.cy - w.a[1] - u * dy);
        if (d < w.t / 2 + o.d / 2 + .25 / k && o.d <= w.t * 1.35) return 'in';
        if (d < w.t / 2 + o.d / 2 + 1.5 / k) return 'by';
      }
      return '';
    };
    const cand = [];
    for (const s of shapes) {
      const o = obb(s.pts);
      const W = ft(o.w), D = ft(o.d);
      if (D < .7 || W > 40 || (W > 14 && D > 4.5) || !inside(o.cx, o.cy)) continue;
      if (o.area * k * k < .4) continue;
      cand.push(Object.assign(o, { curved: s.curved, filled: s.filled, W, D }));
    }
    cand.sort((a, b) => b.area - a.area);
    const kept = [];
    for (const o of cand) {
      if (kept.length > 450) break;
      if (kept.some(p => inOBB(p, o.cx, o.cy) && o.area < p.area * .85)) continue;
      if (kept.some(p => Math.abs(p.cx - o.cx) < .2 / k && Math.abs(p.cy - o.cy) < .2 / k)) continue;
      const wl = nearWall(o);
      if (wl === 'in') continue;
      const tIn = texts.filter(t => inOBB(o, t.x, t.y, .2 / k));
      let label = tIn.map(t => t.str).join(' '), kind = kindOf(label);
      if (tIn.length && !kind) continue; // a tag or room label, not equipment
      if (!tIn.length) {
        let bd = 2.5 / k, near = null;
        for (const t of texts) { if (!kindOf(t.str)) continue; const d = Math.hypot(t.x - o.cx, t.y - o.cy) - Math.max(o.w, o.d) / 2; if (d < bd) { bd = d; near = t; } }
        if (near) { label = near.str; kind = kindOf(near.str); }
      }
      if (!kind) {
        if (o.filled && o.W <= 2.6 && o.W / Math.max(o.D, .01) < 1.4) kind = 'column';
        else if (o.curved) {
          if (o.W >= 1.6 && o.W <= 2.9 && o.D >= 1.1 && o.D <= 2 && o.W / o.D > 1.15) kind = 'toilet';
          else if (o.W / o.D < 1.2 && o.W >= 2.5 && o.W <= 6) kind = 'roundtable';
          else continue;
        }
        else if (o.D <= 3.3 && o.W >= 4) kind = wl === 'by' ? 'counter' : 'shelf';
        else if (o.W <= 3.6) kind = 'equip';
        else if (o.W <= 14) kind = o.D >= 5 ? 'walkin' : 'block';
        else continue;
      }
      kept.push(o);
      o.kind = kind; o.label = label; o.byWall = wl === 'by';
    }
    return kept.map(o => ({ kind: o.kind, cx: o.cx, cy: o.cy, w: o.w, d: o.d, rot: o.rot, label: o.label, byWall: o.byWall }));
  }

  /* ================= images and scans ================= */
  async function readRaster(rec, page, kSheet, progress) {
    const { W, H } = await BW.planSheetSize(rec, page);
    const cv = await BW.planImage(rec, page, 2600);
    const cw = cv.width, ch = cv.height, N = cw * ch, u = W / cw;
    const px = cv.getContext('2d').getImageData(0, 0, cw, ch).data;
    const hist = new Uint32Array(256), lum = new Uint8Array(N);
    for (let i = 0; i < N; i++) { const l = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000 | 0; lum[i] = l; hist[l]++; }
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sB = 0, wB = 0, best = 0, thr = 128;
    for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = N - wB; if (!wF) break; sB += t * hist[t]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF); if (v > best) { best = v; thr = t; } }
    thr = Math.max(70, Math.min(200, thr));
    const dark = new Uint8Array(N); for (let i = 0; i < N; i++) dark[i] = lum[i] < thr ? 1 : 0;
    progress('Finding the walls…'); await tick();
    const minRun = Math.max(14, Math.round(Math.max(cw, ch) * .012));
    // straight horizontal and vertical strokes: thin ones are drawn lines, thick ones are solid (filled) walls
    const bands = (mask, vert) => {
      const A = vert ? cw : ch, B = vert ? ch : cw, at = vert ? (i, j) => mask[j * cw + i] : (i, j) => mask[i * cw + j];
      const open = [], done = [];
      for (let i = 0; i < A; i++) {
        const runs = [];
        for (let j = 0; j < B;) { if (!at(i, j)) { j++; continue; } let e = j; while (e < B && at(i, e)) e++; if (e - j >= minRun) runs.push([j, e - 1]); j = e; }
        const used = new Set();
        for (const r of runs) {
          let hit = null;
          for (const b of open) if (b.last === i - 1 && !used.has(b) && Math.min(b.e, r[1]) - Math.max(b.s, r[0]) >= Math.min(b.e - b.s, r[1] - r[0]) * .6) { hit = b; break; }
          if (hit) { hit.last = i; hit.i1 = i; hit.ss += r[0]; hit.se += r[1]; hit.n++; hit.s = r[0]; hit.e = r[1]; used.add(hit); }
          else { const b = { i0: i, i1: i, last: i, s: r[0], e: r[1], ss: r[0], se: r[1], n: 1 }; open.push(b); used.add(b); }
        }
        for (let q = open.length - 1; q >= 0; q--) if (open[q].last < i) done.push(open.splice(q, 1)[0]);
      }
      done.push(...open);
      return done.map(b => ({ c: (b.i0 + b.i1) / 2, t: b.i1 - b.i0 + 1, s0: b.ss / b.n, s1: b.se / b.n })).filter(b => b.t <= 70 && b.s1 - b.s0 >= Math.max(minRun, b.t * 2.5));
    };
    const hb = bands(dark, false), vb = bands(dark, true);
    const tThin = Math.max(3, Math.round(Math.max(cw, ch) / 900));
    const thickB = [...hb.filter(b => b.t > tThin).map(b => [b, 0]), ...vb.filter(b => b.t > tThin).map(b => [b, 1])];
    const thinSegs = [
      ...hb.filter(b => b.t <= tThin).map(b => [b.s0 * u, (b.c + .5) * u, (b.s1 + 1) * u, (b.c + .5) * u]),
      ...vb.filter(b => b.t <= tThin).map(b => [(b.c + .5) * u, b.s0 * u, (b.c + .5) * u, (b.s1 + 1) * u]),
    ];
    const thickLen = thickB.reduce((s, [b]) => s + b.s1 - b.s0, 0) * u, thinLen = thinSegs.reduce((s, q) => s + Math.hypot(q[2] - q[0], q[3] - q[1]), 0);
    if (!thickB.length && !thinSegs.length) return null;
    // solid walls if there are enough of them, else pairs of drawn lines (like a CAD print)
    const solid = thickB.length >= 4 && thickLen > thinLen * .25;
    let k = kSheet, scaleFrom = kSheet ? 'sheet' : 'walls';
    let pieces;
    if (solid) {
      if (!k) { const ts = thickB.map(([b]) => b.t).sort((a, b) => a - b); k = .45 / (ts[Math.floor(ts.length * .3)] * u); }
      pieces = thickB.map(([b, v]) => v
        ? { ang: Math.PI / 2, dx: 0, dy: 1, o: -(b.c + .5) * u, s0: b.s0 * u, s1: (b.s1 + 1) * u, t: b.t * u }
        : { ang: 0, dx: 1, dy: 0, o: (b.c + .5) * u, s0: b.s0 * u, s1: (b.s1 + 1) * u, t: b.t * u });
    } else {
      if (!k) { const peak = spacingPeak(clusters(lineList(thinSegs, 0)), 3 * u, minRun * u); k = peak ? .5 / peak : .45 / (8 * u); }
      pieces = pairPieces(clusters(lineList(thinSegs, .9 / k)), k);
    }
    // windows in scans: thin lines running along the wall inside an opening
    const inner = run => {
      const out = [];
      for (let i = 0; i < run.solids.length - 1; i++) {
        const a = run.solids[i][1], b = run.solids[i + 1][0];
        const n = Math.max(2, Math.round(run.t / u)), L = Math.round((b - a) / u);
        if (L < 4) continue;
        let rows = 0;
        for (let q = 1; q < n - 1; q++) {
          let c = 0;
          for (let s = 0; s < L; s++) {
            const sx = a + (s + .5) * u, off = run.o - run.t / 2 + (q + .5) * u;
            const x = Math.round((run.dx * sx - run.dy * off) / u), y = Math.round((run.dy * sx + run.dx * off) / u);
            if (x >= 0 && y >= 0 && x < cw && y < ch && dark[y * cw + x]) c++;
          }
          if (c > L * .6) rows++;
        }
        if (rows >= 1) out.push([a, b]);
      }
      return out;
    };
    progress('Placing doors and windows…'); await tick();
    let runs = runsFrom(pieces, k, inner, []);
    if (!runs.length) return null;
    let mb = mainBuilding(runs, k);
    if (!kSheet) {
      // doors are about 3 ft wide on nearly every plan: use the door-sized gaps to correct the guessed scale
      const gaps = mb.runs.flatMap(r => r.openings.filter(o => o.kind === 'door').map(o => o.s1 - o.s0)).sort((a, b) => a - b);
      if (gaps.length >= 2) {
        const kd = 3 / gaps[Math.floor(gaps.length / 2)], f = kd / k;
        if (f > .55 && f < 1.8 && Math.abs(f - 1) > .08) {
          const r2 = runsFrom(solid ? pieces : pairPieces(clusters(lineList(thinSegs, .9 / kd)), kd), kd, inner, []);
          if (r2.length) { k = kd; runs = r2; mb = mainBuilding(runs, k); scaleFrom = 'doors'; }
        }
      }
      const span = Math.max(mb.bbox.x1 - mb.bbox.x0, mb.bbox.y1 - mb.bbox.y0) * k;
      if (span > 320) k *= 320 / span; else if (span < 20) k *= 20 / span;
    }
    const model = toModel(mb.runs, mb.bbox, k);
    // equipment: rectangles drawn in thin lines inside the building
    progress('Looking for equipment…'); await tick();
    const items = [];
    // mask out the walls found, so fixtures drawn next to a wall still come out as their own shapes
    const near = new Uint8Array(N), pad = 2;
    for (const w of model.walls) {
      const h = w.t / 2;
      const x0 = Math.max(0, Math.floor((Math.min(w.a[0], w.b[0]) - (w.a[1] === w.b[1] ? 0 : h)) / u) - pad), x1 = Math.min(cw - 1, Math.ceil((Math.max(w.a[0], w.b[0]) + (w.a[1] === w.b[1] ? 0 : h)) / u) + pad);
      const y0 = Math.max(0, Math.floor((Math.min(w.a[1], w.b[1]) - (w.a[1] === w.b[1] ? h : 0)) / u) - pad), y1 = Math.min(ch - 1, Math.ceil((Math.max(w.a[1], w.b[1]) + (w.a[1] === w.b[1] ? h : 0)) / u) + pad);
      for (let y = y0; y <= y1; y++) near.fill(1, y * cw + x0, y * cw + x1 + 1);
    }
    for (const o of model.openings) {
      const h = o.t / 2, hz = o.a[1] === o.b[1];
      const x0 = Math.max(0, Math.floor((Math.min(o.a[0], o.b[0]) - (hz ? 0 : h)) / u) - pad), x1 = Math.min(cw - 1, Math.ceil((Math.max(o.a[0], o.b[0]) + (hz ? 0 : h)) / u) + pad);
      const y0 = Math.max(0, Math.floor((Math.min(o.a[1], o.b[1]) - (hz ? h : 0)) / u) - pad), y1 = Math.min(ch - 1, Math.ceil((Math.max(o.a[1], o.b[1]) + (hz ? h : 0)) / u) + pad);
      for (let y = y0; y <= y1; y++) near.fill(1, y * cw + x0, y * cw + x1 + 1);
    }
    const lab = new Int32Array(N);
    const bx0 = Math.max(0, Math.floor(mb.bbox.x0 / u)), by0 = Math.max(0, Math.floor(mb.bbox.y0 / u)), bx1 = Math.min(cw - 1, Math.ceil(mb.bbox.x1 / u)), by1 = Math.min(ch - 1, Math.ceil(mb.bbox.y1 / u));
    const stackA = new Int32Array(N);
    let nl = 0;
    for (let y = by0; y <= by1 && items.length < 300; y++) for (let x = bx0; x <= bx1; x++) {
      const i0 = y * cw + x;
      if (!dark[i0] || near[i0] || lab[i0]) continue;
      nl++;
      let sp = 0, n = 0, x0 = x, x1 = x, y0 = y, y1 = y;
      stackA[sp++] = i0; lab[i0] = nl;
      while (sp) {
        const i = stackA[--sp], px2 = i % cw, py = (i - px2) / cw; n++;
        if (px2 < x0) x0 = px2; if (px2 > x1) x1 = px2; if (py < y0) y0 = py; if (py > y1) y1 = py;
        for (const j of [i - 1, i + 1, i - cw, i + cw]) if (j >= 0 && j < N && !lab[j] && dark[j] && !near[j]) { lab[j] = nl; stackA[sp++] = j; }
      }
      const wf = (x1 - x0 + 1) * u * k, df = (y1 - y0 + 1) * u * k;
      const Wf = Math.max(wf, df), Df = Math.min(wf, df);
      if (Df < 1.2 || Wf > 30 || (Wf > 14 && Df > 4.5)) continue;
      const fill = n / ((x1 - x0 + 1) * (y1 - y0 + 1));
      if (fill < .008 || fill > .55) continue;
      const edge = (ax, ay, bx2, by2) => { let c = 0, t = 0; for (let yy = ay; yy <= by2; yy++) for (let xx = ax; xx <= bx2; xx++) { t++; if (lab[yy * cw + xx] === nl) c++; } return c / t; };
      const e = [edge(x0, y0, x1, Math.min(y1, y0 + 1)), edge(x0, Math.max(y0, y1 - 1), x1, y1), edge(x0, y0, Math.min(x1, x0 + 1), y1), edge(Math.max(x0, x1 - 1), y0, x1, y1)];
      if (e.filter(v => v > .45).length < 4) continue;
      const cx = (x0 + x1 + 1) / 2 * u, cy = (y0 + y1 + 1) / 2 * u;
      if (model.openings.some(o => Math.hypot((o.a[0] + o.b[0]) / 2 - cx, (o.a[1] + o.b[1]) / 2 - cy) * k < 4)) continue;
      // no text to read on a scan, so guess from size and position
      const byWall = model.walls.some(w => { const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L2 = dx * dx + dy * dy; if (!L2) return false; const t = Math.max(0, Math.min(1, ((cx - w.a[0]) * dx + (cy - w.a[1]) * dy) / L2)); return Math.hypot(cx - w.a[0] - t * dx, cy - w.a[1] - t * dy) * k < w.t * k / 2 + Df / 2 + 1.5; });
      const kind = Df <= 3.6 && Wf >= 4 ? (byWall ? 'counter' : 'shelf') : Wf <= 3.6 ? 'equip' : Df >= 5 ? 'walkin' : 'block';
      items.push({ kind, cx, cy, w: Wf / k, d: Df / k, rot: wf >= df ? 0 : Math.PI / 2, label: '', byWall });
    }
    return Object.assign(model, { k, scaleFrom, bbox: mb.bbox, items, source: 'raster' });
  }

  /* ================= main entry ================= */
  BW.autoPlan = async (rec, page, opts = {}) => {
    const progress = opts.progress || (() => {});
    const sheet = ((rec.sheets || {})[page]) || {};
    const key = `${rec.fileId}:${page}:${sheet.ftPerUnit || ''}:v9`;
    if (cache.has(key)) return cache.get(key);
    const job = (async () => {
      let vec = null, texts = [];
      if (rec.kind === 'pdf') {
        progress('Reading the drawing…'); await tick();
        const doc = await BW.planDoc(rec);
        const pg = await doc.getPage(page);
        const d = await readVector(pg);
        texts = d.texts;
        progress('Finding the walls…'); await tick();
        const notes = scaleNotes(texts), pick = pickScale(notes, texts);
        const strokes = d.segs.filter(s => s[4] !== -1); // filled shapes are mostly lettering and hatch
        const allLines = lineList(strokes.length > d.segs.length * .2 ? strokes : d.segs, Math.max(d.W, d.H) * .004);
        const groups = clusters(allLines);
        // scale: sheet setting, the scale note, door swings, then typical wall thickness
        let k = sheet.ftPerUnit || 0, scaleFrom = k ? 'sheet' : '', scaleLabel = sheet.scaleLabel || '';
        // quarter-circle swings big enough to be doors at any usual plan scale (tiny arcs are symbols and lettering)
        const doorArcs = d.arcs.filter(a => a.sweep > 1.3 && a.sweep < 1.8 && a.r > Math.max(d.W, d.H) * .0035);
        const radii = doorArcs.map(a => a.r).sort((a, b) => a - b);
        const medR = radii.length >= 2 ? radii[Math.floor(radii.length / 2)] : 0;
        // a written scale note wins; door swings only overrule it when none of them come out door-sized
        if (!k && pick) {
          const fits = doorArcs.filter(a => a.r * pick.k > 1.8 && a.r * pick.k < 4.8).length;
          if (pick.titled || !doorArcs.length || fits || doorArcs.length < 4) { k = pick.k; scaleFrom = 'note'; scaleLabel = pick.label; }
        }
        if (!k && medR) { k = 3 / medR; scaleFrom = 'doors'; }
        if (!k) { const peak = spacingPeak(groups, 1.5, 40); if (peak) { k = .5 / peak; scaleFrom = 'walls'; } }
        if (!k) { k = 1 / 18; scaleFrom = 'guess'; scaleLabel = '1/4" = 1\'-0"'; }
        // CAD sheets draw walls with their own pen. Sort the lines by pen weight, see which weights pair up into
        // wall bands, and build walls from those only, so shelving, casework, tags and dimension lines stay out.
        // a band with lettering inside it is a table row or a title box, not a wall
        const noText = pcs => pcs.filter(p => !texts.some(t => { const o = -p.dy * t.x + p.dx * t.y, s = p.dx * t.x + p.dy * t.y; return Math.abs(o - p.o) < p.t * .42 && s > p.s0 && s < p.s1; }));
        const byPen = new Map();
        for (const s of d.segs) { const w = s[4] == null ? 0 : s[4]; if (!byPen.has(w)) byPen.set(w, []); byPen.get(w).push(s); }
        // every pen weight paired into wall bands at a given scale
        const penSets = async kk => {
          const pens = [];
          for (const [w, list] of byPen) {
            const tot = list.reduce((t, s) => t + Math.hypot(s[2] - s[0], s[3] - s[1]), 0) * kk;
            if (tot < 20 || w === -1) continue;
            const pcs = noText(pairPieces(clusters(lineList(list, .9 / kk)), kk));
            const paired = pcs.reduce((t, p) => t + p.s1 - p.s0, 0) * kk * 2;
            pens.push({ w, tot: Math.round(tot), paired: Math.round(paired), ratio: +(paired / tot).toFixed(2), pcs });
            await tick();
          }
          return pens;
        };
        // the ways to pick which pens are walls, best guess first
        const choices = (pens, kk) => {
          const out = [];
          const good = pens.filter(p => p.paired >= 30 && p.ratio >= .2);
          if (byPen.size > 1 && good.length) {
            const best = good.reduce((a, b) => (b.paired * b.ratio > a.paired * a.ratio ? b : a));
            out.push(good.filter(p => p === best || (p.w > best.w ? p.ratio >= best.ratio * .5 : p.ratio >= best.ratio * .8 && p.w >= best.w * .6)));
            out.push([best]);
            out.push(good.filter(p => p.w >= best.w));
            out.push(good);
          }
          const seen = new Set(), list = [];
          for (const use of out) { const key = use.map(p => p.w).sort().join(','); if (!seen.has(key)) { seen.add(key); list.push({ pieces: use.flatMap(p => p.pcs), wallPens: use.map(p => p.w) }); } }
          list.push({ pieces: null, wallPens: null }); // every stroke, whatever its pen
          return list;
        };
        await tick();
        const inner = run => {
          const out = [];
          const lo = run.o - run.t / 2 + run.t * .15, hi = run.o + run.t / 2 - run.t * .15;
          for (const g of groups) {
            if (Math.abs(Math.sin(g.ang - run.ang)) > .02) continue;
            for (const it of g.items) { const o = Math.cos(g.ang - run.ang) > 0 ? it.o : -it.o; if (o > lo && o < hi && it.len * k >= 1) out.push([it.s0 * Math.sign(Math.cos(g.ang - run.ang) || 1), it.s1 * Math.sign(Math.cos(g.ang - run.ang) || 1)].sort((a, b) => a - b)); }
          }
          return out;
        };
        /* Read the walls several ways and keep the one that best passes the checks: right size for a building, a
           closed outside wall, square corners, walls about as thick as walls, doors about as wide as doors, and not so
           many walls that shelving got counted. A scale that fails the thickness and door checks gets a second try
           with the scale the door swings or the wall thickness give. */
        const tries = [];
        const attempt = async (kk, from, label, bonus) => {
          const pens = await penSets(kk);
          for (const c of choices(pens, kk)) {
            const pieces = c.pieces || noText(pairPieces(clusters(lineList(d.segs.filter(s => s[4] !== -1), .9 / kk)), kk));
            const runs = runsFrom(pieces, kk, inner, d.arcs);
            await tick();
            if (!runs.length) continue;
            const mb = mainBuilding(runs, kk);
            const model = Object.assign(toModel(mb.runs, mb.bbox, kk), { k: kk, scaleFrom: from, scaleLabel: label, bbox: mb.bbox, source: 'vector', wallPens: c.wallPens, pens: pens.map(({ w, tot, paired, ratio }) => ({ w, tot, paired, ratio })) });
            model.check = check(model);
            tries.push({ model, score: model.check.score + bonus });
            if (model.check.score >= 92) return; // good enough, stop trying
          }
        };
        await attempt(k, scaleFrom, scaleLabel, scaleFrom === 'note' || scaleFrom === 'sheet' ? 6 : 0);
        const top = () => tries.slice().sort((a, b) => b.score - a.score)[0];
        if (!sheet.ftPerUnit && (!top() || top().model.check.scaleOff)) {
          const alts = [];
          if (medR) alts.push([3 / medR, 'doors', '']);
          const peak = spacingPeak(groups, 1.5, 40); if (peak) alts.push([.5 / peak, 'walls', '']);
          for (const [k2, from] of alts) if (Math.abs(k2 / k - 1) > .15) { progress('Checking the scale another way…'); await attempt(k2, from, '', 0); }
        }
        if (tries.length) {
          const pick = top();
          progress('Looking for equipment…'); await tick();
          pick.model.items = equipment(d.shapes, texts, pick.model, pick.model.k, pick.model.bbox);
          pick.model.check.tried = tries.length;
          vec = pick.model;
        }
      }
      const wallFt = m => m ? m.walls.reduce((s, w) => s + dist(w.a, w.b), 0) * m.k : 0;
      let model = vec;
      // a scan, or a vector read that failed its checks: try reading the picture of the sheet too, keep the better one
      if (!vec || wallFt(vec) < 40 || vec.check.score < 55) {
        const ras = await readRaster(rec, page, sheet.ftPerUnit || (vec && vec.scaleFrom === 'note' ? vec.k : 0), progress).catch(() => null);
        if (ras && ras.walls.length) {
          ras.check = check(ras);
          const better = !vec || (wallFt(vec) < 40 ? wallFt(ras) > wallFt(vec) * 1.3 : ras.check.score > vec.check.score + 10);
          if (better) { model = ras; if (vec && vec.scaleFrom === 'note') { model.scaleFrom = 'note'; model.scaleLabel = vec.scaleLabel; } }
        }
      }
      if (!model || !model.walls.length) return { ok: false, notes: ['No walls were found on this page.'], check: { score: 0, issues: ['no walls found'] } };
      model.rooms = texts.length && model.bbox ? rooms(texts, model.bbox) : [];
      model.ok = true;
      model.height = sheet.height || ceilingHeight(texts) || 10;
      model.notes = [];
      return model;
    })();
    cache.set(key, job);
    job.catch(() => cache.delete(key));
    return job;
  };

  // shared with the elevation reader (facade.js)
  BW.autoPlan.readVector = readVector; BW.autoPlan.scaleNotes = scaleNotes; BW.autoPlan.check = check;

  /** For a PDF set, guess which page is the floor plan. */
  const pageCache = new Map();
  BW.autoPlan.bestPage = async rec => {
    if (rec.kind !== 'pdf' || !(rec.pages > 1)) return 1;
    if (pageCache.has(rec.fileId)) return pageCache.get(rec.fileId);
    const job = rankPages(rec).then(r => r[0] ? r[0].page : 1);
    pageCache.set(rec.fileId, job);
    job.catch(() => pageCache.delete(rec.fileId));
    return job;
  };
  /** Open the floor plan for 3D: the best-titled sheet, unless it fails its checks and another plan sheet reads better. */
  BW.autoPlan.pickPage = async (rec, progress = () => {}) => {
    if (rec.kind !== 'pdf' || !(rec.pages > 1)) return 1;
    progress('Finding the floor plan…');
    const ranked = (await rankPages(rec)).filter((r, i) => i === 0 || r.score > 0).slice(0, 3);
    if (!ranked.length) return 1;
    let best = null;
    for (let i = 0; i < ranked.length; i++) {
      progress(i ? `Checking sheet ${ranked[i].page} too…` : 'Reading the floor plan…');
      const m = await BW.autoPlan(rec, ranked[i].page).catch(() => null);
      const sc = m && m.check ? m.check.score - i * 4 : -1; // a small edge to the better-titled sheet
      if (!best || sc > best.sc) best = { page: ranked[i].page, sc };
      if (m && m.check && m.check.score >= 75) break;
    }
    return best.page;
  };
  const rankCache = new Map();
  function rankPages(rec) {
    if (!rankCache.has(rec.fileId)) { const p = rankAll(rec); rankCache.set(rec.fileId, p); p.catch(() => rankCache.delete(rec.fileId)); }
    return rankCache.get(rec.fileId);
  }
  async function rankAll(rec) {
    const doc = await BW.planDoc(rec);
    const all = [];
    for (let p = 1; p <= Math.min(rec.pages, 120); p++) {
      const tc = await (await doc.getPage(p)).getTextContent().catch(() => ({ items: [] }));
      const s = tc.items.map(i => i.str).join(' ').toUpperCase();
      let score = 0;
      if (/FLOOR\s*PLAN/.test(s)) score += 10;
      if (/DIMENSION(ED)?\s*PLAN|EQUIPMENT\s*PLAN|FIXTURE\s*PLAN/.test(s)) score += 6;
      if (/\bPLAN\b/.test(s)) score += 2;
      if (/\bA[-.\s]?1\d\d\b/.test(s)) score += 2;
      for (const w of ['ELEVATION', 'SECTION', 'DETAIL', 'SITE PLAN', 'ROOF PLAN', 'REFLECTED', 'ELECTRICAL', 'PLUMBING', 'MECHANICAL', 'SCHEDULE', 'COVER', 'GENERAL NOTES', 'FOUNDATION', 'FRAMING', 'GRADING', 'UTILITY', 'LIGHTING']) if (s.includes(w)) score -= 2;
      // the drawing titles (the large lettering under each view) and the sheet number say the most
      const items = tc.items.filter(i => i.str && i.str.trim());
      const hs = items.map(i => Math.hypot(i.transform[2], i.transform[3])).sort((a, b) => a - b);
      const med = hs[Math.floor(hs.length / 2)] || 1;
      const big = items.filter(i => Math.hypot(i.transform[2], i.transform[3]) >= Math.max(med * 1.6, 11)).map(i => i.str.trim().toUpperCase());
      let ts = 0;
      for (const t of big) {
        if (/ENLARGED|REFLECTED|CEILING|ROOF|SITE|FOUNDATION|FRAMING|EGRESS|OCCUPANCY|LIFE\s*SAFETY|POWER|LIGHTING|PLUMBING|MECHANICAL|ELECTRICAL|DEMO|FIRE|SLAB|UTILITY/.test(t)) { if (/PLAN/.test(t)) ts -= 12; continue; }
        if (/^(\d+\s*[-–]\s*)?((OVERALL|FIRST|1ST|GROUND|MAIN|PROPOSED|NEW)\s+)?FLOOR\s+PLAN$/.test(t)) ts += 24;
        else if (/(DIMENSION(ED)?|EQUIPMENT|FIXTURE|FURNITURE)\s+(FLOOR\s+)?PLAN/.test(t)) ts += 14;
        else if (/FLOOR\s+PLAN/.test(t)) ts += 10;
      }
      if (ts) score = ts * 2 + score / 4; // titles found: notes text barely counts
      if (big.some(t => /^A[-\s]?\d/.test(t))) score += 3;
      if (big.some(t => /^(S|M|E|P|FP|L|C|T)[-\s]?\d/.test(t)) && !big.some(t => /^A[-\s]?\d/.test(t))) score -= 8;
      all.push({ page: p, score });
    }
    return all.sort((a, b) => b.score - a.score);
  }
})(window.BW);
