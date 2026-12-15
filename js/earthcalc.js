/* Blackwater PM — earthwork math with no screen code: survey file parsing, a TIN (Delaunay) surface,
   grids, the design grade, cut and fill by the grid method, the balance elevation and contour lines.
   Units are US survey feet throughout: x = easting, y = northing, z = elevation. Volumes come back in cubic yards. */
(function (BW) {
  const CY = 27;

  /* ---------- survey point files (CSV, TXT, PNEZD and friends) ---------- */
  // order: which numeric columns hold what. P = point number (ignored), N = northing, E = easting, Z = elevation.
  const ORDERS = {
    PNEZD: { label: 'P, N, E, Z, D (most survey exports)', p: 1, n: 0, e: 1, z: 2 },
    PENZD: { label: 'P, E, N, Z, D', p: 1, e: 0, n: 1, z: 2 },
    NEZ: { label: 'N, E, Z (no point numbers)', p: 0, n: 0, e: 1, z: 2 },
    XYZ: { label: 'X, Y, Z / E, N, Z (no point numbers)', p: 0, e: 0, n: 1, z: 2 },
  };
  function parsePoints(text, order = 'PNEZD') {
    const o = ORDERS[order] || ORDERS.PNEZD;
    const pts = [];
    let skipped = 0;
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const cells = line.split(/[,\t;]|\s+/).map(s => s.trim()).filter(s => s !== '');
      // the first cells must be numbers; a description (D) may follow and may hold spaces
      const nums = [];
      for (const c of cells) { if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(c)) nums.push(+c); else break; }
      const need = o.p + 3;
      if (nums.length < need) { skipped++; continue; }
      const v = nums.slice(o.p);
      const x = v[o.e], y = v[o.n], z = v[o.z];
      if (![x, y, z].every(Number.isFinite)) { skipped++; continue; }
      pts.push([x, y, z]);
    }
    return { pts: dedupe(pts), skipped };
  }
  // drop repeated shots at the same spot (they break the triangulation); keep the first
  function dedupe(pts) {
    const seen = new Set(), out = [];
    for (const p of pts) { const k = `${p[0].toFixed(3)},${p[1].toFixed(3)}`; if (!seen.has(k)) { seen.add(k); out.push(p); } }
    return out;
  }

  /* ---------- Delaunay triangulation (Bowyer-Watson) ---------- */
  function delaunay(pts) {
    const n = pts.length;
    if (n < 3) return [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pts) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
    // work in coordinates centred on the data: state plane numbers are in the millions and lose precision when squared
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const P = pts.map(p => [p[0] - cx, p[1] - cy]);
    const d = Math.max(maxX - minX, maxY - minY) || 1;
    P.push([-20 * d, -d], [0, 20 * d], [20 * d, -d]);
    const s0 = n, s1 = n + 1, s2 = n + 2;
    const tri = (a, b, c) => {
      const [ax, ay] = P[a], [bx, by] = P[b], [qx, qy] = P[c];
      const D = 2 * (ax * (by - qy) + bx * (qy - ay) + qx * (ay - by));
      if (Math.abs(D) < 1e-12) return { a, b, c, x: 0, y: 0, r: Infinity };
      const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = qx * qx + qy * qy;
      const x = (a2 * (by - qy) + b2 * (qy - ay) + c2 * (ay - by)) / D;
      const y = (a2 * (qx - bx) + b2 * (ax - qx) + c2 * (bx - ax)) / D;
      return { a, b, c, x, y, r: (ax - x) ** 2 + (ay - y) ** 2 };
    };
    let tris = [tri(s0, s1, s2)];
    // insert in x order so the "bad" triangles are found near the end of the list
    const order = [...Array(n).keys()].sort((i, j) => P[i][0] - P[j][0]);
    for (const i of order) {
      const [px, py] = P[i];
      const keep = [], edges = new Map();
      for (const t of tris) {
        if ((px - t.x) ** 2 + (py - t.y) ** 2 < t.r * (1 + 1e-12)) {
          for (const [u, v] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) {
            const k = u < v ? `${u}_${v}` : `${v}_${u}`;
            if (edges.has(k)) edges.delete(k); else edges.set(k, [u, v]);
          }
        } else keep.push(t);
      }
      for (const [u, v] of edges.values()) keep.push(tri(u, v, i));
      tris = keep;
    }
    const out = tris.filter(t => t.a < n && t.b < n && t.c < n).map(t => [t.a, t.b, t.c]);
    return trimHull(pts, out);
  }
  // Long, thin triangles along the outside edge bridge across areas that were never shot. Drop them.
  function trimHull(pts, tris) {
    if (tris.length < 8) return tris;
    const len = (i, j) => Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
    const all = [];
    for (const t of tris) all.push(len(t[0], t[1]), len(t[1], t[2]), len(t[2], t[0]));
    all.sort((a, b) => a - b);
    const lim = all[Math.floor(all.length / 2)] * 6;
    return tris.filter(t => Math.max(len(t[0], t[1]), len(t[1], t[2]), len(t[2], t[0])) <= lim);
  }

  /* ---------- grids ---------- */
  // A grid is cell centres from (x0, y0) going east (i) and north (j). z arrays are Float64Array with NaN for "no value".
  function makeGrid(minX, minY, maxX, maxY, cell, maxCells = 60000) {
    let c = +cell || 10;
    const w = Math.max(maxX - minX, c), h = Math.max(maxY - minY, c);
    while (Math.ceil(w / c) * Math.ceil(h / c) > maxCells) c *= 1.25;
    c = Math.round(c * 100) / 100;
    const nx = Math.max(1, Math.ceil(w / c)), ny = Math.max(1, Math.ceil(h / c));
    return { x0: minX + c / 2, y0: minY + c / 2, cell: c, nx, ny };
  }
  const gx = (g, i) => g.x0 + i * g.cell;
  const gy = (g, j) => g.y0 + j * g.cell;

  // value of a TIN at every grid cell centre (NaN outside the triangles)
  function tinToGrid(pts, tris, g) {
    const z = new Float64Array(g.nx * g.ny).fill(NaN);
    for (const [a, b, c] of tris) {
      const [ax, ay, az] = pts[a], [bx, by, bz] = pts[b], [qx, qy, qz] = pts[c];
      const det = (by - qy) * (ax - qx) + (qx - bx) * (ay - qy);
      if (Math.abs(det) < 1e-12) continue;
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, qx) - g.x0) / g.cell)), i1 = Math.min(g.nx - 1, Math.floor((Math.max(ax, bx, qx) - g.x0) / g.cell));
      const j0 = Math.max(0, Math.ceil((Math.min(ay, by, qy) - g.y0) / g.cell)), j1 = Math.min(g.ny - 1, Math.floor((Math.max(ay, by, qy) - g.y0) / g.cell));
      for (let j = j0; j <= j1; j++) {
        const y = gy(g, j);
        for (let i = i0; i <= i1; i++) {
          const x = gx(g, i);
          const l1 = ((by - qy) * (x - qx) + (qx - bx) * (y - qy)) / det;
          const l2 = ((qy - ay) * (x - qx) + (ax - qx) * (y - qy)) / det;
          const l3 = 1 - l1 - l2;
          if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9) z[j * g.nx + i] = l1 * az + l2 * bz + l3 * qz;
        }
      }
    }
    return z;
  }

  function inPoly(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function polyArea(poly) {
    let a = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
    return Math.abs(a / 2);
  }

  /* ---------- latitude/longitude <-> local feet around a centre point ---------- */
  const FT = 3.280833333; // US survey feet per metre
  function localFrame(lat0, lng0) {
    const ky = 111132.92 - 559.82 * Math.cos(2 * lat0 * Math.PI / 180) + 1.175 * Math.cos(4 * lat0 * Math.PI / 180); // m per degree latitude
    const kx = 111412.84 * Math.cos(lat0 * Math.PI / 180) - 93.5 * Math.cos(3 * lat0 * Math.PI / 180); // m per degree longitude
    return {
      lat0, lng0,
      toXY: (lat, lng) => [(lng - lng0) * kx * FT, (lat - lat0) * ky * FT],
      toLL: (x, y) => [lat0 + y / FT / ky, lng0 + x / FT / kx],
    };
  }

  /* ---------- design grade ---------- */
  const FALLS = { N: [0, 1], NE: [Math.SQRT1_2, Math.SQRT1_2], E: [1, 0], SE: [Math.SQRT1_2, -Math.SQRT1_2], S: [0, -1], SW: [-Math.SQRT1_2, -Math.SQRT1_2], W: [-1, 0], NW: [-Math.SQRT1_2, Math.SQRT1_2] };
  // finished grade at (x, y): flat at elev, or a plane through elev at the site centre falling slope % toward a direction
  function designFn(d, cx, cy) {
    const elev = +d.elev;
    const s = d.kind === 'plane' ? (+d.slope || 0) / 100 : 0;
    const [ux, uy] = FALLS[d.falls] || FALLS.S;
    return (x, y) => elev - s * ((x - cx) * ux + (y - cy) * uy);
  }

  /* ---------- cut and fill, grid method ----------
     ex, pr: Float64Array of existing and design subgrade per cell. Cells with NaN in either are left out.
     o: { strip: topsoil stripping depth in inches, shrink: % (bank to compacted), swell: % (bank to loose), truck: CY per load } */
  function volumes(ex, pr, cellArea, o = {}) {
    const strip = (+o.strip || 0) / 12;
    let cut = 0, fill = 0, n = 0, maxCut = 0, maxFill = 0;
    for (let k = 0; k < ex.length; k++) {
      const e = ex[k], p = pr[k];
      if (!(e === e) || !(p === p)) continue; // NaN
      n++;
      const d = p - (e - strip);
      if (d > 0) { fill += d; if (d > maxFill) maxFill = d; } else { cut -= d; if (-d > maxCut) maxCut = -d; }
    }
    const area = n * cellArea;
    const r = { cells: n, area, cut: cut * cellArea / CY, fill: fill * cellArea / CY, topsoil: area * strip / CY, maxCut, maxFill };
    const shrink = Math.min(Math.max(+o.shrink || 0, 0), 60) / 100, swell = Math.max(+o.swell || 0, 0) / 100;
    r.fillBank = r.fill / (1 - shrink); // bank yards it takes to make the compacted fill
    r.net = r.cut - r.fillBank; // + = extra dirt to haul off, - = dirt to bring in (bank yards)
    r.loose = Math.abs(r.net) * (1 + swell);
    r.trucks = o.truck > 0 && r.loose >= 0.5 ? Math.ceil(r.loose / o.truck - 1e-9) : 0;
    return r;
  }

  // design elevation (at the site centre) where cut and fill balance after shrink. Returns NaN if it can't be found.
  function balance(ex, gridXY, d, cx, cy, cellArea, o) {
    let lo = Infinity, hi = -Infinity;
    for (const e of ex) if (e === e) { if (e < lo) lo = e; if (e > hi) hi = e; }
    if (!isFinite(lo)) return NaN;
    const net = elev => {
      const f = designFn(Object.assign({}, d, { elev }), cx, cy);
      const sec = (+d.section || 0) / 12;
      const pr = new Float64Array(ex.length);
      for (let k = 0; k < ex.length; k++) pr[k] = f(gridXY[2 * k], gridXY[2 * k + 1]) - sec;
      return volumes(ex, pr, cellArea, o).net;
    };
    const span = (d.kind === 'plane' ? Math.abs(+d.slope || 0) / 100 * 2000 : 0) + 50;
    lo -= span; hi += span;
    if (net(lo) < 0 || net(hi) > 0) return NaN;
    for (let it = 0; it < 60; it++) { const m = (lo + hi) / 2; if (net(m) > 0) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }

  /* ---------- contour lines (marching squares) on a grid of elevations ---------- */
  function contours(z, g, interval) {
    const segs = []; // [x1, y1, x2, y2, level]
    if (!(interval > 0)) return segs;
    let lo = Infinity, hi = -Infinity;
    for (const v of z) if (v === v) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (!isFinite(lo) || (hi - lo) / interval > 400) return segs;
    const at = (i, j) => z[j * g.nx + i];
    for (let lev = Math.ceil(lo / interval) * interval; lev <= hi; lev += interval) {
      for (let j = 0; j < g.ny - 1; j++) for (let i = 0; i < g.nx - 1; i++) {
        const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), dd = at(i, j + 1);
        if (!(a === a && b === b && c === c && dd === dd)) continue;
        const pts = [];
        const edge = (v1, v2, x1, y1, x2, y2) => {
          if ((v1 < lev) !== (v2 < lev)) { const t = (lev - v1) / (v2 - v1); pts.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * t]); }
        };
        edge(a, b, i, j, i + 1, j); edge(b, c, i + 1, j, i + 1, j + 1); edge(c, dd, i + 1, j + 1, i, j + 1); edge(dd, a, i, j + 1, i, j);
        if (pts.length === 2) segs.push([pts[0][0], pts[0][1], pts[1][0], pts[1][1], lev]);
        else if (pts.length === 4) segs.push([pts[0][0], pts[0][1], pts[1][0], pts[1][1], lev], [pts[2][0], pts[2][1], pts[3][0], pts[3][1], lev]);
      }
    }
    return segs; // in grid index units (i, j)
  }
  function niceInterval(lo, hi) {
    const r = hi - lo;
    for (const s of [0.5, 1, 2, 5, 10, 20, 50]) if (r / s <= 30) return s;
    return 100;
  }

  BW.earth = { ORDERS, FALLS, CY, FT, parsePoints, delaunay, makeGrid, gx, gy, tinToGrid, inPoly, polyArea, localFrame, designFn, volumes, balance, contours, niceInterval };
})(window.BW);
