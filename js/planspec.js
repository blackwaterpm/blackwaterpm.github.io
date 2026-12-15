/* Blackwater PM — read the whole plan set for what the building is made of.
   BW.planSpec(rec) looks at the text on every page of every PDF sheet uploaded to the job (elevations, roof plan,
   wall sections, finish schedules, general notes) and decides:
     exterior wall finish (brick, stone, stucco/EIFS, metal panel, split-face block, siding) and its color,
     a brick or stone wainscot under another finish, the roof (flat membrane with parapet, standing-seam metal,
     shingles; gable or hip; pitch), wall, parapet and ridge heights from elevation markers, the floor finish,
     ceiling type and storefront color.
   Anything it can't find gets a sensible default, and `found` lists what came from the drawings. */
(function (BW) {
  const { db } = BW;
  const MAX_PAGES = 160;
  const cache = new Map();

  const MAT = {
    brick: /\b(FACE\s*BRICK|BRICK\s*VENEER|THIN\s*BRICK|BRICK|BRK\.?|MODULAR\s*BRICK)\b/,
    stone: /\b(CULTURED|CAST|MANUFACTURED|NATURAL|LEDGE)?\s*STONE\s*(VENEER)?\b/,
    stucco: /\b(STUCCO|EIFS|E\.I\.F\.S\.?|DRYVIT|PORTLAND\s*CEMENT\s*PLASTER)\b/,
    metal: /\b(METAL\s*WALL\s*PANELS?|METAL\s*PANELS?|ACM(\s*PANELS?)?|MCM|ALUM(INUM)?\.?\s*COMPOSITE|INSULATED\s*METAL\s*PANELS?)\b/,
    block: /\b(SPLIT[\s-]*FACE(\s*CMU|\s*BLOCK)?|GROUND\s*FACE|ARCHITECTURAL\s*CMU|DECORATIVE\s*CMU)\b/,
    siding: /\b((LAP|FIBER[\s-]*CEMENT|HARDIE(PLANK)?|VINYL|BOARD\s*(AND|&)\s*BATTEN)\s*(SIDING|BOARD|PANELS?)?|SIDING)\b/,
  };
  const ROOF = {
    membrane: /\b(TPO|EPDM|PVC\s*MEMBRANE|SINGLE[\s-]*PLY|MEMBRANE\s*ROOF(ING)?|MOD(IFIED)?\.?\s*BIT(UMEN)?|BUILT[\s-]*UP\s*ROOF(ING)?|BUR)\b/,
    metal: /\b(STANDING\s*SEAM|METAL\s*ROOF(ING)?|R[\s-]*PANEL\s*ROOF)\b/,
    shingle: /\b((ARCHITECTURAL|DIMENSIONAL|ASPHALT|COMPOSITION|FIBERGLASS)\s*SHINGLES?|SHINGLES?)\b/,
  };
  const FLOOR = {
    porcelain: /\b(PORCELAIN(\s*TILE)?|CERAMIC\s*(FLOOR\s*)?TILE|CT-?\d)\b/,
    quarry: /\b(QUARRY\s*TILE|QT-?\d)\b/,
    vct: /\b(VCT|VINYL\s*COMP(OSITION)?\.?\s*TILE)\b/,
    lvt: /\b(LVT|LUXURY\s*VINYL|LVP|RESILIENT\s*PLANK)\b/,
    concrete: /\b((SEALED|POLISHED|STAINED|EXPOSED)\s*(CONC(RETE)?\.?|SLAB)|CONC(RETE)?\.?\s*SEALER)\b/,
    epoxy: /\b(EPOXY(\s*FLOOR(ING)?)?|RESINOUS\s*FLOOR(ING)?)\b/,
    carpet: /\b(CARPET(\s*TILE)?|CPT-?\d)\b/,
  };
  const CEIL = {
    act: /\b(ACT|ACOUSTIC(AL)?\s*(CEILING\s*)?(TILE|PANEL)S?|LAY[\s-]*IN|SUSPENDED\s*(ACOUSTIC(AL)?\s*)?CEILING|2\s*[X×]\s*[24]\s*(CEILING\s*)?(GRID|TILE))\b/,
    gyp: /\b(GYP(SUM)?\.?\s*(BD\.?|BOARD)\s*CEILING|GWB\s*CEILING|DRYWALL\s*CEILING)\b/,
    open: /\b(EXPOSED\s*(STRUCTURE|DECK|CEILING)|OPEN\s*TO\s*(STRUCTURE|DECK|ABOVE))\b/,
  };
  const COLORS = [
    [/\b(RED|BRICK\s*RED|CHERRY|BURGUNDY)\b/, 'red'], [/\b(WHITE|BRIGHT\s*WHITE)\b/, 'white'], [/\b(GR[AE]Y|SLATE|PEWTER|SILVER)\b/, 'gray'],
    [/\b(CHARCOAL|DARK\s*GR[AE]Y|GRAPHITE)\b/, 'charcoal'], [/\b(BLACK|ONYX)\b/, 'black'], [/\b(TAN|BEIGE|SAND|BUFF|CREAM|KHAKI|ALMOND)\b/, 'tan'],
    [/\b(BROWN|BRONZE|MOCHA|ESPRESSO|CHOCOLATE)\b/, 'brown'], [/\b(BLUE|NAVY)\b/, 'blue'], [/\b(GREEN|SAGE)\b/, 'green'], [/\b(YELLOW|GOLD)\b/, 'yellow'],
  ];
  const DEF_COLOR = { brick: 'red', stone: 'tan', stucco: 'tan', metal: 'gray', block: 'gray', siding: 'white' };

  /* feet-and-inches markers like 22'-0", 18' - 6", 21'-4 1/2" or EL. 120'-0" */
  const DIM = /(\d{1,3})\s*'\s*-?\s*(\d{1,2})?(?:\s+(\d)\/(\d))?\s*"?/;
  const feet = s => { const m = String(s).match(DIM); if (!m) return null; return +m[1] + (+m[2] || 0) / 12 + (m[3] ? +m[3] / +m[4] / 12 : 0); };
  const MARK = {
    parapet: /\b(T\.?\s*O\.?|TOP\s*OF)\s*(PARAPET|COPING)\b|\bPARAPET\b/,
    wall: /\b(T\.?\s*O\.?|TOP\s*OF)\s*(STEEL|WALL|MASONRY|BRICK|BEARING|JOIST|TRUSS\s*BRG\.?|PLATE)\b|\b(BRG\.?|BEARING)\s*(HT|HEIGHT|ELEV)?\b|\bPLATE\s*(HT|HEIGHT|LINE)\b|\bB\.?\s*O\.?\s*(TRUSS|JOIST|DECK)\b/,
    ridge: /\b(T\.?\s*O\.?\s*|TOP\s*OF\s*)?RIDGE\b/,
    floor: /\b(F\.?\s*F\.?\s*E?\.?|FIN(ISH)?\.?\s*(FLR|FLOOR)|T\.?\s*O\.?\s*(SLAB|FLOOR))\b/,
  };

  BW.planSpec = async (rec, opts = {}) => {
    const sets = db.list('plans', rec.projectId).filter(r => r.kind !== 'image' && r.fileId);
    const key = sets.map(r => r.fileId).sort().join(',');
    if (cache.has(key)) return cache.get(key);
    const p = read(sets, opts).catch(e => { cache.delete(key); return Object.assign(defaults(), { error: String((e && e.message) || e) }); });
    cache.set(key, p);
    return p;
  };

  function defaults() {
    return { ext: { mat: 'paint', color: 'tan' }, wainscot: null, roof: { type: 'flat', mat: 'membrane', pitch: 0, color: 'white' }, heights: {}, floor: 'vct', ceiling: 'act', storefront: 'clear', found: [], pages: 0 };
  }

  async function read(sets, { progress }) {
    const spec = defaults();
    if (!sets.length) return spec;
    const tally = (o, k, w = 1) => { o[k] = (o[k] || 0) + w; };
    const ext = {}, roof = {}, floor = {}, ceil = {}, sf = {}, shape = {}, colorBy = {}, pitches = [], marks = { parapet: [], wall: [], ridge: [], floor: [] };
    let pages = 0;
    for (const r of sets) {
      let doc;
      try { doc = await BW.planDoc(r); } catch (e) { continue; }
      for (let n = 1; n <= doc.numPages && pages < MAX_PAGES; n++, pages++) {
        if (progress) progress(`Reading the plan set… sheet ${pages + 1}`);
        let tc;
        try { tc = await (await doc.getPage(n)).getTextContent(); } catch (e) { continue; }
        const items = tc.items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str.toUpperCase().replace(/[\u2018\u2019\u2032\u00B4`]/g, "'").replace(/[\u201C\u201D\u2033]/g, '"'), x: i.transform[4], y: i.transform[5], h: Math.hypot(i.transform[2], i.transform[3]) || 8 }));
        const lines = toLines(items);
        const all = lines.map(l => l.s).join('\n');
        // pages that describe the outside count more than a floor plan that happens to say "brick"
        const isElev = /\b(EXTERIOR\s*)?ELEVATIONS?\b|\bWALL\s*SECTIONS?\b|\bBUILDING\s*SECTIONS?\b/.test(all);
        const isRoof = /\bROOF\s*PLAN\b/.test(all);
        const isFinish = /\bFINISH\s*(SCHEDULE|PLAN|LEGEND)|ROOM\s*FINISH|MATERIALS?\s*(LEGEND|SCHEDULE)/.test(all);
        for (const l of lines) {
          const s = l.s;
          for (const k in MAT) if (MAT[k].test(s)) {
            tally(ext, k, isElev ? 3 : 1);
            for (const [re, c] of COLORS) if (re.test(s)) tally(colorBy[k] = colorBy[k] || {}, c, isElev ? 2 : 1);
          }
          for (const k in ROOF) if (ROOF[k].test(s)) { tally(roof, k, isRoof || isElev ? 3 : 1); if (k !== 'membrane') for (const [re, c] of COLORS) if (re.test(s)) tally(colorBy['roof'] = colorBy['roof'] || {}, c); }
          for (const k in FLOOR) if (FLOOR[k].test(s)) tally(floor, k, isFinish ? 3 : 1);
          for (const k in CEIL) if (CEIL[k].test(s)) tally(ceil, k, isFinish ? 3 : 1);
          if (/STOREFRONT|CURTAIN\s*WALL|ANODIZED/.test(s)) { if (/DARK\s*BRONZE|BRONZE/.test(s)) tally(sf, 'bronze'); else if (/BLACK/.test(s)) tally(sf, 'black'); else if (/CLEAR|SATIN|SILVER/.test(s)) tally(sf, 'clear'); }
          if (/\bHIP\b/.test(s)) tally(shape, 'hip');
          if (/\bGABLE\b/.test(s)) tally(shape, 'gable');
          if (/\bPARAPET\b/.test(s)) tally(shape, 'parapet');
          if (/\bTRUSS(ES)?\b/.test(s)) tally(shape, 'truss');
          const pm = s.match(/\b(\d{1,2}(?:\.\d)?)\s*(?::|\/|IN)\s*12\b/);
          if (pm && +pm[1] >= 2 && +pm[1] <= 14 && /SLOPE|PITCH|ROOF|:12|\/12/.test(s)) pitches.push(+pm[1]);
        }
        if (isElev || isRoof) markers(items, marks);
      }
    }
    spec.pages = pages;
    const top = o => { let b = null, v = 0; for (const k in o) if (o[k] > v) { v = o[k]; b = k; } return b; };
    const colorOf = k => top(colorBy[k] || {}) || DEF_COLOR[k] || 'tan';

    /* exterior: the strongest finish, plus a masonry wainscot when brick or stone shows up next to stucco, siding or metal */
    const e1 = top(ext);
    if (e1) {
      spec.ext = { mat: e1, color: colorOf(e1) };
      spec.found.push(`${label(e1)} exterior`);
      const rest = Object.assign({}, ext); delete rest[e1];
      const e2 = top(rest);
      if (e2 && rest[e2] >= ext[e1] * .35) {
        const masonry = ['brick', 'stone', 'block'];
        if (masonry.includes(e2) && !masonry.includes(e1)) spec.wainscot = { mat: e2, color: colorOf(e2), height: 3.5 };
        else if (masonry.includes(e1) && !masonry.includes(e2)) { spec.wainscot = { mat: e1, color: colorOf(e1), height: 3.5 }; spec.ext = { mat: e2, color: colorOf(e2) }; }
        if (spec.wainscot) spec.found.push(`${label(spec.wainscot.mat)} wainscot`);
      }
    }
    /* roof */
    const r1 = top(roof);
    const pitch = pitches.length ? pitches.sort((a, b) => a - b)[Math.floor(pitches.length / 2)] : 0;
    const pitched = r1 === 'shingle' || (r1 === 'metal' && (pitch || (shape.truss || 0) > (shape.parapet || 0))) || (!r1 && pitch && (shape.truss || 0) >= (shape.parapet || 0));
    if (pitched) {
      spec.roof = { type: (shape.hip || 0) > (shape.gable || 0) ? 'hip' : 'gable', mat: r1 === 'shingle' ? 'shingle' : 'metal', pitch: pitch || (r1 === 'shingle' ? 6 : 4), color: top(colorBy.roof || {}) || (r1 === 'shingle' ? 'charcoal' : 'gray') };
      spec.found.push(`${r1 === 'shingle' ? 'shingle' : 'metal'} ${spec.roof.type} roof${pitch ? `, ${pitch}:12` : ''}`);
    } else {
      spec.roof = { type: 'flat', mat: r1 === 'metal' ? 'metal' : 'membrane', pitch: 0, color: 'white' };
      if (r1 || shape.parapet) spec.found.push(r1 === 'membrane' ? 'membrane roof behind a parapet' : 'flat roof with parapet');
    }
    /* heights from elevation markers, measured from the finished floor */
    const ff = median(marks.floor.filter(v => v >= 50));
    const rel = list => list.map(v => (ff && v > ff ? v - ff : v)).filter(v => v > 6 && v < 70);
    const wallTop = median(rel(marks.wall)), parTop = median(rel(marks.parapet)), ridge = median(rel(marks.ridge));
    if (wallTop) spec.heights.wallTop = wallTop;
    if (parTop && (!wallTop || parTop > wallTop)) spec.heights.parapetTop = parTop;
    if (ridge && (!wallTop || ridge > wallTop)) spec.heights.ridge = ridge;
    if (wallTop || parTop || ridge) spec.found.push(`heights from the elevations${parTop ? ` (parapet ${fmtFt(parTop)})` : wallTop ? ` (walls ${fmtFt(wallTop)})` : ''}`);
    /* inside */
    const f1 = top(floor);
    if (f1) { spec.floor = f1; spec.found.push(`${label(f1)} floor`); }
    const c1 = top(ceil);
    if (c1) { spec.ceiling = c1; spec.found.push(c1 === 'act' ? 'lay-in ceiling' : c1 === 'gyp' ? 'drywall ceiling' : 'open ceiling'); }
    const s1 = top(sf);
    if (s1) spec.storefront = s1;
    return spec;
  }

  function label(k) { return { brick: 'brick', stone: 'stone', stucco: 'stucco', metal: 'metal panel', block: 'split-face block', siding: 'lap siding', porcelain: 'tile', quarry: 'quarry tile', vct: 'VCT', lvt: 'vinyl plank', concrete: 'sealed concrete', epoxy: 'epoxy', carpet: 'carpet' }[k] || k; }
  const fmtFt = v => { const f = Math.floor(v), i = Math.round((v - f) * 12); return `${f}'-${i}"`; };
  const median = a => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

  /* text items into lines (same baseline, close together) */
  function toLines(items) {
    const rows = [];
    for (const it of items.slice().sort((a, b) => b.y - a.y || a.x - b.x)) {
      let row = rows.find(r => Math.abs(r.y - it.y) < Math.max(2, it.h * .4) && it.x - r.x1 < it.h * 6 && it.x >= r.x0 - it.h);
      if (!row) { row = { y: it.y, x0: it.x, x1: it.x, parts: [] }; rows.push(row); }
      row.parts.push(it); row.x1 = Math.max(row.x1, it.x + it.s.length * it.h * .55);
    }
    return rows.map(r => ({ s: r.parts.sort((a, b) => a.x - b.x).map(p => p.s).join(' ').replace(/\s+/g, ' '), y: r.y, x: r.x0 }));
  }

  /* an elevation marker's label and its height usually sit within a couple of lines of each other */
  function markers(items, out) {
    const dims = items.filter(i => DIM.test(i.s) && /'/.test(i.s));
    for (const it of items) {
      for (const k in MARK) {
        if (!MARK[k].test(it.s)) continue;
        let v = DIM.test(it.s) && /'/.test(it.s) ? feet(it.s.replace(MARK[k], '')) : null;
        if (v == null) {
          let best = null, bd = Infinity;
          for (const d of dims) {
            const dy = Math.abs(d.y - it.y), dx = Math.abs(d.x - it.x);
            if (dy > it.h * 3.2 || dx > it.h * 18) continue;
            const dist = dy * 2 + dx * .3;
            if (dist < bd) { bd = dist; best = d; }
          }
          if (best) v = feet(best.s);
        }
        if (v != null) out[k].push(v);
        break;
      }
    }
  }
})(window.BW);
