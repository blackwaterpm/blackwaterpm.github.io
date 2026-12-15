/* Blackwater PM — 3D walkthrough built straight from the plans. Nothing has to be traced:
   BW.autoPlan reads the walls, doors, windows and equipment off the floor plan, BW.planSpec reads the rest of
   the set (elevations, roof plan, finish schedules) for materials and heights, and this file builds the model:
   brick, stucco or panel outside, the floor and ceiling finish inside, a flat roof behind a parapet or a pitched
   one, doors that open when clicked, and equipment look-alikes. Orbit around it, or walk through it at eye
   height with momentum, head bob, jumping and crouching (W A S D + mouse; touch: drag and the arrow pad). */
(function (BW) {
  const { esc, db, icon } = BW;
  const EYE = 5.5, RADIUS = .8, DOOR_H = 7, SILL = 3, HEAD = 7;
  const PREF = 'bw-m3-equip';

  const sig = (rec, page) => { const s = ((rec.sheets || {})[page]) || {}; return JSON.stringify([s.walls, s.openings, s.height, s.thick, s.ftPerUnit]); };
  BW.model3d = {
    mount(el, rec, page) {
      const key = rec.id + ':' + page + ':' + sig(rec, page);
      if (el._m3 && el._m3.key === key && el._m3.root.isConnected) return;
      if (el._pv) { el._pv.destroy(); el._pv = null; }
      let view = null;
      if (el._m3) { view = el._m3.view(); el._m3.destroy(); }
      el._m3 = make(el, rec, page, key, view && view.page === page ? view : null);
    },
  };

  /* small seeded random so the same plan always looks the same */
  const rnd = seed => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const median = a => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const fmt = v => { const f = Math.floor(v), i = Math.round((v - f) * 12); return i === 12 ? `${f + 1}'-0"` : `${f}'-${i}"`; };

  function make(el, rec0, page, key, prevView) {
    const S = BW.ui.plans;
    const id = rec0.id;
    const sheet = () => (((db.get('plans', id) || rec0).sheets || {})[page]) || {};
    const touch = matchMedia('(pointer: coarse)').matches;
    let showEquip = localStorage.getItem(PREF) !== '0';
    el.innerHTML = `<div class="pvw m3w">
      <div class="pvbar">
        <button class="btn sm" data-back>${icon('left')} Back to sheet</button>
        <div class="pvtitle"><b class="clip1">${esc(rec0.number ? rec0.number + ' ' : '')}${esc(rec0.title)}</b><span class="mute sm clip1" id="m3Info">3D walkthrough</span></div>
        <span class="grow"></span>
        <div class="seg" role="group" aria-label="View mode"><button data-mode="orbit" class="on">${icon('cube')} Orbit</button><button data-mode="walk">${icon('walk')} Walk</button></div>
        <label class="chk sm"><input type="checkbox" id="m3Equip" ${showEquip ? 'checked' : ''}> Equipment &amp; furnishings</label>
        <label class="chk sm"><input type="checkbox" id="m3Roof" ${localStorage.getItem(PREF + '-roof') !== '0' ? 'checked' : ''}> Roof</label>
        <label class="chk sm"><input type="checkbox" id="m3Ceil"> Ceiling</label>
        <label class="chk sm"><input type="checkbox" id="m3Plan"> Drawing on floor</label>
        <button class="icon-btn" data-reset title="Reset view" aria-label="Reset view">${icon('fit')}</button>
      </div>
      <div class="m3" tabindex="0"><canvas></canvas>
        <p class="pvhint" id="m3Hint"></p><i class="m3x" hidden></i>
        <p class="m3warn" id="m3Warn" hidden></p>
        <p class="pvload" id="m3Load">Reading the drawing…</p>
        <div class="m3pad" ${touch ? '' : 'hidden'} aria-label="Walk controls">
          <button data-k="f" aria-label="Forward">▲</button><button data-k="l" aria-label="Left">◀</button><button data-k="b" aria-label="Back">▼</button><button data-k="r" aria-label="Right">▶</button>
          <button data-k="jump" class="m3j" aria-label="Jump">Jump</button>
        </div>
      </div></div>`;
    const root = el.querySelector('.m3w'), box = root.querySelector('.m3'), canvas = box.querySelector('canvas');
    const hint = root.querySelector('#m3Hint'), load = root.querySelector('#m3Load'), info = root.querySelector('#m3Info');
    let THREE, renderer, scene, camera, controls, wallGroup, itemGroup, ceiling, roof, planFloor, insideFloor, ground, apron, raf = 0, dead = false;
    let mode = 'orbit', blockers = [], solids = [], bbox = null, startAt = null, Hh = 10, Htop = 10, cells = [];
    const doors = [], doorMeshes = [];
    const keys = {};
    // walking: position, look, velocity, height off the floor (jumps), crouch and the step cycle for head bob
    const walk = { x: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, y: 0, vy: 0, crouch: 0, bob: 0 };

    const setHint = () => {
      hint.textContent = mode === 'orbit'
        ? (touch ? 'Drag to orbit, pinch to zoom. Tap a door to open it. Double-tap the floor to walk from there.' : 'Drag to orbit, right-drag to pan, scroll to zoom. Click a door to open or close it. Double-click the ground to walk from that spot.')
        : (touch ? 'Drag to look around, hold the arrows to walk. Tap a door to open it.' : 'Click to look around (Esc lets go). W A S D to walk, Shift to run, Space to jump, C to crouch. Click a door, or press E, to open it.');
    };

    (async () => {
      try {
        const [three, auto, size] = await Promise.all([
          BW.loadThree(),
          BW.autoPlan(rec0, page, { progress: m => { if (!dead) load.textContent = m; } }).catch(e => ({ ok: false, notes: [String((e && e.message) || e)] })),
          BW.planSheetSize(rec0, page),
        ]);
        // then the rest of the set: elevations, roof plan and finish schedules decide materials and heights
        const spec = BW.planSpec ? await BW.planSpec(rec0, { progress: m => { if (!dead) load.textContent = m; } }).catch(() => null) : null;
        // and the exterior elevations for the front: storefront, towers, pilasters, canopies
        const fac = BW.planFacade ? await BW.planFacade(rec0, { progress: m => { if (!dead) load.textContent = m; } }).catch(() => null) : null;
        THREE = three;
        if (dead) return;
        const sh = sheet();
        let k = sh.ftPerUnit || (auto && auto.k);
        if (!k) throw new Error('Nothing on this page looks like a floor plan. Try the page with the floor plan on it.');
        const model = assemble(sh, auto, k);
        // cross-check the plan's size against the elevations; two of them agreeing on a different size fixes the scale
        const trusted = !!sh.ftPerUnit || model.traced || (auto && auto.check && (auto.scaleFrom === 'note' && auto.check.score >= 75 && !auto.check.scaleOff));
        const xc = crossCheck(model, fac, k, trusted);
        k = xc.k; model.xcheck = xc.notes;
        load.textContent = 'Building the model…';
        const tex = await BW.planImage(rec0, page, touch ? 2048 : 4096);
        if (dead) return;
        const { W, H } = size;
        renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.outputEncoding = THREE.sRGBEncoding;
        scene = new THREE.Scene();
        const de = document.documentElement;
        const dark = de.dataset.theme === 'dark' || (de.dataset.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
        scene.background = new THREE.Color(dark ? 0x1b2430 : 0xcfe0ee);
        scene.fog = new THREE.Fog(scene.background, 400, 2400);
        camera = new THREE.PerspectiveCamera(62, 1, .1, 20000);
        camera.rotation.order = 'YXZ';
        scene.add(new THREE.HemisphereLight(0xf4f7ff, 0x7d7a70, .85));
        const sun = new THREE.DirectionalLight(0xfff6e8, .65); sun.position.set(60, 140, 40); scene.add(sun);
        const fill = new THREE.DirectionalLight(0xffffff, .22); fill.position.set(-80, 60, -50); scene.add(fill);

        const t = new THREE.CanvasTexture(tex);
        t.encoding = THREE.sRGBEncoding;
        t.anisotropy = renderer.capabilities.getMaxAnisotropy();
        planFloor = new THREE.Mesh(new THREE.PlaneGeometry(W * k, H * k), new THREE.MeshStandardMaterial({ map: t, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2 }));
        planFloor.rotation.x = -Math.PI / 2;
        planFloor.position.y = .08;
        planFloor.visible = root.querySelector('#m3Plan').checked;
        scene.add(planFloor);

        wallGroup = new THREE.Group(); scene.add(wallGroup);
        itemGroup = new THREE.Group(); scene.add(itemGroup);
        model.spec = Object.assign({}, spec || { ext: { mat: 'paint', color: 'tan' }, wainscot: null, roof: { type: 'flat', mat: 'membrane', pitch: 0 }, heights: {}, floor: 'vct', ceiling: 'act', storefront: 'clear', found: [] });
        model.spec.fac = fac && fac.front ? fac : null;
        build(model, W, H, k, model.spec);
        scene.userData.spec = model.spec;
        if (!cells.length) planFloor.visible = true;
        itemGroup.visible = showEquip;

        controls = new THREE.OrbitControls(camera, canvas);
        controls.enableDamping = true;
        controls.maxPolarAngle = Math.PI / 2 - .04;
        resize();
        load.hidden = true;
        info.textContent = describe(model, auto);
        warn(model, auto);
        if (prevView && prevView.mode === 'walk') { setMode('walk', { x: prevView.x, z: prevView.z }); walk.yaw = prevView.yaw; walk.pitch = prevView.pitch; }
        else resetOrbit();
        setHint();
        tick();
      } catch (e) {
        load.textContent = (e && e.message) || 'The 3D view could not start on this device.';
      }
    })();

    /* ---- merge the walls traced by hand with what was read off the drawing ---- */
    function assemble(sh, auto, k) {
      const ok = auto && auto.ok;
      const m = { walls: ok ? auto.walls : [], openings: ok ? auto.openings : [], items: ok ? auto.items : [], bbox: ok ? auto.bbox : null, traced: false, rooms: (auto && auto.rooms) || [] };
      if ((sh.walls || []).length) {
        const th = (sh.thick || .5) / k;
        m.traced = true;
        m.walls = []; m.openings = [];
        const bb = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        for (const w of sh.walls) {
          const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]); if (!L) continue;
          const ux = (w.b[0] - w.a[0]) / L, uy = (w.b[1] - w.a[1]) / L, P = s => [w.a[0] + ux * s, w.a[1] + uy * s];
          [w.a, w.b].forEach(p => { bb.x0 = Math.min(bb.x0, p[0]); bb.y0 = Math.min(bb.y0, p[1]); bb.x1 = Math.max(bb.x1, p[0]); bb.y1 = Math.max(bb.y1, p[1]); });
          const ops = (sh.openings || []).filter(o => o.wall === w.id).map(o => ({ o, s: clamp(o.t * L - o.width / k / 2, 0, L), e: clamp(o.t * L + o.width / k / 2, 0, L) })).sort((a, b) => a.s - b.s);
          let pos = 0;
          for (const { o, s, e } of ops) {
            if (s > pos) m.walls.push({ a: P(pos), b: P(s), t: th });
            m.openings.push({ a: P(s), b: P(e), t: th, kind: o.kind, leaves: o.kind === 'door' ? [{ hinge: P(s), along: [ux, uy], side: [-uy, ux], w: e - s }] : [] });
            pos = Math.max(pos, e);
          }
          if (pos < L) m.walls.push({ a: P(pos), b: P(L), t: th });
        }
        m.bbox = bb;
        // keep only equipment that sits inside the traced building
        const pad = 2 / k;
        m.items = m.items.filter(i => i.cx > bb.x0 - pad && i.cx < bb.x1 + pad && i.cy > bb.y0 - pad && i.cy < bb.y1 + pad);
      }
      m.height = sh.height || (ok && auto.height) || 10;
      return m;
    }
    function crossCheck(m, fac, k, fixed) {
      const out = { k, notes: [] };
      if (!m.bbox || !isFinite(m.bbox.x0) || !fac || !(fac.elevations || []).length) return out;
      const dims = [(m.bbox.x1 - m.bbox.x0) * k, (m.bbox.y1 - m.bbox.y0) * k];
      const ws = fac.elevations.map(e => e.w).filter(w => w > 15);
      if (ws.some(w => dims.some(D => Math.abs(w / D - 1) < .08))) { out.notes.push('plan size matches the elevations'); return out; }
      if (!fixed) for (let i = 0; i < 2; i++) for (const w of ws) {
        const r = w / dims[i], other = dims[1 - i] * r;
        if (r < .3 || r > 3.5 || Math.abs(r - 1) < .08) continue;
        if (ws.some(w2 => Math.abs(w2 / other - 1) < .08 && Math.abs(w2 - w) > 2)) {
          out.k = k * r; out.notes.push(`scale corrected by ${Math.round((r - 1) * 100)}% to match the elevations`); return out;
        }
      }
      out.notes.push("the plan's size doesn't match the elevations");
      return out;
    }
    function warn(m, auto) {
      const box2 = root.querySelector('#m3Warn'), c = auto && auto.check;
      if (m.traced || !c || c.score >= 60) return;
      box2.innerHTML = `This sheet was hard to read (${esc(c.issues.join('; '))}), so parts of the model may be off. For an exact model, trace the outside walls on the sheet or set its scale.<button aria-label="Dismiss">×</button>`;
      box2.hidden = false;
      box2.querySelector('button').onclick = () => { box2.hidden = true; };
    }
    function describe(m, auto) {
      const n = f => m.openings.filter(f).length;
      const parts = [m.traced ? 'Walls traced on the sheet' : 'Read from the drawing'];
      const doors = n(o => o.kind === 'door'), wins = n(o => o.kind === 'window' || o.kind === 'storefront');
      if (doors) parts.push(`${doors} door${doors > 1 ? 's' : ''}`);
      if (wins) parts.push(`${wins} window${wins > 1 ? 's' : ''}`);
      const eq = m.items.filter(i => i.kind !== 'column').length;
      if (eq) parts.push(`${eq} equipment item${eq > 1 ? 's' : ''}`);
      if (m.front) parts.push(`front from the elevations: ${m.front}`);
      if ((m.roomsUsed || []).length) parts.push(`${m.roomsUsed.length} rooms finished by type (${[...new Set(m.roomsUsed)].join(", ")})`);
      const c = !m.traced && auto && auto.check;
      if (c) parts.push(`checks: ${c.passed.length} of ${c.passed.length + c.issues.length} passed${c.tried > 1 ? ` (best of ${c.tried} readings)` : ''}${(m.xcheck || []).length ? ', ' + m.xcheck.join(', ') : ''}`);
      if (m.spec && m.spec.found.length) parts.push(`from the plan set: ${m.spec.found.join(', ')}`);
      else if (m.spec) parts.push('materials guessed (no elevations or finish schedule found)');
      const from = sheet().ftPerUnit ? '' : auto && auto.scaleFrom === 'note' ? ` · scale ${auto.scaleLabel} from the sheet` : ' · scale estimated, set it on the sheet for exact sizes';
      return parts.join(' · ') + from;
    }

    /* ---- materials drawn on canvases, sized in feet so bricks and tiles come out life-size ---- */
    const PAL = { red: '#9c4b37', white: '#eceae4', gray: '#9b9ea1', charcoal: '#4b4e53', black: '#2b2c2f', tan: '#c8b38e', brown: '#7b5b41', blue: '#5b7791', green: '#6f8a6b', yellow: '#d6b65c' };
    const shade = (hex, f) => { const n = parseInt(hex.slice(1), 16); const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => clamp(Math.round(v * f), 0, 255)); return `rgb(${c[0]},${c[1]},${c[2]})`; };
    const textures = [];
    function canvasTex(px, py, ftW, ftH, draw) {
      const c = document.createElement('canvas'); c.width = px; c.height = py;
      const g = c.getContext('2d'); const r = rnd(px * 31 + py * 7 + ftW * 101);
      draw(g, px, py, r);
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.encoding = THREE.sRGBEncoding;
      t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      t.userData = { w: ftW, h: ftH };
      textures.push(t);
      return t;
    }
    const speckle = (g, w, h, r, n, a, light) => { for (let i = 0; i < n; i++) { g.fillStyle = `rgba(${light ? '255,255,255' : '0,0,0'},${a * r()})`; g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2); } };
    const TEX = {
      brick: col => canvasTex(512, 256, 4, 2, (g, w, h, r) => {
        g.fillStyle = '#cbc5bb'; g.fillRect(0, 0, w, h);
        const bw = w / 6, bh = h / 9;
        for (let row = 0; row < 9; row++) for (let i = -1; i < 7; i++) {
          g.fillStyle = shade(col, .82 + r() * .3);
          g.fillRect(i * bw + (row % 2) * bw / 2 + 2, row * bh + 2, bw - 4, bh - 4);
        }
        speckle(g, w, h, r, 2500, .18);
      }),
      block: col => canvasTex(384, 256, 4, 2.667, (g, w, h, r) => {
        g.fillStyle = shade(col, .8); g.fillRect(0, 0, w, h);
        const bw = w / 3, bh = h / 4;
        for (let row = 0; row < 4; row++) for (let i = -1; i < 4; i++) { g.fillStyle = shade(col, .9 + r() * .15); g.fillRect(i * bw + (row % 2) * bw / 2 + 2, row * bh + 2, bw - 4, bh - 4); }
        speckle(g, w, h, r, 5000, .25); speckle(g, w, h, r, 2000, .2, true);
      }),
      stone: col => canvasTex(512, 512, 4, 4, (g, w, h, r) => {
        g.fillStyle = '#bdb5a8'; g.fillRect(0, 0, w, h);
        let y = 0;
        while (y < h) { const rh = 30 + r() * 50; let x = -r() * 60; while (x < w) { const rw = 50 + r() * 110; g.fillStyle = shade(col, .75 + r() * .45); g.fillRect(x + 3, y + 3, rw - 6, Math.min(rh, h - y) - 6); x += rw; } y += rh; }
        speckle(g, w, h, r, 4000, .2);
      }),
      stucco: col => canvasTex(256, 256, 4, 4, (g, w, h, r) => { g.fillStyle = col; g.fillRect(0, 0, w, h); speckle(g, w, h, r, 9000, .08); speckle(g, w, h, r, 6000, .1, true); }),
      metal: col => canvasTex(256, 256, 4, 4, (g, w, h, r) => {
        g.fillStyle = col; g.fillRect(0, 0, w, h);
        for (let i = 0; i < 4; i++) { const x = i * w / 4; const gr = g.createLinearGradient(x, 0, x + w / 4, 0); gr.addColorStop(0, shade(col, .78)); gr.addColorStop(.08, shade(col, 1.12)); gr.addColorStop(.16, shade(col, .95)); gr.addColorStop(1, shade(col, 1)); g.fillStyle = gr; g.fillRect(x, 0, w / 4, h); }
      }),
      siding: col => canvasTex(256, 256, 4, 4, (g, w, h, r) => {
        const n = 8, bh = h / n;
        for (let i = 0; i < n; i++) { const gr = g.createLinearGradient(0, i * bh, 0, (i + 1) * bh); gr.addColorStop(0, shade(col, .78)); gr.addColorStop(.18, shade(col, 1.02)); gr.addColorStop(1, shade(col, .97)); g.fillStyle = gr; g.fillRect(0, i * bh, w, bh); }
        speckle(g, w, h, r, 1500, .05);
      }),
      vct: () => canvasTex(256, 256, 4, 4, (g, w, h, r) => { const s = w / 4; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#d9dad6' : '#eceae4'; g.fillRect(i * s, j * s, s, s); } speckle(g, w, h, r, 3000, .08); g.strokeStyle = 'rgba(0,0,0,.12)'; for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, h); g.moveTo(0, i * s); g.lineTo(w, i * s); g.stroke(); } }),
      porcelain: () => canvasTex(256, 256, 4, 4, (g, w, h, r) => { g.fillStyle = '#9a958c'; g.fillRect(0, 0, w, h); const s = w / 2; for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { g.fillStyle = shade('#cdc7bc', .95 + r() * .08); g.fillRect(i * s + 2, j * s + 2, s - 4, s - 4); } speckle(g, w, h, r, 2500, .1); }),
      quarry: () => canvasTex(256, 256, 2, 2, (g, w, h, r) => { g.fillStyle = '#6d6259'; g.fillRect(0, 0, w, h); const s = w / 4; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { g.fillStyle = shade('#a2513a', .85 + r() * .25); g.fillRect(i * s + 3, j * s + 3, s - 6, s - 6); } speckle(g, w, h, r, 2000, .15); }),
      lvt: () => canvasTex(512, 512, 4, 4, (g, w, h, r) => { const n = 7, bh = h / n; for (let i = 0; i < n; i++) { let x = -r() * w; while (x < w) { const pw = w * (.6 + r() * .5); g.fillStyle = shade('#a07b57', .8 + r() * .35); g.fillRect(x + 1, i * bh + 1, pw - 2, bh - 2); x += pw; } } for (let i = 0; i < 400; i++) { g.strokeStyle = `rgba(60,35,15,${.05 + r() * .08})`; const y = r() * h; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y + (r() - .5) * 6); g.stroke(); } }),
      concrete: () => canvasTex(256, 256, 8, 8, (g, w, h, r) => { g.fillStyle = '#a9a8a3'; g.fillRect(0, 0, w, h); for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(${r() < .5 ? '0,0,0' : '255,255,255'},${.03 + r() * .04})`; g.beginPath(); g.arc(r() * w, r() * h, 10 + r() * 40, 0, 7); g.fill(); } speckle(g, w, h, r, 5000, .12); }),
      epoxy: () => canvasTex(256, 256, 4, 4, (g, w, h, r) => { g.fillStyle = '#8c9196'; g.fillRect(0, 0, w, h); speckle(g, w, h, r, 4000, .35); speckle(g, w, h, r, 3000, .3, true); }),
      carpet: () => canvasTex(256, 256, 4, 4, (g, w, h, r) => { g.fillStyle = '#56606b'; g.fillRect(0, 0, w, h); speckle(g, w, h, r, 12000, .18); speckle(g, w, h, r, 8000, .12, true); }),
      act: () => canvasTex(256, 256, 4, 4, (g, w, h, r) => { g.fillStyle = '#f3f2ee'; g.fillRect(0, 0, w, h); speckle(g, w, h, r, 6000, .06); g.fillStyle = '#c9cbcd'; g.fillRect(0, 0, w, 4); g.fillRect(0, h / 2 - 2, w, 4); g.fillRect(0, 0, 4, h); }),
      membrane: () => canvasTex(256, 256, 10, 10, (g, w, h, r) => { g.fillStyle = '#e4e6e5'; g.fillRect(0, 0, w, h); speckle(g, w, h, r, 4000, .06); g.fillStyle = 'rgba(0,0,0,.08)'; g.fillRect(0, 0, w, 3); }),
      seam: col => canvasTex(256, 256, 4, 4, (g, w, h, r) => { g.fillStyle = col; g.fillRect(0, 0, w, h); const n = 3; for (let i = 0; i < n; i++) { g.fillStyle = shade(col, 1.2); g.fillRect(i * w / n, 0, 3, h); g.fillStyle = shade(col, .75); g.fillRect(i * w / n + 3, 0, 2, h); } }),
      shingle: col => canvasTex(512, 512, 4, 4, (g, w, h, r) => { const n = 10, rh = h / n; for (let i = 0; i < n; i++) { const off = (i % 2) * w / 8; for (let x = -1; x < 5; x++) { g.fillStyle = shade(col, .8 + r() * .35); g.fillRect(x * w / 4 + off + 1, i * rh, w / 4 - 2, rh - 3); } g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, (i + 1) * rh - 3, w, 3); } speckle(g, w, h, r, 6000, .2); }),
      grass: () => canvasTex(256, 256, 20, 20, (g, w, h, r) => { g.fillStyle = '#6b8a4e'; g.fillRect(0, 0, w, h); speckle(g, w, h, r, 14000, .2); speckle(g, w, h, r, 6000, .12, true); }),
      // FRP: pebbled white panels, 4 ft wide with seam strips
      frp: col => canvasTex(256, 512, 4, 8, (g, w, h, r) => { g.fillStyle = col; g.fillRect(0, 0, w, h); speckle(g, w, h, r, 9000, .05); speckle(g, w, h, r, 5000, .08, true); g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, 0, 3, h); }),
      // 12x12 wall tile with grout
      walltile: col => canvasTex(256, 256, 2, 2, (g, w, h, r) => { g.fillStyle = '#b9bcbe'; g.fillRect(0, 0, w, h); const s = w / 2; for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { g.fillStyle = shade(col, .96 + r() * .06); g.fillRect(i * s + 2, j * s + 2, s - 4, s - 4); } }),
      // aluminum diamond plate (walk-in floors)
      diamond: () => canvasTex(256, 256, 2, 2, (g, w, h, r) => { g.fillStyle = '#a9aeb3'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 16) for (let x = (y / 16 % 2) * 16; x < w; x += 32) { g.save(); g.translate(x + 8, y + 8); g.rotate((y / 16 % 2 ? 1 : -1) * .6); g.fillStyle = '#d7dbde'; g.fillRect(-7, -1.5, 14, 3); g.fillStyle = '#7f858b'; g.fillRect(-7, 1.5, 14, 1); g.restore(); } speckle(g, w, h, r, 2000, .08); }),
      // a square ceiling diffuser
      diffuser: () => canvasTex(128, 128, 2, 2, (g, w) => { g.fillStyle = '#f4f4f2'; g.fillRect(0, 0, w, w); g.strokeStyle = '#b7babd'; g.lineWidth = 3; for (let i = 1; i < 5; i++) { const p = i * 11; g.strokeRect(p, p, w - 2 * p, w - 2 * p); } }),
      // wood-look fiber cement boards, about 7 inches each, with grain
      woodpanel: col => canvasTex(512, 512, 8, 4, (g, w, h, r) => {
        const n = 7, bh = h / n;
        for (let i = 0; i < n; i++) {
          let x = -r() * w * .5;
          while (x < w) { const pw = w * (.35 + r() * .4); g.fillStyle = shade(col, .78 + r() * .4); g.fillRect(x, i * bh, pw - 1, bh - 2); x += pw; }
          g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(0, (i + 1) * bh - 2, w, 2);
        }
        for (let i = 0; i < 700; i++) { g.strokeStyle = `rgba(50,28,12,${.05 + r() * .1})`; const y = r() * h; g.beginPath(); g.moveTo(r() * w, y); g.lineTo(r() * w, y + (r() - .5) * 2); g.stroke(); }
      }),
      asphalt: () => canvasTex(256, 256, 12, 12, (g, w, h, r) => { g.fillStyle = '#45484c'; g.fillRect(0, 0, w, h); speckle(g, w, h, r, 9000, .3); speckle(g, w, h, r, 5000, .15, true); }),
    };
    /* box and plane UVs in feet, so a texture repeats at its real size */
    function boxUV(geo, w, h, d, t, y0 = 0) {
      if (!t) return;
      const tw = t.userData.w, th = t.userData.h, uv = geo.attributes.uv;
      const dims = [[d, h, 1], [d, h, 1], [w, d, 0], [w, d, 0], [w, h, 1], [w, h, 1]];
      for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) { const n = f * 4 + i; uv.setXY(n, uv.getX(n) * dims[f][0] / tw, uv.getY(n) * dims[f][1] / th + (dims[f][2] ? y0 / th : 0)); }
      uv.needsUpdate = true;
    }

    /* ---- walls, doors, windows, floor, ceiling, roof ---- */
    function build(m, W, H, k, spec) {
      Hh = m.height;
      const X = p => (p[0] - W / 2) * k, Z = p => (p[1] - H / 2) * k;
      const sm = (o) => new THREE.MeshStandardMaterial(o);
      const sfCol = { bronze: 0x4a3b2d, black: 0x1f2023, clear: 0xb9bdc3 }[spec.storefront] || 0xb9bdc3;
      const extTex = ['brick', 'block', 'stone', 'stucco', 'metal', 'siding'].includes(spec.ext.mat) ? TEX[spec.ext.mat](PAL[spec.ext.color] || PAL.tan) : null;
      const wainTex = spec.wainscot ? TEX[spec.wainscot.mat](PAL[spec.wainscot.color] || PAL.red) : null;
      const mats = {
        wall: sm({ color: 0xf1efea, roughness: .92 }),
        ext: extTex ? sm({ map: extTex, roughness: .95 }) : sm({ color: PAL[spec.ext.color] || 0xcfc6b8, roughness: .95 }),
        wain: wainTex ? sm({ map: wainTex, roughness: .95 }) : null,
        cap: sm({ color: 0x6d7278, roughness: .5, metalness: .5 }),
        edge: new THREE.LineBasicMaterial({ color: 0x8794a1, transparent: true, opacity: .55 }),
        glass: sm({ color: 0x9fd8ff, transparent: true, opacity: .28, roughness: .05, metalness: .1 }),
        frame: sm({ color: sfCol, roughness: .45, metalness: .6 }),
        door: sm({ color: 0x8a6a4a, roughness: .65 }),
        doorM: sm({ color: 0x77808a, roughness: .5, metalness: .4 }),
        knob: sm({ color: 0xc9ced4, roughness: .3, metalness: .8 }),
        col: sm({ color: 0x9aa3ad, roughness: .8 }),
      };
      /* how tall the outside walls are: parapet on a flat roof, plate height under a pitched one */
      const pitched = spec.roof.type !== 'flat';
      const h0 = spec.heights || {};
      const deck = pitched ? 0 : clamp(h0.wallTop || Math.max(Hh + 3, Hh * 1.3), Hh + 1, Hh + 30);
      const plate = pitched ? clamp(h0.wallTop || Hh + .75, Hh + .25, Hh + 20) : 0;
      const extTop = pitched ? plate : clamp(h0.parapetTop || deck + 3, deck + 1, deck + 16);
      const inTop = spec.ceiling === 'open' && !pitched ? deck : Hh;
      Htop = extTop;
      const bb = m.bbox && isFinite(m.bbox.x0) ? m.bbox : null;
      const cx0 = bb ? (X([bb.x0, 0]) + X([bb.x1, 0])) / 2 : 0, cz0 = bb ? (Z([0, bb.y0]) + Z([0, bb.y1])) / 2 : 0;

      /* one wall piece; on outside walls the face toward the street gets the cladding, the inside face gets paint */
      const piece = (L, y0, y1, thick, x, z, ry, ext, opts = {}) => {
        const h = y1 - y0; if (L < .01 || h < .01 || thick < .01) return null;
        const geo = new THREE.BoxGeometry(L, h, thick);
        let mat = mats.wall;
        if (ext) {
          const outer = (opts.wain && y1 <= spec.wainscot.height + .01) ? mats.wain : mats.ext;
          const nx = Math.sin(ry), nz = Math.cos(ry), plusOut = (x - cx0) * nx + (z - cz0) * nz > 0;
          mat = [outer, outer, opts.top ? mats.cap : outer, outer, plusOut ? outer : mats.wall, plusOut ? mats.wall : outer];
          boxUV(geo, L, h, thick, outer.map, y0);
        }
        const msh = new THREE.Mesh(geo, mat);
        msh.position.set(x, (y0 + y1) / 2, z); msh.rotation.y = ry || 0; wallGroup.add(msh);
        if (!ext) { const ed = new THREE.LineSegments(new THREE.EdgesGeometry(geo), mats.edge); ed.position.copy(msh.position); ed.rotation.copy(msh.rotation); wallGroup.add(ed); }
        return msh;
      };
      /* stack a wall from y0 to y1, with the wainscot under the main cladding outside */
      const stack = (L, y0, y1, thick, x, z, ry, ext) => {
        if (ext && mats.wain && y0 < spec.wainscot.height) {
          const wh = Math.min(y1, spec.wainscot.height);
          piece(L, y0, wh, thick, x, z, ry, true, { wain: true });
          if (y1 > wh) piece(L, wh, y1, thick, x, z, ry, true, { top: true });
        } else piece(L, y0, y1, thick, x, z, ry, ext, { top: ext });
      };
      const plain = (w, h, d, mat, x, y, z, ry) => { if (w < .01 || h < .01 || d < .01) return null; const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); o.position.set(x, y, z); o.rotation.y = ry || 0; wallGroup.add(o); return o; };
      const along = (a, b) => { const ax = X(a), az = Z(a), bx = X(b), bz = Z(b), L = Math.hypot(bx - ax, bz - az); return { ax, az, L, dx: (bx - ax) / (L || 1), dz: (bz - az) / (L || 1), rot: -Math.atan2(bz - az, bx - ax) }; };
      const shell = [];
      // the front, when the elevations describe it, is built from them instead of the plan's outline of it
      const F = frontPlan();
      m.front = F ? F.summary : '';
      // walls run a half-thickness past each end so corners close
      for (const w of m.walls) {
        const g = along(w.a, w.b), th = Math.max(.25, w.t * k);
        if (g.L < .05) continue;
        if (F && F.owns(w)) { shell.push([g.ax, g.az, g.ax + g.dx * g.L, g.az + g.dz * g.L]); continue; }
        const s = -th / 2, e = g.L + th / 2, mid = (s + e) / 2;
        stack(e - s, 0, w.ext ? extTop : inTop, th, g.ax + g.dx * mid, g.az + g.dz * mid, g.rot, !!w.ext);
        blockers.push([g.ax, g.az, g.ax + g.dx * g.L, g.az + g.dz * g.L, th / 2]); // centerline only, so doorways stay their full width
        shell.push([g.ax, g.az, g.ax + g.dx * g.L, g.az + g.dz * g.L]);
      }
      const storefronts = m.openings.filter(o => o.kind === 'storefront');
      const nearGlass = o => storefronts.some(s => [s.a, s.b].some(p => [o.a, o.b].some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) * k < 1.5)));
      for (const o of m.openings) {
        const g = along(o.a, o.b), th = Math.max(.25, o.t * k), L = g.L;
        if (L < .3) continue;
        shell.push([g.ax, g.az, g.ax + g.dx * L, g.az + g.dz * L]);
        if (F && F.owns(o)) continue;
        const mid = L / 2, ext = !!o.ext, top = ext ? extTop : inTop, cx = g.ax + g.dx * mid, cz = g.az + g.dz * mid;
        const block = t => blockers.push([g.ax, g.az, g.ax + g.dx * L, g.az + g.dz * L, t / 2 + .05]);
        if (o.kind === 'door' || o.kind === 'open') {
          const head = o.kind === 'door' ? DOOR_H : Math.min(Hh, 8.5);
          if (top > head) stack(L, head, top, th, cx, cz, g.rot, ext);
          const glassy = ext && nearGlass(o);
          if (o.kind === 'door') { plain(L, .25, th + .06, glassy ? mats.frame : mats.doorM, cx, head - .12, cz, g.rot); }
          // a doorway read without a swing arc (scans, hand-traced walls) still gets a door: one leaf up to 4.5 ft, a pair up to 9 ft
          let lvs = o.leaves || [];
          if (!lvs.length && o.kind === 'door' && L <= 9.5) {
            const sl = Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]), al = [(o.b[0] - o.a[0]) / sl, (o.b[1] - o.a[1]) / sl];
            let sd = [-al[1], al[0]];
            const mid = [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2], c = bb ? [(bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2] : mid;
            if ((c[0] - mid[0]) * sd[0] + (c[1] - mid[1]) * sd[1] < 0) sd = [-sd[0], -sd[1]];
            lvs = L <= 4.5 ? [{ hinge: o.a, along: al, side: sd, w: sl }] : [{ hinge: o.a, along: al, side: sd, w: sl / 2 }, { hinge: o.b, along: [-al[0], -al[1]], side: sd, w: sl / 2 }];
          }
          for (const lf of lvs) makeDoor(lf, th, glassy, ext);
        } else if (o.kind === 'storefront') {
          const head = clamp(Math.min(Hh, top) - 1.5, 7.5, 10);
          plain(L, .4, th * .6, mats.frame, cx, .2, cz, g.rot); block(th * .6);
          if (top > head) stack(L, head, top, th, cx, cz, g.rot, ext);
          plain(L, head - .4, .12, mats.glass, cx, (head + .4) / 2, cz, g.rot);
          const n = Math.max(1, Math.round(L / 5));
          for (let i = 0; i <= n; i++) plain(.22, head, th * .6, mats.frame, g.ax + g.dx * (L * i / n), head / 2, g.az + g.dz * (L * i / n), g.rot);
          plain(L, .22, th * .6, mats.frame, cx, head, cz, g.rot);
          plain(L, .12, th * .6, mats.frame, cx, 3.5, cz, g.rot);
        } else {
          stack(L, 0, Math.min(SILL, top), th, cx, cz, g.rot, ext); block(th);
          if (top > HEAD) stack(L, HEAD, top, th, cx, cz, g.rot, ext);
          plain(L, Math.min(HEAD, top) - SILL, .12, mats.glass, cx, (SILL + Math.min(HEAD, top)) / 2, cz, g.rot);
          plain(L, .15, th + .1, mats.frame, cx, SILL, cz, g.rot);
          plain(L, .15, th * .6, mats.frame, cx, Math.min(HEAD, top), cz, g.rot);
        }
      }
      if (F) F.build();

      /* ---- the front from the exterior elevations ----
         Pick the plan side the front elevation belongs to (the outside wall with the most glass and doors, about as
         long as the elevation is wide), decide which way round the elevation reads onto it by lining up its glass
         with the plan's openings, then build that side from the elevation: storefront at its sill and head with the
         mullions where they are drawn, glass doors, a tower with its hip metal roof, stone pilasters, canopies. */
      function frontPlan() {
        const fac = spec.fac, E = fac && fac.front;
        if (!E || !bb || m.traced) return null;
        const words = fac.words || {}, top1 = o => { let b = null, v = 0; for (const x in o || {}) if (o[x] > v) { v = o[x]; b = x; } return b; };
        const sides = [
          { a: [bb.x0, bb.y0], b: [bb.x1, bb.y0] }, { a: [bb.x1, bb.y0], b: [bb.x1, bb.y1] },
          { a: [bb.x1, bb.y1], b: [bb.x0, bb.y1] }, { a: [bb.x0, bb.y1], b: [bb.x0, bb.y0] },
        ];
        const onSide = (s, p, tol) => {
          const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], L = Math.hypot(dx, dy);
          return Math.abs((p[0] - s.a[0]) * dy - (p[1] - s.a[1]) * dx) / L < tol;
        };
        const members = s => m.walls.concat(m.openings).filter(o => o.ext && [o.a, o.b].every(p => onSide(s, p, o.t * .6 + 1.5 / k)));
        let side = null, best = -1;
        for (const s of sides) {
          const L = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) * k;
          if (Math.abs(L - E.w) / E.w > .15) continue;
          const mem = members(s);
          const sc = mem.reduce((t, o) => t + (o.kind === 'storefront' ? 3 : o.kind ? 1 : 0) * Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]) * k, 0) + .01;
          if (sc > best) { best = sc; side = Object.assign(s, { L, mem }); }
        }
        if (!side) return null;
        // world frame for this side: u runs along it, n points out of the building
        const A = [X(side.a), Z(side.a)], B = [X(side.b), Z(side.b)], L = side.L;
        const d = [(B[0] - A[0]) / L, (B[1] - A[1]) / L];
        let n = [-d[1], d[0]];
        if ((A[0] - cx0) * n[0] + (A[1] - cz0) * n[1] < 0) n = [-n[0], -n[1]];
        // seen from outside, the viewer's right is (n.z, -n.x); flip u if the side runs the other way
        const rightDot = d[0] * n[1] - d[1] * n[0];
        const flipView = rightDot < 0;
        const s = L / E.w;
        const planOps = side.mem.filter(o => o.kind).map(o => { const u = [o.a, o.b].map(p => ((X(p) - A[0]) * d[0] + (Z(p) - A[1]) * d[1])).sort((p, q) => p - q); return { o, u0: u[0], u1: u[1] }; });
        const toU = (x, mir) => { const v = (flipView !== mir) ? E.w - x : x; return v * s; };
        const fit = mir => { let t = 0; for (const g of E.glass) { const a = [toU(g.x0, mir), toU(g.x1, mir)].sort((p, q) => p - q); for (const p of planOps) t += Math.max(0, Math.min(a[1], p.u1) - Math.max(a[0], p.u0)); } return t; };
        const mir = fit(true) > fit(false) * 1.15;
        const U = x => toU(x, mir), span = (x0, x1) => [U(x0), U(x1)].sort((p, q) => p - q);
        const th = Math.max(.5, median(side.mem.filter(o => !o.kind).map(o => o.t * k)) || .8);
        const W3 = (u, out = 0) => [A[0] + d[0] * u + n[0] * out, A[1] + d[1] * u + n[1] * out];
        const rot = -Math.atan2(d[1], d[0]);
        const owned = new Set(side.mem);
        const tone = c => ({ black: 0x1d1e21, bronze: 0x4a3b2d, white: 0xeeeeea, gray: 0x8d939a, red: 0x8e2b23, green: 0x3d5a40 })[c];
        if (words.copingColor) mats.cap.color.setHex(tone(top1(words.copingColor)) || 0x6d7278);
        const runs = E.glass.map(g => {
          const [u0, u1] = span(g.x0, g.x1);
          // doors: frames standing on the floor inside the run, two to nine feet apart
          return { u0, u1, sill: g.sill > .5 ? clamp(g.sill, 1, 4) : 0, head: clamp(g.head, 6.8, Math.min(extTop - .5, 14)), mull: g.mull.map(U).sort((p, q) => p - q), doors: [] };
        });
        // the elevation's door frames, plus the plan's doors that fall inside a glass run
        for (const g of E.glass) {
          const r = runs[E.glass.indexOf(g)];
          for (const p of planOps) if (p.o.kind === 'door' && p.u1 > r.u0 + .5 && p.u0 < r.u1 - .5) r.doors.push([Math.max(r.u0 + .3, p.u0), Math.min(r.u1 - .3, p.u1)]);
          if (!r.doors.length && g.doorSpans) for (const [a, b] of g.doorSpans) r.doors.push(span(a, b));
          if (!r.doors.length && r.sill === 0 && r.u1 - r.u0 <= 9) r.doors.push([r.u0, r.u1]);
        }
        const towers = E.towers.filter(t => t.peak > extTop + 2).map(t => {
          const pil = E.pilasters.filter(p => p.x1 > t.x0 - 2 && p.x0 < t.x1 + 2);
          const [a, b] = pil.length >= 2 ? [Math.min(...pil.map(p => p.x0)), Math.max(...pil.map(p => p.x1))] : [t.x0 + 1.5, t.x1 - 1.5];
          const [u0, u1] = span(a, b);
          return { u0, u1, eave: clamp(t.eave, extTop + 1, t.peak), peak: t.peak, pitched: t.shape === 'pitched' };
        }).filter(t => t.u1 - t.u0 > 6);
        const depthB = Math.abs((bb.y1 - bb.y0) * d[0] - (bb.x1 - bb.x0) * d[1]) * k || 40;
        const sumParts = [], towerRoofs = [];
        if (runs.length) sumParts.push(`${runs.length} storefront run${runs.length > 1 ? 's' : ''}`);
        if (towers.length) sumParts.push(`tower to ${fmt(Math.max(...towers.map(t => t.peak)))}`);
        if (E.pilasters.length) sumParts.push(`${E.pilasters.length} pilasters`);
        if (E.canopies.length) sumParts.push(`${E.canopies.length} canopies`);

        function build() {
          const mid = (u0, u1) => W3((u0 + u1) / 2);
          const wall = (u0, u1, y0, y1) => { if (u1 - u0 < .05 || y1 - y0 < .05) return; const c = mid(u0, u1); stack(u1 - u0, y0, y1, th, c[0], c[1], rot, true); };
          const blk = (u0, u1) => { const a = W3(u0), b = W3(u1); blockers.push([a[0], a[1], b[0], b[1], th / 2 + .05]); };
          const box = (u0, u1, y0, y1, out0, out1, mt) => { const c = W3((u0 + u1) / 2, (out0 + out1) / 2); const o = plain(u1 - u0, y1 - y0, out1 - out0, mt, c[0], (y0 + y1) / 2, c[1], rot); if (o && mt.map) boxUV(o.geometry, u1 - u0, y1 - y0, out1 - out0, mt.map, y0); return o; };
          const fw = .35; // storefront frame depth
          // solid wall between the glass, the full length plus half a wall past each end so the corners close
          const cuts = runs.map(r => [r.u0, r.u1]).sort((p, q) => p[0] - q[0]);
          let u = -th / 2;
          for (const [a, b] of cuts.concat([[L + th / 2, L + th / 2]])) { if (a > u) { wall(u, a, 0, extTop); blk(u, a); } u = Math.max(u, b); }
          for (const r of runs) {
            const len = r.u1 - r.u0;
            wall(r.u0, r.u1, r.head, extTop);
            // sill wall under the glass, broken at the doors
            let v = r.u0;
            for (const [a, b] of r.doors.slice().sort((p, q) => p[0] - q[0]).concat([[r.u1, r.u1]])) { if (r.sill && a > v) { wall(v, a, 0, r.sill); box(v, a, r.sill - .05, r.sill + .12, -th / 2 - .1, th / 2 + .25, mats.frame); } if (a > v) blk(v, a); v = Math.max(v, b); }
            // glass, frames and mullions
            const gl = (a, b, y0, y1) => { if (b - a > .1 && y1 - y0 > .1) box(a, b, y0, y1, -.05, .05, mats.glass); };
            v = r.u0;
            for (const [a, b] of r.doors.slice().sort((p, q) => p[0] - q[0]).concat([[r.u1, r.u1]])) { gl(v, a, r.sill, r.head); if (b > a) gl(a, b, DOOR_H + .2, r.head); v = Math.max(v, b); }
            box(r.u0, r.u1, r.head - .1, r.head + .15, -fw / 2, fw / 2, mats.frame);
            if (r.sill) box(r.u0, r.u1, r.sill - .1, r.sill + .1, -fw / 2, fw / 2, mats.frame);
            const ms = r.mull.length >= 2 ? r.mull : Array.from({ length: Math.max(1, Math.round(len / 5)) + 1 }, (_, i) => r.u0 + len * i / Math.max(1, Math.round(len / 5)));
            for (const x of ms.concat([r.u0, r.u1])) if (!r.doors.some(([a, b]) => x > a + .3 && x < b - .3)) box(x - .1, x + .1, r.doors.some(([a, b]) => Math.abs(x - a) < .4 || Math.abs(x - b) < .4) ? 0 : r.sill, r.head, -fw / 2, fw / 2, mats.frame);
            // doors: one leaf up to 4 ft, a pair above that; they swing out
            for (const [a, b] of r.doors) {
              box(a, b, DOOR_H, DOOR_H + .2, -fw / 2, fw / 2, mats.frame);
              const toSheet = p => [p[0] / k + W / 2, p[1] / k + H / 2];
              const al = d, sd = n;
              const w = b - a, sh = q => toSheet(W3(q));
              const lv = w <= 4.2 ? [{ hinge: sh(a), along: al, side: sd, w: w / k }] : [{ hinge: sh(a), along: al, side: sd, w: w / 2 / k }, { hinge: sh(b), along: [-al[0], -al[1]], side: sd, w: w / 2 / k }];
              for (const lf of lv) makeDoor(lf, th, true, true);
            }
          }
          // pilasters: stone base, wall finish above, capped
          for (const p of E.pilasters) {
            const [u0, u1] = span(p.x0, p.x1), t = Math.min(p.top, Math.max(extTop, ...towers.map(tw => tw.eave)) + .5);
            const out1 = th / 2 + 1.1;
            if (mats.wain) { box(u0, u1, 0, spec.wainscot.height + .5, -th / 2, out1 + .08, mats.wain); box(u0, u1, spec.wainscot.height + .5, t, -th / 2, out1, mats.ext); }
            else box(u0, u1, 0, t, -th / 2, out1, mats.ext);
            box(u0 - .1, u1 + .1, t, t + .35, -th / 2, out1 + .15, mats.cap);
          }
          // towers: wood-look panel walls from the parapet up to the eave, a hip standing-seam roof over them
          const wood = words.accent ? sm({ map: TEX.woodpanel('#9a6a43'), roughness: .8 }) : mats.ext;
          const roofCol = words.roofColor ? (words.roofColor.black ? 'black' : top1(words.roofColor)) : 'charcoal';
          const seam = sm({ map: TEX.seam(PAL[roofCol] || PAL.charcoal), roughness: .4, metalness: .5, side: THREE.DoubleSide });
          for (const t of towers) {
            const D = clamp((t.u1 - t.u0) * .6, 8, Math.max(8, depthB * .45));
            const glassHead = Math.max(0, ...runs.filter(r => r.u1 > t.u0 && r.u0 < t.u1).map(r => r.head));
            const y0 = glassHead ? Math.min(extTop, glassHead + 1.2) : extTop - 2;
            const out = th / 2 + .3;
            box(t.u0, t.u1, y0, t.eave, out - .4, out, wood);                         // front face
            box(t.u0, t.u1, extTop - 2, t.eave, -D, -D + .4, wood);                   // back
            for (const e of [t.u0, t.u1 - .4]) box(e, e + .4, extTop - 2, t.eave, -D, out, wood); // sides
            // fascia band round the top
            box(t.u0 - .2, t.u1 + .2, t.eave - .1, t.eave + .5, out, out + .2, mats.cap); box(t.u0 - .2, t.u1 + .2, t.eave - .1, t.eave + .5, -D - .2, -D, mats.cap);
            box(t.u0 - .2, t.u0, t.eave - .1, t.eave + .5, -D - .2, out + .2, mats.cap); box(t.u1, t.u1 + .2, t.eave - .1, t.eave + .5, -D - .2, out + .2, mats.cap);
            const hr = hipRoof(t.u1 - t.u0 + 3, D + out + 3, t.eave + .4, t.pitched ? t.peak : t.eave + .6, seam);
            const hc = W3((t.u0 + t.u1) / 2, (out - D) / 2);
            hr.position.set(hc[0], 0, hc[1]); hr.rotation.y = rot; towerRoofs.push(hr);
            // a lit sign panel on the tower face
            if (words.sign) { const sw = (t.u1 - t.u0) * .6, c = (t.u0 + t.u1) / 2, sy = (y0 + t.eave) / 2; box(c - sw / 2, c + sw / 2, sy - 1.6, sy + 1.6, out, out + .5, sm({ color: 0x1b2a3a, emissive: 0x2b6cb0, emissiveIntensity: .35, roughness: .4 })); }
          }
          // a sloped metal roof band along the top of the front wall, between the towers
          if (E.band && words.towerRoof) {
            const rise = clamp(E.band.y1 - extTop, 1, 5), run = Math.max(1.5, rise * .6);
            const slope = Math.hypot(rise, run), ang = Math.atan2(rise, run);
            let u3 = -th / 2;
            const gaps = towers.map(t => [t.u0 - .2, t.u1 + .2]).sort((p, q) => p[0] - q[0]).concat([[L + th / 2, L + th / 2]]);
            for (const [a, b] of gaps) {
              if (a - u3 > 1) {
                const c = W3((u3 + a) / 2, th / 2 + .4 - run / 2);
                const band = new THREE.Mesh(new THREE.BoxGeometry(a - u3, .15, slope), seam);
                band.position.set(c[0], extTop + rise / 2, c[1]);
                band.rotation.order = 'YXZ'; band.rotation.y = rot;
                // tip it so the low edge is out front and the high edge sits back over the roof
                const sgn = ((n[0] * Math.sin(rot)) + (n[1] * Math.cos(rot))) > 0 ? 1 : -1;
                band.rotation.x = sgn * ang;
                boxUV(band.geometry, a - u3, .15, slope, seam.map, 0);
                wallGroup.add(band);
              }
              u3 = Math.max(u3, b);
            }
          }
          // canopies: black aluminum, about four feet out, hung on rods
          const canMat = sm({ color: tone(top1(words.canopyColor)) || 0x1d1e21, roughness: .45, metalness: .55 });
          for (const c of E.canopies) {
            const [u0, u1] = span(c.x0, c.x1), y = clamp(c.y, 7.5, extTop - 1), t = clamp(c.top - c.y, .5, 1.5);
            box(u0, u1, y, y + t, th / 2, th / 2 + 4, canMat);
            for (const x of [u0 + .6, u1 - .6]) {
              const a = W3(x, th / 2 + 3.8), rodTop = y + t + 3.5, len = Math.hypot(3.8, rodTop - y - t);
              const rod = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, len, 6), canMat);
              const b = W3(x, th / 2);
              rod.position.set((a[0] + b[0]) / 2, (y + t + rodTop) / 2, (a[1] + b[1]) / 2);
              rod.lookAt(b[0], rodTop, b[1]); rod.rotateX(Math.PI / 2);
              wallGroup.add(rod);
            }
          }
          // wall lights on the solid stretches
          if (words.lights) {
            const lamp = sm({ color: 0x222326, roughness: .5, metalness: .5 }), glow = sm({ color: 0xfff3d6, emissive: 0xffe2a8, emissiveIntensity: .8 });
            let u2 = -th / 2;
            for (const [a, b] of cuts.concat([[L, L]])) {
              if (a - u2 > 6 && !E.pilasters.some(p => { const [p0, p1] = span(p.x0, p.x1); return p1 > u2 && p0 < a; })) {
                const c = (u2 + a) / 2;
                box(c - .3, c + .3, 11.5, 12.2, th / 2, th / 2 + 1.2, lamp); box(c - .25, c + .25, 11.4, 11.5, th / 2 + .5, th / 2 + 1.15, glow);
              }
              u2 = Math.max(u2, b);
            }
          }
        }
        scene.userData.front = { p: W3(L / 2), n, L };
        return { owns: o => owned.has(o), build, roofs: towerRoofs, summary: sumParts.join(", ") };
      }
      /* a hip roof over a box in the front's u/out frame (used for towers) */
      function hipRoof(wu, wo, eave, peak, mt) {
        // centered on the origin; the caller places and turns it
        const hu = wu / 2, ho = wo / 2, r = Math.min(hu, ho);
        const P = (a, y, b) => [a, y, b];
        const ridge = Math.max(0, hu - r);
        const c = [[-hu, -ho], [hu, -ho], [hu, ho], [-hu, ho]];
        const R1 = P(-ridge, peak, 0), R2 = P(ridge, peak, 0);
        const faces = [[P(c[0][0], eave, c[0][1]), P(c[1][0], eave, c[1][1]), R2, R1], [P(c[2][0], eave, c[2][1]), P(c[3][0], eave, c[3][1]), R1, R2], [P(c[1][0], eave, c[1][1]), P(c[2][0], eave, c[2][1]), R2], [P(c[3][0], eave, c[3][1]), P(c[0][0], eave, c[0][1]), R1]];
        const pos = [], uv = [], tw = mt.map ? mt.map.userData.w : 4;
        for (const f of faces) for (const tri of (f.length === 4 ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 2]])) for (const i of tri) { pos.push(...f[i]); uv.push((f[i][0] + f[i][2]) / tw, f[i][1] / tw); }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.computeVertexNormals();
        return new THREE.Mesh(geo, mt);
      }
      function makeDoor(lf, th, glassy, ext) {
        const w = Math.max(1.5, lf.w * k), dh = Math.min(DOOR_H, Hh) - .05;
        const hx = X(lf.hinge) + lf.side[0] * th / 2, hz = Z(lf.hinge) + lf.side[1] * th / 2;
        const pivot = new THREE.Group(); pivot.position.set(hx, 0, hz); wallGroup.add(pivot);
        const parts = [];
        const add = (geo, mt, x, y, z) => { const o = new THREE.Mesh(geo, mt); o.position.set(x, y, z); pivot.add(o); parts.push(o); return o; };
        if (glassy) {
          add(new THREE.BoxGeometry(w, dh, .14), mats.glass, w / 2, dh / 2, 0);
          for (const [bw, bh, x, y] of [[w, .35, w / 2, dh - .18], [w, .8, w / 2, .4], [.2, dh, .1, dh / 2], [.2, dh, w - .1, dh / 2]]) add(new THREE.BoxGeometry(bw, bh, .18), mats.frame, x, y, 0);
          add(new THREE.BoxGeometry(.08, 2.2, .1), mats.knob, w - .45, 3.6, .2); add(new THREE.BoxGeometry(.08, 2.2, .1), mats.knob, w - .45, 3.6, -.2);
        } else {
          add(new THREE.BoxGeometry(w, dh, .15), ext ? mats.doorM : mats.door, w / 2, dh / 2, 0);
          for (const sz of [-1, 1]) add(new THREE.CylinderGeometry(.09, .09, .14, 12), mats.knob, w - .3, 3.5, sz * .13).rotation.x = Math.PI / 2;
        }
        const d = { pivot, parts, al: lf.along, sd: lf.side, theta: 0, target: 0, w, hx, hz };
        parts.forEach(p => { p.userData.door = d; doorMeshes.push(p); });
        doorAngle(d);
        doors.push(d);
      }

      /* inside the building: grid cells boxed in by walls on all four sides */
      const cell = 2;
      cells = [];
      if (bb) {
        const minX = X([bb.x0, 0]) - 1, maxX = X([bb.x1, 0]) + 1, minZ = Z([0, bb.y0]) - 1, maxZ = Z([0, bb.y1]) + 1;
        // distance along a ray to the nearest wall line (Infinity when it gets out)
        const reach = (x, z, dx, dz) => {
          let best = Infinity;
          for (const [x1, z1, x2, z2] of shell) {
            const ex = x2 - x1, ez = z2 - z1, den = dx * ez - dz * ex; if (Math.abs(den) < 1e-9) continue;
            const t = ((x1 - x) * ez - (z1 - z) * ex) / den, u = ((x1 - x) * dz - (z1 - z) * dx) / den;
            if (t > 0 && u >= -.02 && u <= 1.02 && t < best) best = t;
          }
          return best;
        };
        const h = cell / 2, snap = d => d < cell * 1.5 ? d : h; // reach the wall line when it is close, else stop at the cell edge
        for (let z = minZ + h; z < maxZ; z += cell) {
          let run = null, last = 0;
          for (let x = minX + h; x < maxX + cell; x += cell) {
            // boxed in on at least three sides, so one wall the drawing missed does not leave a hole in the roof
            const inside = x < maxX && [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dz]) => reach(x, z, dx, dz) < Infinity).length >= 3;
            if (inside && !run) run = { x0: x - snap(reach(x, z, -1, 0)), z };
            if (inside) last = x;
            if (!inside && run) {
              // trim each strip to the wall lines so floors and roofs stop inside the walls
              run.x1 = last + snap(reach(last, z, 1, 0));
              const mx = (run.x0 + run.x1) / 2;
              run.z0 = z - snap(reach(mx, z, 0, -1)); run.z1 = z + snap(reach(mx, z, 0, 1));
              delete run.z; cells.push(run); run = null;
            }
          }
        }
      }
      const area = cells.reduce((s, c) => s + (c.x1 - c.x0) * (c.z1 - c.z0), 0);
      const quads = (y, t, down) => {
        const pos = [], uv = [], idx = [];
        const tw = t ? t.userData.w : 1, th = t ? t.userData.h : 1;
        for (const c of cells) {
          const i = pos.length / 3;
          pos.push(c.x0, y, c.z0, c.x1, y, c.z0, c.x1, y, c.z1, c.x0, y, c.z1);
          uv.push(c.x0 / tw, -c.z0 / th, c.x1 / tw, -c.z0 / th, c.x1 / tw, -c.z1 / th, c.x0 / tw, -c.z1 / th);
          if (down) idx.push(i, i + 1, i + 2, i, i + 2, i + 3); else idx.push(i, i + 2, i + 1, i, i + 3, i + 2);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setIndex(idx); geo.computeVertexNormals();
        return geo;
      };

      /* floor finish, ground, ceiling with light fixtures, roof */
      if (cells.length) {
        const ft = TEX[spec.floor] ? TEX[spec.floor]() : TEX.vct();
        insideFloor = new THREE.Group(); insideFloor.name = 'walkable';
        insideFloor.add(new THREE.Mesh(quads(.04, ft, false), sm({ map: ft, roughness: spec.floor === 'epoxy' || spec.floor === 'porcelain' ? .35 : .8 })));
        scene.add(insideFloor);
      }
      if (bb) {
        const minX = X([bb.x0, 0]), maxX = X([bb.x1, 0]), minZ = Z([0, bb.y0]), maxZ = Z([0, bb.y1]);
        bbox = { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, size: Math.max(maxX - minX, maxZ - minZ, 20) };
      } else bbox = { cx: 0, cz: 0, size: 40, minX: -20, maxX: 20, minZ: -20, maxZ: 20 };

      /* ---- inside, room by room ----
         Room names on the plan (KITCHEN, RESTROOM, COOLER, SALES, OFFICE ...) are flood-filled out to the walls on a
         half-foot grid. Each room gets the floor that room type usually has, and its walls the usual finish: FRP in
         kitchens, a tile wainscot in restrooms, insulated metal panel in coolers. Every inside wall face gets a
         rubber cove base; outside doors get exit signs; the ceiling gets supply diffusers. */
      function interior() {
        const G = .5, gx0 = bbox.minX - 1, gz0 = bbox.minZ - 1;
        const gw = Math.ceil((bbox.maxX - bbox.minX + 2) / G), gh = Math.ceil((bbox.maxZ - bbox.minZ + 2) / G);
        const bar = new Uint8Array(gw * gh), reg = new Int32Array(gw * gh).fill(-1);
        const cellOf = (x, z) => { const i = Math.floor((x - gx0) / G), j = Math.floor((z - gz0) / G); return i < 0 || j < 0 || i >= gw || j >= gh ? -1 : j * gw + i; };
        // walls and every opening are room edges (a doorway separates two rooms)
        for (const o of m.walls.concat(m.openings)) {
          const ax = X(o.a), az = Z(o.a), bx = X(o.b), bz = Z(o.b), half = Math.max(o.t * k / 2, G * .6);
          const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez || 1;
          const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - half - gx0) / G)), i1 = Math.min(gw - 1, Math.ceil((Math.max(ax, bx) + half - gx0) / G));
          const j0 = Math.max(0, Math.floor((Math.min(az, bz) - half - gz0) / G)), j1 = Math.min(gh - 1, Math.ceil((Math.max(az, bz) + half - gz0) / G));
          for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
            const x = gx0 + (i + .5) * G, z = gz0 + (j + .5) * G, u = clamp(((x - ax) * ex + (z - az) * ez) / L2, 0, 1);
            if (Math.hypot(x - ax - u * ex, z - az - u * ez) <= half) bar[j * gw + i] = 1;
          }
        }
        // close gaps up to about a door's width (doorways the drawing left open, walls that stop just short of each
        // other) so each room is sealed: grow the walls by 1.5 ft, then shrink them back
        const R = 3, maxf = (src, grow) => {
          const tmp = new Uint8Array(src.length), out = new Uint8Array(src.length);
          for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { let v = grow ? 0 : 1; for (let d = -R; d <= R; d++) { const ii = i + d; const s = ii < 0 || ii >= gw ? (grow ? 0 : 1) : src[j * gw + ii]; if (grow ? s : !s) { v = grow ? 1 : 0; break; } } tmp[j * gw + i] = v; }
          for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { let v = grow ? 0 : 1; for (let d = -R; d <= R; d++) { const jj = j + d; const s = jj < 0 || jj >= gh ? (grow ? 0 : 1) : tmp[jj * gw + i]; if (grow ? s : !s) { v = grow ? 1 : 0; break; } } out[j * gw + i] = v; }
          return out;
        };
        const closed = maxf(maxf(bar, true), false);
        for (let i = 0; i < bar.length; i++) if (closed[i]) bar[i] = 1;
        const kinds = [];
        const area = cells.reduce((s, c) => s + (c.x1 - c.x0) * (c.z1 - c.z0), 0);
        for (const r of m.rooms) {
          const start = cellOf(X([r.x, 0]), Z([0, r.y]));
          if (start < 0 || bar[start]) continue;
          if (reg[start] >= 0) continue; // already filled from another label: the first one stands
          const id = kinds.length, q = [start], got = [start];
          reg[start] = id; let escaped = false;
          while (q.length) {
            const c = q.pop(), i = c % gw, j = (c - i) / gw;
            if (i === 0 || j === 0 || i === gw - 1 || j === gh - 1) escaped = true;
            for (const n of [c - 1, c + 1, c - gw, c + gw]) if (n >= 0 && n < bar.length && !bar[n] && reg[n] < 0) { reg[n] = id; q.push(n); got.push(n); }
          }
          // ran outside the building, or swallowed most of it through a gap: not a room
          const MAXA = { restroom: 450, cold: 1800, office: 700, utility: 500, storage: 2500, kitchen: 3500, hall: 1500 }, sf = got.length * G * G;
          (scene.userData.rooms = scene.userData.rooms || []).push({ name: r.name, kind: r.kind, sf: Math.round(sf), at: [Math.round(X([r.x, 0]) - bbox.minX), Math.round(Z([0, r.y]) - bbox.minZ)], kept: !(escaped || (r.kind !== 'sales' && (sf > area * .4 || sf > (MAXA[r.kind] || 1e9)))) });
          if (escaped || (r.kind !== 'sales' && (sf > area * .4 || sf > (MAXA[r.kind] || 1e9)))) { for (const c of got) reg[c] = -2; kinds.push(null); continue; }
          kinds.push(r.kind);
        }
        const kindAt = (x, z) => { const c = cellOf(x, z); return c >= 0 && reg[c] >= 0 ? kinds[reg[c]] : null; };
        // floors: the room's finish laid over the main floor, reaching into the wall line so no strip shows
        const FLOOR = { kitchen: 'quarry', restroom: 'porcelain', cold: 'diamond', sales: null, office: 'vct', storage: 'concrete', utility: 'concrete', hall: null };
        const byMat = {};
        for (let j = 0; j < gh; j++) {
          let run = null;
          for (let i = 0; i <= gw; i++) {
            let kd = null;
            if (i < gw) {
              const c = j * gw + i;
              kd = reg[c] >= 0 ? kinds[reg[c]] : null;
              if (!kd && bar[c]) { // a wall cell takes the room next to it
                for (const n of [c - 1, c + 1, c - gw, c + gw]) if (n >= 0 && n < reg.length && reg[n] >= 0 && kinds[reg[n]]) { kd = kinds[reg[n]]; break; }
              }
            }
            const mt = kd && FLOOR[kd] && FLOOR[kd] !== spec.floor ? FLOOR[kd] : null;
            if (run && run.mt !== mt) { (byMat[run.mt] = byMat[run.mt] || []).push({ x0: gx0 + run.i0 * G, x1: gx0 + i * G, z0: gz0 + j * G, z1: gz0 + (j + 1) * G }); run = null; }
            if (mt && !run) run = { mt, i0: i };
          }
        }
        for (const mt in byMat) {
          const t = TEX[mt](), saved = cells;
          cells = byMat[mt];
          const mesh = new THREE.Mesh(quads(.055, t, false), sm({ map: t, roughness: mt === 'diamond' ? .35 : .75, metalness: mt === 'diamond' ? .6 : 0, polygonOffset: true, polygonOffsetFactor: -1 }));
          cells = saved;
          insideFloor.add(mesh);
        }
        // wall finishes and cove base, face by face
        const WALL = {
          kitchen: { tex: 'frp', h: () => inTop, c: '#f4f3ee' },
          restroom: { tex: 'walltile', h: () => 4, c: '#e9eaea' },
          cold: { tex: 'metal', h: () => Math.min(inTop, 9), c: '#e8eaeb' },
        };
        const wmat = {};
        for (const k2 in WALL) { const t = TEX[WALL[k2].tex](WALL[k2].c); wmat[k2] = sm({ map: t, roughness: k2 === 'restroom' ? .3 : .55 }); }
        const cove = sm({ color: 0x2e3135, roughness: .8 });
        for (const w of m.walls) {
          const g = along(w.a, w.b), th = Math.max(.25, w.t * k); if (g.L < .6) continue;
          const nx = -g.dz, nz = g.dx;
          for (const sd of [1, -1]) {
            // walk the face in half-foot steps; group steps by what is on that side
            let run = null;
            const flush = end => {
              if (!run || !run.inside) { run = null; return; }
              const s0 = run.s0, L = end - s0; if (L < .3) { run = null; return; }
              const mid = s0 + L / 2, off = th / 2 + .03;
              const cx = g.ax + g.dx * mid + nx * sd * off, cz = g.az + g.dz * mid + nz * sd * off;
              plain(L, .33, .05, cove, cx, .165, cz, g.rot);
              const f = WALL[run.kind];
              if (f) { const hh = f.h(); const o = plain(L, hh - .33, .04, wmat[run.kind], cx, .33 + (hh - .33) / 2, cz, g.rot); if (o) boxUV(o.geometry, L, hh - .33, .04, wmat[run.kind].map, .33); }
              run = null;
            };
            for (let s = 0; s <= g.L + 1e-6; s += .5) {
              const px = g.ax + g.dx * s + nx * sd * (th / 2 + .45), pz = g.az + g.dz * s + nz * sd * (th / 2 + .45);
              const inside = indoors(px, pz), kind = inside ? kindAt(px, pz) || 'plain' : null;
              if (!run || run.kind !== kind) { flush(s); run = { s0: s, kind, inside }; }
            }
            flush(g.L);
          }
        }
        // exit signs over the outside doors, on the inside
        const exitM = sm({ color: 0xb3261e, emissive: 0xff2a1a, emissiveIntensity: .6, roughness: .4 });
        for (const o of m.openings) {
          if (!o.ext || o.kind !== 'door') continue;
          const g = along(o.a, o.b), th = Math.max(.25, o.t * k), mid = g.L / 2;
          let nx = -g.dz, nz = g.dx;
          const px = g.ax + g.dx * mid, pz = g.az + g.dz * mid;
          if (!indoors(px + nx * (th / 2 + .6), pz + nz * (th / 2 + .6))) { nx = -nx; nz = -nz; }
          plain(1.1, .55, .2, exitM, px + nx * (th / 2 + .15), Math.min(inTop - .4, DOOR_H + .6), pz + nz * (th / 2 + .15), g.rot);
        }
        // supply diffusers between the light fixtures
        if (spec.ceiling !== 'open') {
          const spots = [];
          for (const c of cells) for (let x = Math.ceil(c.x0 / 12) * 12 + 6; x < c.x1 - 2; x += 12) { const z = (c.z0 + c.z1) / 2; if (Math.round(z / 2) % 6 === 3) spots.push([x, z]); }
          if (spots.length) {
            const inst = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2), sm({ map: TEX.diffuser(), roughness: .6 }), spots.length), mtx = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
            spots.forEach(([x, z], i) => { mtx.compose(new THREE.Vector3(x, Hh - .035, z), q, new THREE.Vector3(1, 1, 1)); inst.setMatrixAt(i, mtx); });
            ceiling.add(inst);
          }
        }
        m.roomsUsed = kinds.filter(Boolean);
      }
      const gs = bbox.size * 8, gt = TEX.grass(), at = TEX.asphalt();
      const gGeo = new THREE.PlaneGeometry(gs, gs); gGeo.attributes.uv.array.forEach((v, i, a) => { a[i] = v * gs / 20; });
      ground = new THREE.Mesh(gGeo, sm({ map: gt, roughness: 1 })); ground.rotation.x = -Math.PI / 2; ground.position.set(bbox.cx, -.06, bbox.cz); ground.name = 'walkable'; scene.add(ground);
      const aw = bbox.maxX - bbox.minX + 60, ad = bbox.maxZ - bbox.minZ + 60;
      const aGeo = new THREE.PlaneGeometry(aw, ad); { const a = aGeo.attributes.uv.array; for (let i = 0; i < a.length; i += 2) { a[i] *= aw / 12; a[i + 1] *= ad / 12; } }
      apron = new THREE.Mesh(aGeo, sm({ map: at, roughness: .95 })); apron.rotation.x = -Math.PI / 2; apron.position.set(bbox.cx, -.02, bbox.cz); apron.name = 'walkable'; scene.add(apron);

      ceiling = new THREE.Group(); scene.add(ceiling);
      if (cells.length && spec.ceiling !== 'open') {
        const ct = spec.ceiling === 'act' ? TEX.act() : null;
        ceiling.add(new THREE.Mesh(quads(Hh, ct, true), sm(ct ? { map: ct, roughness: 1, side: THREE.DoubleSide } : { color: 0xf6f6f3, roughness: 1, side: THREE.DoubleSide })));
        // 2x4 light fixtures about every 8 by 10 feet
        const lightMat = new THREE.MeshBasicMaterial({ color: 0xfdfdf6 }), lg = new THREE.PlaneGeometry(2, 4);
        const spots = [];
        for (const c of cells) for (let x = Math.ceil(c.x0 / 8) * 8 + 4; x < c.x1 - 1; x += 8) { const z = (c.z0 + c.z1) / 2; if (Math.round(z / 2) % 5 === 0) spots.push([x, z]); }
        if (spots.length) {
          const inst = new THREE.InstancedMesh(lg, lightMat, spots.length), mtx = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
          spots.forEach(([x, z], i) => { mtx.compose(new THREE.Vector3(x, Hh - .03, z), q, new THREE.Vector3(1, 1, 1)); inst.setMatrixAt(i, mtx); });
          ceiling.add(inst);
        }
      }
      ceiling.visible = root.querySelector('#m3Ceil').checked;

      if (bb && cells.length) interior();
      roof = new THREE.Group(); scene.add(roof);
      if (F) F.roofs.forEach(r => roof.add(r));
      if (!pitched && cells.length) {
        const rt = spec.roof.mat === 'metal' ? TEX.seam(PAL.gray) : TEX.membrane();
        roof.add(new THREE.Mesh(quads(deck, rt, false), sm({ map: rt, roughness: .9 })));
        roof.add(new THREE.Mesh(quads(deck - .05, null, true), sm({ color: spec.ceiling === 'open' ? 0x50555c : 0x8a8f96, roughness: 1 })));
        // rooftop units, about one per 2,500 square feet, kept off the edges
        const r = rnd(Math.round(area) + 7), unit = sm({ color: 0xc7cbcf, roughness: .6, metalness: .3 }), fan = sm({ color: 0x3a3f45, roughness: .6 });
        const ok = cells.filter(c => c.x1 - c.x0 > 16);
        for (let i = 0; i < Math.min(12, Math.max(1, Math.round(area / 2500))) && ok.length; i++) {
          const c = ok[Math.floor(r() * ok.length)], x = c.x0 + 6 + r() * (c.x1 - c.x0 - 12), z = (c.z0 + c.z1) / 2;
          const u = new THREE.Mesh(new THREE.BoxGeometry(8, 3.5, 5), unit); u.position.set(x, deck + 1.75, z); roof.add(u);
          const f = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, .2, 18), fan); f.position.set(x + 2, deck + 3.6, z); roof.add(f);
        }
      } else if (pitched && bb) {
        pitchedRoof(spec, plate);
      }
      roof.visible = root.querySelector('#m3Roof').checked;

      function pitchedRoof(spec, plate) {
        const o = 1.5, x0 = bbox.minX - o, x1 = bbox.maxX + o, z0 = bbox.minZ - o, z1 = bbox.maxZ + o;
        const alongX = x1 - x0 >= z1 - z0, half = (alongX ? z1 - z0 : x1 - x0) / 2;
        let rise = spec.roof.pitch / 12 * half;
        if (h0.ridge && h0.ridge > plate) rise = clamp(h0.ridge - plate, rise * .5, rise * 1.6);
        const top = plate + rise, eave = plate - o * spec.roof.pitch / 12;
        const tex = spec.roof.mat === 'shingle' ? TEX.shingle(PAL[spec.roof.color] || PAL.charcoal) : TEX.seam(PAL[spec.roof.color] || PAL.gray);
        const rm = sm({ map: tex, roughness: spec.roof.mat === 'shingle' ? .95 : .45, metalness: spec.roof.mat === 'metal' ? .4 : 0, side: THREE.DoubleSide });
        const hip = spec.roof.type === 'hip';
        // work in a frame where the ridge runs along u; map back to x/z at the end
        const U0 = alongX ? x0 : z0, U1 = alongX ? x1 : z1, V0 = alongX ? z0 : x0, V1 = alongX ? z1 : x1, Vm = (V0 + V1) / 2;
        const inset = hip ? Math.min(half, (U1 - U0) / 2 - .1) : 0;
        const P = (u, y, v) => alongX ? [u, y, v] : [v, y, u];
        const faces = [
          [P(U0, eave, V0), P(U1, eave, V0), P(U1 - inset, top, Vm), P(U0 + inset, top, Vm)],
          [P(U1, eave, V1), P(U0, eave, V1), P(U0 + inset, top, Vm), P(U1 - inset, top, Vm)],
        ];
        if (hip) faces.push([P(U0, eave, V1), P(U0, eave, V0), P(U0 + inset, top, Vm)], [P(U1, eave, V0), P(U1, eave, V1), P(U1 - inset, top, Vm)]);
        const pos = [], uv = [], slope = Math.hypot(half, rise) / half;
        const tw = tex.userData.w, th = tex.userData.h;
        for (const f of faces) {
          const tri = f.length === 3 ? [[0, 1, 2]] : [[0, 1, 2], [0, 2, 3]];
          for (const t of tri) for (const i of t) { const [x, y, z] = f[i]; pos.push(x, y, z); const u = alongX ? x : z, v = Math.abs((alongX ? z : x) - Vm) * slope; uv.push(u / tw, v / th); }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.computeVertexNormals();
        roof.add(new THREE.Mesh(geo, rm));
        // gable ends in the wall finish, fascia under the eaves
        if (!hip) for (const u of [U0 + o, U1 - o]) {
          const gp = [P(u, plate, V0 + o), P(u, plate, V1 - o), P(u, top - .2, Vm)].flat();
          const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
          const gu = [0, plate, (V1 - V0 - 2 * o), plate, (V1 - V0 - 2 * o) / 2, top]; gg.setAttribute('uv', new THREE.Float32BufferAttribute(gu.map((v, i) => i % 2 ? v / (mats.ext.map ? mats.ext.map.userData.h : 1) : v / (mats.ext.map ? mats.ext.map.userData.w : 1)), 2));
          gg.computeVertexNormals();
          roof.add(new THREE.Mesh(gg, Object.assign(mats.ext.clone(), { side: THREE.DoubleSide })));
        }
        const fas = sm({ color: 0xeeeeea, roughness: .6 });
        for (const [a, b] of [[P(U0, eave, V0), P(U1, eave, V0)], [P(U0, eave, V1), P(U1, eave, V1)]]) { const L = Math.hypot(b[0] - a[0], b[2] - a[2]); const f = new THREE.Mesh(new THREE.BoxGeometry(L, .7, .15), fas); f.position.set((a[0] + b[0]) / 2, eave - .2, (a[2] + b[2]) / 2); f.rotation.y = alongX ? 0 : Math.PI / 2; roof.add(f); }
        // a ceiling under the attic so the roof framing isn't open to the sky inside
        if (cells.length) roof.add(new THREE.Mesh(quads(plate, null, true), sm({ color: 0xd9d6cf, roughness: 1, side: THREE.DoubleSide })));
      }

      furnish(m, X, Z, k, mats);
      startAt = entrance(m, X, Z);
    }
    function doorAngle(d) {
      const c = Math.cos(d.theta), s = Math.sin(d.theta);
      const ux = d.al[0] * c + d.sd[0] * s, uz = d.al[1] * c + d.sd[1] * s;
      d.pivot.rotation.y = -Math.atan2(uz, ux);
      d.ux = ux; d.uz = uz;
    }

    /* walk mode starts just inside the front door */
    function entrance(m, X, Z) {
      const len = o => Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]);
      const ext = m.openings.filter(o => o.ext && (o.kind === 'door' || o.kind === 'storefront' || o.kind === 'open'));
      if (!ext.length) return null;
      // the customer entrance: a door in the storefront glass, else the widest outside door
      const mid = o => [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2];
      const glass = ext.filter(o => o.kind === 'storefront');
      const score = o => len(o) + (glass.some(g => Math.hypot(mid(g)[0] - mid(o)[0], mid(g)[1] - mid(o)[1]) < (len(g) / 2 + 12 * len(o) / 3)) ? 1e6 : 0);
      const doors = ext.filter(o => o.kind === 'door' || o.kind === 'open').sort((p, q) => score(q) - score(p));
      const o = doors[0] || ext.sort((p, q) => len(q) - len(p))[0];
      const mx = (X(o.a) + X(o.b)) / 2, mz = (Z(o.a) + Z(o.b)) / 2;
      let nx = -(Z(o.b) - Z(o.a)), nz = X(o.b) - X(o.a); const n = Math.hypot(nx, nz) || 1; nx /= n; nz /= n;
      if ((bbox.cx - mx) * nx + (bbox.cz - mz) * nz < 0) { nx = -nx; nz = -nz; }
      return { x: mx + nx * 5, z: mz + nz * 5, yaw: Math.atan2(-nx, -nz) };
    }

    /* ---- look-alike equipment and furnishings ---- */
    function furnish(m, X, Z, k, mats) {
      const mat = (c, r = .7, mt = 0, extra = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: r, metalness: mt }, extra));
      const M = {
        steel: mat(0xc9ced4, .35, .6), steelD: mat(0x7d848c, .4, .6), black: mat(0x24272b, .6, .2), white: mat(0xf4f4f2, .4),
        panel: mat(0xe9ebec, .6), wood: mat(0x9b7653, .7), woodD: mat(0x5e4330, .7), lam: mat(0x3f4a56, .5), top: mat(0xd8d2c6, .35),
        red: mat(0xb8312f, .6), glow: mat(0xeaf6ff, .3, 0, { emissive: 0xbfe3ff, emissiveIntensity: .45 }),
        seat: mat(0x2f3b48, .8), ice: mat(0x3f8fd6, .5), grey: mat(0xa9afb6, .7), screen: mat(0x0f2a3d, .2, 0, { emissive: 0x16425f, emissiveIntensity: .5 }),
      };
      const products = [];
      const PCOL = [0xd94a38, 0xf2b134, 0x2f8f5b, 0x2b6cb0, 0xe0e0e0, 0x7d4fa0, 0xe2762b, 0x1c9aa6, 0xc23a6b, 0x8fae3a].map(c => new THREE.Color(c));
      for (const it of m.items) {
        const g = new THREE.Group();
        const r1 = rnd(Math.abs(Math.round(it.cx * 7 + it.cy * 13)) % 2147483646 + 1);
        let w = it.w * k, d = it.d * k;
        const add = (geo, mt, x, y, z) => { const o = new THREE.Mesh(geo, mt); o.position.set(x, y, z); g.add(o); return o; };
        const B = (bw, bh, bd, mt, x, y, z) => add(new THREE.BoxGeometry(Math.max(.02, bw), Math.max(.02, bh), Math.max(.02, bd)), mt, x, y + bh / 2, z);
        const C = (r, h, mt, x, y, z, seg = 20) => add(new THREE.CylinderGeometry(r, r, h, seg), mt, x, y + h / 2, z);
        // rows of colorful product on shelves, one face (+z) or both faces
        const shelves = (sw, sd, sh, n, both) => {
          for (let i = 0; i < n; i++) {
            const y = .5 + i * (sh - 1) / Math.max(1, n - 1);
            for (const sgn of both ? [-1, 1] : [1]) {
              const dd = both ? sd / 2 - .15 : sd - .25, dz = both ? sgn * sd / 4 : .05;
              B(sw, .05, dd + .1, M.steelD, 0, y - .05, dz);
              let x = -sw / 2 + .05;
              while (x < sw / 2 - .2) {
                const pw = Math.min(sw / 2 - .05 - x, .22 + r1() * .4), ph = Math.min(.25 + r1() * .4, (sh - 1) / Math.max(1, n - 1) - .15);
                products.push({ g, x: x + pw / 2, y: y + ph / 2, z: dz, w: pw - .03, h: ph, d: dd * (.6 + r1() * .3), c: PCOL[Math.floor(r1() * PCOL.length)] });
                x += pw;
              }
            }
          }
        };
        let block = true, wall = false;
        switch (it.kind) {
          case 'column': { const s = clamp(Math.max(w, d), .6, 3); w = d = s; B(s, Hh, s, mats.col, 0, 0, 0); g.userData.structure = true; break; }
          case 'walkin': {
            w = clamp(w, 6, 40); d = clamp(d, 6, 30); const h = Math.min(9, Hh - .3);
            B(w, h, d, M.panel, 0, 0, 0); B(w + .05, .25, d + .05, M.steelD, 0, h - .25, 0);
            B(3, 7, .1, M.steel, 0, 0, d / 2 + .02); B(.15, .6, .15, M.black, 1.1, 3.2, d / 2 + .12);
            break;
          }
          case 'coolerdoors': {
            d = clamp(d, 2.5, 4); w = clamp(w, 2.5, 60); const h = Math.min(7.5, Hh - .5);
            B(w, h, d, M.black, 0, 0, 0);
            const n = Math.max(1, Math.round(w / 2.5));
            for (let i = 0; i < n; i++) { const x = -w / 2 + w * (i + .5) / n; B(w / n - .2, h - 1.4, .05, M.glow, x, .7, d / 2 + .01); B(.08, h - 1.4, .12, M.steelD, x - w / n / 2 + .04, .7, d / 2 + .03); }
            wall = true; break;
          }
          case 'ice': { w = clamp(w, 3, 7); d = clamp(d, 2, 3.5); B(w, 3.8, d, M.white, 0, 0, 0); B(w + .02, .7, d + .02, M.ice, 0, 2.4, 0); wall = true; break; }
          case 'hood': { w = clamp(w, 4, 30); d = clamp(d, 3, 6); B(w, 2, d, M.steel, 0, Math.min(Hh - 2.2, 6.8), 0); block = false; wall = true; break; }
          case 'kitchen': {
            w = clamp(w, 1.5, 16); d = clamp(d, 2, 4);
            B(w, 2.9, d, M.steel, 0, 0, 0); B(w, .1, d, M.black, 0, 2.9, 0);
            if (/FRY/i.test(it.label)) { for (let x = -w / 2 + .6; x < w / 2 - .3; x += 1.2) B(.9, .5, .8, M.steelD, x, 3, -d * .1); }
            else if (/GRID|GRILL|RANGE|BROIL/i.test(it.label)) B(w - .2, .08, d - .3, M.steelD, 0, 3, 0);
            else if (/WARM|HOLD|HOT|PIZZA|PROOF|OVEN/i.test(it.label)) B(w - .1, 2.2, d - .2, M.steel, 0, 3, 0);
            wall = true; break;
          }
          case 'sink': {
            w = clamp(w, 1.5, 10); d = clamp(d, 1.5, 3);
            const mop = /MOP/i.test(it.label);
            if (mop) B(w, .8, d, M.white, 0, 0, 0);
            else { B(w, 2.9, d, /LAV/i.test(it.label) ? M.white : M.steel, 0, 0, 0); B(w, .1, d, M.steelD, 0, 2.9, 0); }
            const n = mop ? 0 : /3/.test(it.label) ? 3 : Math.max(1, Math.min(3, Math.floor(w / 1.8)));
            for (let i = 0; i < n; i++) B(w / n - .3, .02, d - .5, M.black, -w / 2 + w * (i + .5) / n, 3.0, .05);
            C(.06, 1, M.steel, 0, mop ? .8 : 3, -d / 2 + .2);
            wall = true; break;
          }
          case 'toilet': { w = 1.6; d = 2.4; B(1.5, 1.3, .6, M.white, 0, 1.2, -d / 2 + .3); C(.65, 1.3, M.white, 0, 0, .25, 18); wall = true; break; }
          case 'urinal': { w = 1.4; d = 1.1; B(1.3, 2.1, .9, M.white, 0, 1.2, 0); block = false; wall = true; break; }
          case 'shelf': {
            w = clamp(w, 2, 60); d = clamp(d, 1.2, 5);
            const both = !it.byWall && d > 2.2, h = it.byWall ? Math.min(7, Hh - 1) : 5.2;
            B(w, .45, d, M.steelD, 0, 0, 0); B(w, h, .12, M.grey, 0, 0, both ? 0 : -d / 2 + .06);
            shelves(w - .1, d, h, it.byWall ? 6 : 4, both);
            if (it.byWall) wall = true;
            break;
          }
          case 'counter': case 'block': {
            w = clamp(w, 2, 40); d = clamp(d, 1.6, it.kind === 'block' ? 12 : 4);
            B(w - .2, 3.3, d - .3, M.lam, 0, 0, 0); B(w, .2, d, M.top, 0, 3.3, 0);
            if (/CASH|CHECK|REGISTER|POS|TRANS/i.test(it.label)) {
              const n = Math.max(1, Math.floor(w / 6));
              for (let i = 0; i < n; i++) { const x = -w / 2 + w * (i + .5) / n; B(1, .25, .8, M.black, x, 3.5, 0); const s = B(1, .7, .08, M.screen, x, 3.75, -.3); s.rotation.x = -.3; }
            }
            if (it.byWall) wall = true;
            break;
          }
          case 'bev': {
            w = clamp(w, 2, 16); d = clamp(d, 2, 3.5);
            B(w, 3, d, M.lam, 0, 0, 0); B(w, .1, d, M.top, 0, 3, 0);
            const n = Math.max(1, Math.round(w / 2));
            for (let i = 0; i < n; i++) { const x = -w / 2 + w * (i + .5) / n; B(w / n - .25, 2.2, d * .65, i % 2 ? M.red : M.steel, x, 3.1, -d * .15); B(w / n - .5, .8, .05, M.screen, x, 4, d * .18 + .02); }
            wall = true; break;
          }
          case 'fridge': { w = clamp(w, 2.2, 6); d = clamp(d, 2.2, 3.2); B(w, 6.8, d, M.steel, 0, 0, 0); B(.08, 2.5, .15, M.steelD, w / 2 - .4, 3, d / 2 + .05); wall = true; break; }
          case 'atm': { w = 2; d = 2.3; B(w, 5, d, M.black, 0, 0, 0); B(1.3, .9, .05, M.screen, 0, 3.4, d / 2 + .01); wall = true; break; }
          case 'heater': { w = d = 2; C(.95, 5, M.white, 0, 0, 0); break; }
          case 'safe': { w = clamp(w, 1.5, 3); d = clamp(d, 1.5, 3); B(w, 3, d, M.steelD, 0, 0, 0); C(.2, .1, M.black, 0, 1.8, d / 2); wall = true; break; }
          case 'panel': { w = clamp(w, 1.2, 4); d = .5; B(w, 3.5, .45, M.grey, 0, 3, 0); block = false; wall = true; break; }
          case 'cabinet': { w = clamp(w, 1.5, 20); d = clamp(d, 1.2, 3); const h = /LOCKER|STORAGE/i.test(it.label) ? 6.5 : 3; B(w, h, d, M.wood, 0, 0, 0); if (h < 4) B(w, .1, d + .05, M.top, 0, h, 0); wall = true; break; }
          case 'desk': {
            w = clamp(w, 3.5, 10); d = clamp(d, 2, 4);
            B(w, .1, d, M.wood, 0, 2.4, 0); B(.1, 2.4, d - .2, M.woodD, -w / 2 + .1, 0, 0); B(.1, 2.4, d - .2, M.woodD, w / 2 - .1, 0, 0);
            const s = B(1.8, 1.1, .1, M.screen, 0, 2.6, -d / 4); s.rotation.x = -.1; chair(g, 0, d / 2 + .9, Math.PI, M);
            break;
          }
          case 'table': case 'roundtable': {
            const round = it.kind === 'roundtable';
            w = clamp(w, 2.5, 12); d = round ? w : clamp(d, 2.5, 6);
            if (round) {
              C(w / 2, .12, M.wood, 0, 2.4, 0, 28); C(.15, 2.4, M.black, 0, 0, 0);
              const seats = Math.max(2, Math.min(8, Math.round(Math.PI * w / 2.2)));
              for (let i = 0; i < seats; i++) { const a = i / seats * Math.PI * 2; chair(g, Math.cos(a) * (w / 2 + .9), Math.sin(a) * (w / 2 + .9), -a - Math.PI / 2, M); }
            } else {
              B(w, .12, d, M.wood, 0, 2.4, 0);
              for (const sx of [-1, 1]) for (const sz of [-1, 1]) B(.15, 2.4, .15, M.black, sx * (w / 2 - .3), 0, sz * (d / 2 - .3));
              const n = Math.max(1, Math.floor(w / 2.2));
              for (let i = 0; i < n; i++) { const x = -w / 2 + w * (i + .5) / n; chair(g, x, d / 2 + .9, Math.PI, M); chair(g, x, -d / 2 - .9, 0, M); }
            }
            break;
          }
          case 'booth': { w = clamp(w, 3, 20); d = clamp(d, 1.6, 3); B(w, 1.5, d, M.seat, 0, 0, 0); B(w, 2.3, .4, M.seat, 0, 1.5, -d / 2 + .2); wall = true; break; }
          case 'chair': { chair(g, 0, 0, 0, M); w = d = 1.6; break; }
          default: { // something drawn but not named: a plain box of about that size
            w = clamp(w, 1, 14); d = clamp(d, 1, 6); const h = it.kind === 'equip' ? 3 : 3.2;
            B(w, h, d, it.kind === 'equip' ? M.steel : M.panel, 0, 0, 0); B(w, .08, d, M.steelD, 0, h, 0);
          }
        }
        // put it on the plan with its front facing away from the nearest wall
        const cx = X([it.cx, 0]), cz = Z([0, it.cy]);
        let ry = -it.rot;
        if (wall || it.byWall) {
          const nx = -Math.sin(it.rot), nz = Math.cos(it.rot), r = d / 2 + 1;
          if (wallDist(cx + nx * r, cz + nz * r) < wallDist(cx - nx * r, cz - nz * r)) ry += Math.PI;
        }
        g.position.set(cx, 0, cz); g.rotation.y = ry;
        (g.userData.structure ? wallGroup : itemGroup).add(g);
        if (block) solids.push({ x: cx, z: cz, hw: w / 2, hd: d / 2, ry, equip: !g.userData.structure });
      }
      if (products.length) {
        const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: .6 }), products.length);
        const local = new THREE.Object3D(), mtx = new THREE.Matrix4();
        products.forEach((p, i) => {
          p.g.updateMatrixWorld(true);
          local.position.set(p.x, p.y, p.z); local.scale.set(p.w, p.h, p.d); local.updateMatrix();
          mtx.multiplyMatrices(p.g.matrixWorld, local.matrix);
          inst.setMatrixAt(i, mtx); inst.setColorAt(i, p.c);
        });
        inst.instanceMatrix.needsUpdate = true; if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        itemGroup.add(inst);
      }
    }
    function chair(g, x, z, ry, M) {
      const c = new THREE.Group();
      const add = (bw, bh, bd, mt, px, py, pz) => { const o = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), mt); o.position.set(px, py + bh / 2, pz); c.add(o); };
      add(1.4, .12, 1.4, M.seat, 0, 1.5, 0); add(1.4, 1.4, .12, M.seat, 0, 1.6, -.65);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(.08, 1.5, .08, M.black, sx * .6, 0, sz * .6);
      c.position.set(x, 0, z); c.rotation.y = ry; g.add(c);
    }
    function wallDist(x, z) {
      let best = Infinity;
      for (const [x1, z1, x2, z2] of blockers) {
        const dx = x2 - x1, dz = z2 - z1, L2 = dx * dx + dz * dz;
        const u = L2 ? clamp(((x - x1) * dx + (z - z1) * dz) / L2, 0, 1) : 0;
        best = Math.min(best, Math.hypot(x - (x1 + u * dx), z - (z1 + u * dz)));
      }
      return best;
    }

    function resetOrbit() {
      const b = bbox, d = b.size;
      camera.position.set(b.cx + d * .55, d * .75, b.cz + d * .85);
      controls.target.set(b.cx, 0, b.cz);
      controls.update();
    }
    function collides(x, z) {
      for (const [x1, z1, x2, z2, ht] of blockers) {
        const dx = x2 - x1, dz = z2 - z1, L2 = dx * dx + dz * dz;
        const u = L2 ? clamp(((x - x1) * dx + (z - z1) * dz) / L2, 0, 1) : 0;
        if (Math.hypot(x - (x1 + u * dx), z - (z1 + u * dz)) < RADIUS + ht) return true;
      }
      for (const s of solids) {
        if (s.equip && !showEquip) continue;
        const c = Math.cos(s.ry), sn = Math.sin(s.ry), dx = x - s.x, dz = z - s.z;
        const u = dx * c - dz * sn, v = dx * sn + dz * c;
        if (Math.abs(u) < s.hw + RADIUS * .6 && Math.abs(v) < s.hd + RADIUS * .6) return true;
      }
      // door leaves block wherever they are, closed across the opening or swung open
      for (const d of doors) {
        const ex = d.ux * d.w, ez = d.uz * d.w, L2 = ex * ex + ez * ez;
        const u = clamp(((x - d.hx) * ex + (z - d.hz) * ez) / L2, 0, 1);
        if (Math.hypot(x - (d.hx + u * ex), z - (d.hz + u * ez)) < RADIUS * .75) return true;
      }
      // don't wander off the site
      if (bbox && (x < bbox.minX - 90 || x > bbox.maxX + 90 || z < bbox.minZ - 90 || z > bbox.maxZ + 90)) return true;
      return false;
    }
    /* is this spot under the roof? (cells are the building's footprint in 2 ft strips) */
    function indoors(x, z) { for (const c of cells) if (x >= c.x0 && x <= c.x1 && z >= c.z0 && z <= c.z1) return true; return false; }

    /* open or close a door; a door that would swing into you waits */
    function toggleDoor(d) {
      d.target = d.target > .1 ? 0 : 1.45 * (d.flip || 1);
      hintFlash(d.target ? 'Door opened' : 'Door closed');
    }
    let flashT = 0;
    function hintFlash(s) { hint.textContent = s; hint.classList.add('flash'); clearTimeout(flashT); flashT = setTimeout(() => { hint.classList.remove('flash'); setHint(); }, 1400); }
    function doorAt(ndcX, ndcY, maxDist) {
      if (!doorMeshes.length) return null;
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
      const hit = ray.intersectObjects(doorMeshes, false)[0];
      return hit && (!maxDist || hit.distance <= maxDist) ? hit.object.userData.door : null;
    }
    function nearestDoor() {
      const d = doorAt(0, 0, 9);
      if (d) return d;
      let best = null, bd = 6;
      for (const x of doors) {
        const mx = x.hx + x.ux * x.w / 2, mz = x.hz + x.uz * x.w / 2, dist = Math.hypot(mx - walk.x, mz - walk.z);
        const ahead = (mx - walk.x) * -Math.sin(walk.yaw) + (mz - walk.z) * -Math.cos(walk.yaw);
        if (dist < bd && ahead > -1) { bd = dist; best = x; }
      }
      return best;
    }
    function freeSpot(x, z) {
      for (let r = 0; r < bbox.size; r += 1) for (let a = 0; a < 16; a++) {
        const px = x + Math.cos(a * Math.PI / 8) * r, pz = z + Math.sin(a * Math.PI / 8) * r;
        if (!collides(px, pz)) return { x: px, z: pz };
      }
      return { x, z };
    }
    function setMode(m, at) {
      mode = m;
      root.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
      if (!controls) return;
      if (m === 'walk') {
        controls.enabled = false;
        const sp = at || (startAt ? freeSpot(startAt.x, startAt.z) : freeSpot(bbox.cx, bbox.cz));
        walk.x = sp.x; walk.z = sp.z;
        walk.yaw = !at && startAt ? startAt.yaw : 0; walk.pitch = 0;
        walk.vx = walk.vz = walk.vy = walk.y = 0;
        camera.fov = 72; camera.updateProjectionMatrix();
        const ce = root.querySelector('#m3Ceil');
        if (ce && !ce.checked && !ce.dataset.touched) { ce.checked = true; if (ceiling) ceiling.visible = true; }
      } else {
        controls.enabled = true;
        if (document.pointerLockElement === canvas) document.exitPointerLock();
        camera.fov = 62; camera.updateProjectionMatrix();
        resetOrbit();
      }
      root.querySelector('.m3x').hidden = m !== 'walk';
      root.querySelector('.m3pad').hidden = !(touch && m === 'walk');
      setHint();
      box.focus({ preventScroll: true });
    }

    /* ---- loop ---- */
    let last = performance.now();
    function tick() {
      if (dead) return;
      if (!root.isConnected) { destroy(); return; }
      raf = requestAnimationFrame(tick);
      const now = performance.now(), dt = Math.min(.05, (now - last) / 1000); last = now;
      for (const d of doors) {
        if (Math.abs(d.theta - d.target) < .001) continue;
        const step = 2.4 * dt * Math.sign(d.target - d.theta);
        d.theta = Math.abs(d.target - d.theta) <= Math.abs(step) ? d.target : d.theta + step;
        doorAngle(d);
      }
      if (mode === 'walk') {
        // walking pace about 3 mph, running about 8 mph; you speed up and slow down instead of starting and stopping dead
        const crouching = !!keys.c, onFloor = walk.y <= 0;
        const speed = crouching ? 2.4 : keys.Shift ? 11.5 : 4.6;
        let fx = 0, fz = 0;
        if (keys.f) fz += 1; if (keys.b) fz -= 1; if (keys.l) fx -= 1; if (keys.r) fx += 1;
        let wx = 0, wz = 0;
        if (fx || fz) { const n = Math.hypot(fx, fz), sy = Math.sin(walk.yaw), cy = Math.cos(walk.yaw); wx = (-sy * fz + cy * fx) / n * speed; wz = (-cy * fz - sy * fx) / n * speed; }
        const grip = Math.min(1, dt * (onFloor ? 9 : 1.5));
        walk.vx += (wx - walk.vx) * grip; walk.vz += (wz - walk.vz) * grip;
        const mx = walk.vx * dt, mz = walk.vz * dt;
        if (!collides(walk.x + mx, walk.z)) walk.x += mx; else walk.vx = 0;
        if (!collides(walk.x, walk.z + mz)) walk.z += mz; else walk.vz = 0;
        // gravity and jumping (32 ft/s²), head stays under the ceiling indoors
        if (keys.jump && onFloor && !crouching) { walk.vy = 8.5; keys.jump = false; }
        walk.vy -= 32 * dt; walk.y = Math.max(0, walk.y + walk.vy * dt); if (walk.y === 0) walk.vy = Math.max(0, walk.vy);
        walk.crouch += ((crouching ? 1 : 0) - walk.crouch) * Math.min(1, dt * 10);
        const eye = EYE - walk.crouch * 2.2;
        // head bob and a little sway in step with your feet
        const hs = Math.hypot(walk.vx, walk.vz);
        if (onFloor && hs > .4) walk.bob += dt * (3.2 + hs * .55); else walk.bob += (Math.round(walk.bob / Math.PI) * Math.PI - walk.bob) * Math.min(1, dt * 6);
        const amp = Math.min(1, hs / 4.6) * (keys.Shift ? 1.4 : 1);
        const bobY = Math.abs(Math.sin(walk.bob)) * .11 * amp, sway = Math.sin(walk.bob) * .05 * amp;
        const roofY = indoors(walk.x, walk.z) ? Hh - .35 : 1000;
        const y = Math.min(eye + walk.y + bobY, roofY);
        camera.position.set(walk.x + Math.cos(walk.yaw) * sway, y, walk.z - Math.sin(walk.yaw) * sway);
        camera.rotation.set(walk.pitch, walk.yaw, sway * .02);
        const fov = 72 + (keys.Shift && hs > 6 ? 5 : 0);
        if (Math.abs(camera.fov - fov) > .05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 6); camera.updateProjectionMatrix(); }
      } else if (controls) controls.update();
      renderer.render(scene, camera);
    }
    function resize() {
      if (!renderer) return;
      const w = box.clientWidth, h = box.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    }
    const ro = new ResizeObserver(resize);
    ro.observe(box);

    /* ---- input ---- */
    const KEYMAP = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r', Space: 'jump', KeyC: 'c', ControlLeft: 'c' };
    const active = () => mode === 'walk' && (document.activeElement === box || document.pointerLockElement === canvas);
    const kd = e => {
      if (!root.isConnected) return;
      if (e.key === 'Shift') keys.Shift = true;
      if ((e.code === 'KeyE' || e.code === 'Enter') && active()) { const d = nearestDoor(); if (d) toggleDoor(d); else hintFlash('No door within reach'); e.preventDefault(); return; }
      const k = KEYMAP[e.code];
      if (k && active()) { if (!(k === 'jump' && e.repeat)) keys[k] = true; e.preventDefault(); }
    };
    const ku = e => { if (e.key === 'Shift') keys.Shift = false; const k = KEYMAP[e.code]; if (k && k !== 'jump') keys[k] = false; };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    const look = (dx, dy, s) => { walk.yaw -= dx * s; walk.pitch = clamp(walk.pitch - dy * s, -1.45, 1.45); };
    const mm = e => { if (document.pointerLockElement === canvas) look(e.movementX, e.movementY, .0024); };
    document.addEventListener('mousemove', mm);
    let drag = null, press = null;
    const ndc = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1]; };
    canvas.addEventListener('pointerdown', e => {
      box.focus({ preventScroll: true });
      press = { x: e.clientX, y: e.clientY, t: performance.now() };
      if (mode !== 'walk') return;
      if (e.pointerType === 'mouse' && canvas.requestPointerLock) {
        // once the mouse is captured, a click opens the door you're looking at
        if (document.pointerLockElement === canvas) { const d = doorAt(0, 0, 9); if (d) toggleDoor(d); return; }
        try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => { drag = { x: e.clientX, y: e.clientY }; }); } catch (err) { drag = { x: e.clientX, y: e.clientY }; }
        return;
      }
      drag = { x: e.clientX, y: e.clientY };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ }
    });
    canvas.addEventListener('pointermove', e => {
      if (drag && mode === 'walk') { look(e.clientX - drag.x, e.clientY - drag.y, .005); drag = { x: e.clientX, y: e.clientY }; }
      else if (mode === 'orbit' && e.pointerType === 'mouse' && !e.buttons && THREE && camera) { const [x, y] = ndc(e); canvas.style.cursor = doorAt(x, y) ? 'pointer' : ''; }
    });
    canvas.addEventListener('pointerup', e => {
      drag = null;
      // a tap or click that didn't drag: open the door under it
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6 && performance.now() - press.t < 500 && document.pointerLockElement !== canvas && THREE && camera) {
        const [x, y] = ndc(e); const d = doorAt(x, y, mode === 'walk' ? 12 : 0); if (d) toggleDoor(d);
      }
      press = null;
    });
    canvas.addEventListener('dblclick', e => {
      if (mode !== 'orbit' || !scene) return;
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(...ndc(e)), camera);
      const hit = ray.intersectObjects([insideFloor, apron, ground].filter(Boolean), true)[0];
      if (hit) setMode('walk', freeSpot(hit.point.x, hit.point.z));
    });
    root.querySelectorAll('.m3pad [data-k]').forEach(b => {
      const k = b.dataset.k;
      b.addEventListener('pointerdown', e => { e.preventDefault(); keys[k] = true; });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, () => { if (k !== 'jump') keys[k] = false; }));
    });
    root.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
    root.querySelector('[data-reset]').onclick = () => setMode(mode);
    const ce = root.querySelector('#m3Ceil');
    ce.onchange = () => { ce.dataset.touched = '1'; if (ceiling) ceiling.visible = ce.checked; box.focus({ preventScroll: true }); };
    const rf = root.querySelector('#m3Roof');
    rf.onchange = () => { try { localStorage.setItem(PREF + '-roof', rf.checked ? '1' : '0'); } catch (e) { /* storage blocked */ } if (roof) roof.visible = rf.checked; box.focus({ preventScroll: true }); };
    const pf = root.querySelector('#m3Plan');
    pf.onchange = () => { if (planFloor) planFloor.visible = pf.checked || !cells.length; box.focus({ preventScroll: true }); };
    const eq = root.querySelector('#m3Equip');
    eq.onchange = () => {
      showEquip = eq.checked;
      try { localStorage.setItem(PREF, showEquip ? '1' : '0'); } catch (e) { /* storage blocked */ }
      if (itemGroup) itemGroup.visible = showEquip;
      if (mode === 'walk' && collides(walk.x, walk.z)) { const sp = freeSpot(walk.x, walk.z); walk.x = sp.x; walk.z = sp.z; }
      box.focus({ preventScroll: true });
    };
    root.querySelector('[data-back]').onclick = () => { S.mode = 'sheet'; BW.app.render(); };

    function destroy() {
      if (dead) return;
      dead = true;
      cancelAnimationFrame(raf);
      clearTimeout(flashT);
      ro.disconnect();
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
      document.removeEventListener('mousemove', mm);
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      if (controls) controls.dispose();
      if (scene) scene.traverse(o => { if (o.geometry) o.geometry.dispose(); });
      textures.forEach(t => t.dispose());
      if (renderer) { renderer.dispose(); renderer.forceContextLoss && renderer.forceContextLoss(); }
    }
    return {
      key, root, destroy,
      view: () => ({ page, mode, x: walk.x, z: walk.z, yaw: walk.yaw, pitch: walk.pitch }),
      _debug: () => ({ doors, cells, roof, ceiling, walk, keys, camera, collides, toggleDoor, spec: () => scene && scene.userData.spec, controls: () => controls, bbox: () => bbox, front: () => scene && scene.userData.front, rooms: () => scene && scene.userData.rooms }),
    };
  }
})(window.BW);
