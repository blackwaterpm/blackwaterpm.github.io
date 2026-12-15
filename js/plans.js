/* Blackwater PM — Plans: upload sheets, view and measure them, trace walls for the 3D walkthrough.
   A plan record: { projectId, title, number, discipline, kind: 'pdf'|'image', pages, fileId, fileStore,
   thumbId, thumbStore, fileName, size, sheets: { [page]: { ftPerUnit, scaleLabel, marks:[], walls:[], openings:[], height, thick } } }
   Sheet coordinates are PDF points (or image pixels); ftPerUnit turns them into feet. */
(function (BW) {
  const { esc, db, icon } = BW;
  const V = BW.views;
  const F = BW.files;
  const TK = new Proxy({}, { get: (_, k) => BW.takeoff[k] }); // pricing helpers from takeoff.js
  BW.ui = BW.ui || {};
  const S = BW.ui.plans = BW.ui.plans || { open: null, page: 1, mode: 'sheet', tool: 'pan' };

  const DISC = ['Architectural', 'Civil', 'Structural', 'Mechanical', 'Electrical', 'Plumbing', 'Fire protection', 'Landscape', 'Other'];
  const DMAP = { A: 'Architectural', C: 'Civil', S: 'Structural', M: 'Mechanical', E: 'Electrical', P: 'Plumbing', FP: 'Fire protection', L: 'Landscape' };
  const sheetNo = name => { const m = /\b([A-Z]{1,2})[-.\s]?(\d{1,3}(?:\.\d{1,2})?)\b/i.exec(name); return m ? `${m[1].toUpperCase()}-${m[2]}` : ''; };
  const guessDisc = name => { const n = sheetNo(name); return n ? DMAP[n.split('-')[0]] || 'Other' : 'Architectural'; };

  /* ---------- units ---------- */
  const ARCH = [['1/16"', 1 / 16], ['3/32"', 3 / 32], ['1/8"', 1 / 8], ['3/16"', 3 / 16], ['1/4"', 1 / 4], ['3/8"', 3 / 8], ['1/2"', 1 / 2], ['3/4"', 3 / 4], ['1"', 1], ['1-1/2"', 1.5], ['3"', 3]];
  const ENG = [10, 20, 30, 40, 50, 60, 100];
  const fmtFt = ft => {
    if (ft == null || !isFinite(ft)) return '—';
    const neg = ft < 0; ft = Math.abs(ft);
    let f = Math.floor(ft), i = Math.round((ft - f) * 12);
    if (i === 12) { f++; i = 0; }
    return (neg ? '-' : '') + (f ? `${f.toLocaleString()}' ${i}"` : `${i}"`);
  };
  const fmtSf = sf => `${Math.round(sf).toLocaleString()} sf`;
  BW.fmtFt = fmtFt;
  const parseFt = s => {
    s = String(s || '').trim().toLowerCase();
    if (!s) return NaN;
    let m = /^(\d+(?:\.\d+)?)\s*(?:"|in|inch|inches)$/.exec(s);
    if (m) return +m[1] / 12;
    m = /^(\d+(?:\.\d+)?)\s*(?:'|ft|feet|foot)?\s*-?\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in|inch|inches)?)?$/.exec(s);
    return m ? +m[1] + (m[2] ? +m[2] / 12 : 0) : NaN;
  };
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const polyLen = pts => pts.slice(1).reduce((t, p, i) => t + dist(pts[i], p), 0);
  const polyArea = pts => Math.abs(pts.reduce((t, p, i) => { const q = pts[(i + 1) % pts.length]; return t + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

  /* ---------- loading sheets ---------- */
  const docs = new Map();
  const getDoc = rec => {
    if (!docs.has(rec.fileId)) docs.set(rec.fileId, (async () => {
      const lib = await BW.loadPdf();
      const data = await F.bytes(rec.fileId, rec.fileStore);
      return lib.getDocument({ data, isEvalSupported: false }).promise;
    })().catch(e => { docs.delete(rec.fileId); throw e; }));
    return docs.get(rec.fileId);
  };
  const imgs = new Map();
  const getImg = rec => {
    if (!imgs.has(rec.fileId)) imgs.set(rec.fileId, (async () => {
      const u = await F.url(rec.fileId, rec.fileStore);
      if (!u) throw new Error('This file is not available here. It may have been uploaded in another browser.');
      const im = new Image();
      im.src = u;
      await im.decode();
      return im;
    })().catch(e => { imgs.delete(rec.fileId); throw e; }));
    return imgs.get(rec.fileId);
  };
  /** Size of a sheet in its own units: { W, H }. */
  const sheetSize = async (rec, page) => {
    if (rec.kind === 'image') { const im = await getImg(rec); return { W: im.naturalWidth, H: im.naturalHeight }; }
    const pg = await (await getDoc(rec)).getPage(page);
    const vp = pg.getViewport({ scale: 1 });
    return { W: vp.width, H: vp.height };
  };
  /** The whole sheet drawn into a canvas no larger than maxPx on its long side. */
  BW.planImage = async (rec, page, maxPx) => {
    const c = document.createElement('canvas');
    if (rec.kind === 'image') {
      const im = await getImg(rec);
      const k = Math.min(1, maxPx / Math.max(im.naturalWidth, im.naturalHeight));
      c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
      return c;
    }
    const pg = await (await getDoc(rec)).getPage(page);
    const vp1 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: maxPx / Math.max(vp1.width, vp1.height) });
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: g, viewport: vp }).promise;
    return c;
  };
  BW.planSheetSize = sheetSize;
  BW.planDoc = getDoc;

  /* ---------- small in-page dialogs ---------- */
  function ask({ title, body, ok = 'Save', fields }) {
    return new Promise(res => {
      const d = document.createElement('dialog');
      d.className = 'dlg';
      d.innerHTML = `<form method="dialog"><h3>${esc(title)}</h3>${body || ''}${(fields || []).map(f => `<div class="fld"><label for="dq-${f.k}">${esc(f.l)}</label>${f.opts ? `<select id="dq-${f.k}">${f.opts.map(o => `<option value="${esc(o[0])}" ${o[0] === f.v ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>` : `<input id="dq-${f.k}" value="${esc(f.v || '')}" placeholder="${esc(f.ph || '')}" autocomplete="off">`}${f.hint ? `<small class="mute">${esc(f.hint)}</small>` : ''}</div>`).join('')}
        <div class="row end"><button value="" class="btn">Cancel</button><button value="ok" class="btn primary">${esc(ok)}</button></div></form>`;
      document.body.appendChild(d);
      d.addEventListener('close', () => {
        const out = d.returnValue === 'ok' ? Object.fromEntries((fields || []).map(f => [f.k, d.querySelector('#dq-' + f.k).value])) : null;
        d.remove(); res(out);
      });
      d.showModal();
      const first = d.querySelector('input,select'); if (first) first.select ? first.select() : first.focus();
    });
  }
  BW.ask = ask;

  /* ================= list of sheets ================= */
  V.plans = (el, pid) => {
    if (S.open) {
      const rec = db.get('plans', S.open);
      if (rec && rec.projectId === pid) return S.mode === '3d' ? BW.model3d.mount(el, rec, S.page) : viewer(el, rec);
      S.open = null;
    }
    if (el._pv) { el._pv.destroy(); el._pv = null; }
    if (BW.model3d && el._m3) { el._m3.destroy(); el._m3 = null; }
    const plans = db.list('plans', pid).slice().sort((a, b) => DISC.indexOf(a.discipline) - DISC.indexOf(b.discipline) || String(a.number || a.title).localeCompare(String(b.number || b.title), undefined, { numeric: true }));
    const p = BW.project(pid);
    const ro = BW.sync.readOnly;
    const groups = DISC.map(d => [d, plans.filter(x => (x.discipline || 'Other') === d)]).filter(g => g[1].length);
    el.innerHTML = `${BW.pageHead(p, 'Plans & 3D', ro ? '' : `<label class="btn primary" for="planUp">${icon('upload')} Upload plans</label>`)}
      <input type="file" id="planUp" accept=".pdf,application/pdf,image/png,image/jpeg,image/webp" multiple hidden>
      <div class="upst" id="upst" hidden></div>
      ${plans.length ? '' : `<div class="drop" id="drop">${icon('layers')}<h3>Drop plan sheets here</h3><p class="mute">PDF sets or images. Open a sheet to set its scale and measure lengths, areas and counts.
        Open any floor plan in 3D and walk through it. The model builds itself from the drawing.</p>${ro ? '' : `<label class="btn primary" for="planUp">${icon('upload')} Choose files</label>`}</div>`}
      ${groups.map(([d, list]) => `<section class="pgrp"><h2>${esc(d)} <span class="mute">${list.length}</span></h2><div class="sheets">${list.map(card).join('')}</div></section>`).join('')}
      ${plans.length ? '<p class="foot mute">Tip: drop more files anywhere on this page to add them.</p>' : ''}`;
    el.querySelectorAll('img[data-thumb]').forEach(async im => { const r = db.get('plans', im.dataset.thumb); const u = r && await F.url(r.thumbId, r.thumbStore); if (u) im.src = u; else im.replaceWith(Object.assign(document.createElement('span'), { className: 'nothumb', innerHTML: icon('image') })); });
    el.querySelectorAll('[data-open]').forEach(b => b.onclick = async () => {
      const r = db.get('plans', b.dataset.open), is3d = b.dataset.mode === '3d';
      let pg = 1;
      if (is3d && r && r.kind === 'pdf' && r.pages > 1) {
        const traced = Object.keys(r.sheets || {}).find(n => (r.sheets[n].walls || []).length);
        if (traced) pg = +traced;
        else { b.disabled = true; pg = await BW.autoPlan.pickPage(r, m => { b.textContent = m; }).catch(() => 1); }
      }
      S.open = b.dataset.open; S.page = pg; S.mode = is3d ? '3d' : 'sheet'; BW.app.render();
    });
    el.querySelectorAll('[data-edit]').forEach(b => b.onclick = e => { e.stopPropagation(); editSheet(db.get('plans', b.dataset.edit)); });
    const inp = el.querySelector('#planUp');
    if (inp) inp.onchange = () => { upload(pid, [...inp.files]); inp.value = ''; };
    if (!ro) {
      el.ondragover = e => { e.preventDefault(); el.classList.add('dragging'); };
      el.ondragleave = e => { if (e.target === el) el.classList.remove('dragging'); };
      el.ondrop = e => { e.preventDefault(); el.classList.remove('dragging'); if (e.dataTransfer.files.length) upload(pid, [...e.dataTransfer.files]); };
    }
  };
  function card(r) {
    const n = Object.values(r.sheets || {});
    const walls = n.reduce((t, s) => t + (s.walls || []).length, 0);
    const marks = n.reduce((t, s) => t + (s.marks || []).length, 0);
    const priced = BW.takeoff ? BW.sum(n, s => BW.takeoff.sheetTotal(s)) : 0;
    return `<article class="sheet">
      <button class="sthumb" data-open="${esc(r.id)}" aria-label="Open ${esc(r.title)}"><img data-thumb="${esc(r.id)}" alt=""></button>
      <div class="sbody"><div class="row sp"><b class="clip1">${esc(r.number ? r.number + ' ' : '')}${esc(r.title)}</b>${BW.sync.readOnly ? '' : `<button class="icon-btn" data-edit="${esc(r.id)}" aria-label="Edit sheet details">${icon('settings')}</button>`}</div>
        <p class="mute sm">${r.kind === 'pdf' ? `${r.pages} page${r.pages > 1 ? 's' : ''}` : 'Image'}${r.rev ? ` · Rev ${esc(r.rev)}` : ''} · ${esc(BW.fmtDate((r.created || '').slice(0, 10)))}</p>
        <div class="row">${marks ? `<span class="tag info">${marks} measurement${marks > 1 ? 's' : ''}</span>` : ''}${priced ? `<span class="tag">${esc(BW.money(priced))} priced</span>` : ''}${walls ? `<span class="tag acc">${walls} walls traced</span>` : ''}</div>
        <div class="row"><button class="btn sm" data-open="${esc(r.id)}">${icon('ruler')} Open</button><button class="btn sm" data-open="${esc(r.id)}" data-mode="3d">${icon('cube')} 3D walkthrough</button></div></div></article>`;
  }
  function editSheet(r) {
    const fields = [BW.F('title', 'Sheet title', 'text', { req: 1 }), BW.F('number', 'Sheet number', 'text', { half: 1 }), BW.F('discipline', 'Discipline', 'select', { half: 1, opts: DISC }),
      BW.F('rev', 'Revision', 'text', { half: 1 }), BW.F('revDate', 'Revision date', 'date', { half: 1 }), BW.F('notes', 'Notes', 'textarea')];
    BW.drawer.open({
      title: r.title, sub: esc(r.fileName || ''), saveLabel: 'Save sheet',
      body: `<div class="grid-f">${fields.map(f => BW.fieldHtml(f, r[f.k], {})).join('')}</div>`,
      onSave: form => { db.put('plans', Object.assign({}, db.get('plans', r.id), BW.readForm(fields, form))); BW.toast('Sheet saved'); BW.app.render(); },
      onDelete: async () => {
        if (!(await BW.confirmBox('Delete this sheet?', `${r.title} and every measurement and wall traced on it will be removed for everyone. The file is deleted too.`, 'Delete sheet'))) return;
        db.del('plans', r.id); F.remove(r.fileId, r.fileStore); F.remove(r.thumbId, r.thumbStore);
        BW.toast('Sheet deleted'); BW.app.render();
      },
    });
  }

  async function upload(pid, files) {
    const can = await F.canUpload();
    if (!can.ok) { BW.toast(can.why); return; }
    const st = document.getElementById('upst');
    const show = t => { if (st) { st.hidden = !t; st.textContent = t || ''; } };
    let ok = 0;
    for (const [i, file] of files.entries()) {
      const type = F.typeOf(file);
      if (!type) { BW.toast(`${file.name} skipped: upload PDF, PNG, JPEG or WebP files`); continue; }
      if (file.size > 32 * 1024 * 1024) { BW.toast(`${file.name} is over 32 MB. Split the set or print it to a smaller PDF.`); continue; }
      show(`Uploading ${i + 1} of ${files.length}: ${file.name}…`);
      try {
        const kind = type === 'application/pdf' ? 'pdf' : 'image';
        let pages = 1, thumb;
        if (kind === 'pdf') {
          const lib = await BW.loadPdf();
          const doc = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
          pages = doc.numPages;
          const pg = await doc.getPage(1);
          const vp1 = pg.getViewport({ scale: 1 });
          const vp = pg.getViewport({ scale: 560 / Math.max(vp1.width, vp1.height) });
          thumb = document.createElement('canvas'); thumb.width = Math.round(vp.width); thumb.height = Math.round(vp.height);
          const g = thumb.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, thumb.width, thumb.height);
          await pg.render({ canvasContext: g, viewport: vp }).promise;
          doc.destroy();
        } else {
          const bm = await createImageBitmap(file);
          const k = 560 / Math.max(bm.width, bm.height);
          thumb = document.createElement('canvas'); thumb.width = Math.round(bm.width * k); thumb.height = Math.round(bm.height * k);
          thumb.getContext('2d').drawImage(bm, 0, 0, thumb.width, thumb.height);
        }
        const tb = await new Promise(r => thumb.toBlob(r, 'image/png'));
        const main = await F.put(file, type);
        const th = await F.put(tb, 'image/png');
        const base = file.name.replace(/\.[^.]+$/, '');
        const num = sheetNo(base);
        db.put('plans', { projectId: pid, title: (num && base.replace(/\b[A-Z]{1,2}[-.\s]?\d{1,3}(?:\.\d{1,2})?\b/i, '').replace(/^[\s\-_.]+/, '').trim()) || base, number: num, discipline: guessDisc(base), kind, pages, fileName: file.name, size: file.size,
          fileId: main.fileId, fileStore: main.fileStore, thumbId: th.fileId, thumbStore: th.fileStore, sheets: {} });
        ok++;
      } catch (e) {
        BW.toast(`${file.name} could not be uploaded: ${(e && e.message) || 'unknown error'}`);
      }
    }
    show('');
    if (ok) BW.toast(`${ok} sheet${ok > 1 ? 's' : ''} uploaded`);
    BW.app.render();
  }

  /* ================= sheet viewer ================= */
  const TOOLS = [
    ['pan', 'Pan', 'hand', 'Drag to move. Scroll or pinch to zoom.'],
    ['cal', 'Calibrate', 'scale', 'Click both ends of a dimension you know, then type its length.'],
    ['len', 'Length', 'ruler', 'Click points along the run. Double-click or press Enter to finish.'],
    ['area', 'Area', 'area', 'Click the corners. Double-click or press Enter to close the shape.'],
    ['count', 'Count', 'count', 'Click each item to count it. Press Enter to start a new count.'],
    ['wall', 'Walls', 'wall', 'Click wall corners along the wall centerline. Double-click or press Enter to stop. Hold Alt to turn off angle snapping.'],
    ['door', 'Door', 'door', 'Click on a traced wall to put a 3 ft door in it.'],
    ['window', 'Window', 'window', 'Click on a traced wall to put a 4 ft window in it.'],
    ['erase', 'Erase', 'erase', 'Click a measurement, wall, door or window to remove it.'],
  ];
  const COLORS = { len: '#d9480f', area: '#1b8ebf', count: '#2b8a3e', cal: '#7a5af8' };

  function viewer(el, rec) {
    const key = rec.id + ':' + S.page;
    if (el._pv && el._pv.key === key && el._pv.root.isConnected) { el._pv.refresh(); return; }
    if (el._pv) el._pv.destroy();
    if (el._m3) { el._m3.destroy(); el._m3 = null; }
    el._pv = makeViewer(el, rec);
  }

  function makeViewer(el, rec0) {
    const id = rec0.id, page = S.page;
    const cur = () => db.get('plans', id) || rec0;
    const sheet = () => ((cur().sheets || {})[page]) || {};
    const ro = BW.sync.readOnly;
    const p = BW.project(rec0.projectId);
    el.innerHTML = `<div class="pvw">
      <div class="pvbar">
        <button class="btn sm" data-back>${icon('left')} Sheets</button>
        <div class="pvtitle"><b class="clip1">${esc(rec0.number ? rec0.number + ' ' : '')}${esc(rec0.title)}</b><span class="mute sm clip1">${esc(p.number)} ${esc(p.name)}</span></div>
        ${rec0.pages > 1 ? `<label class="sm">Page <select id="pvPage">${Array.from({ length: rec0.pages }, (_, i) => `<option ${i + 1 === page ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label>` : ''}
        <span class="grow"></span>
        <button class="btn sm" data-scale>${icon('scale')} <span id="pvScale">Scale</span></button>
        <button class="icon-btn" data-undo title="Undo (Ctrl+Z)" aria-label="Undo">${icon('undo')}</button>
        <button class="icon-btn" data-fit title="Fit sheet" aria-label="Fit sheet">${icon('fit')}</button>
        <button class="btn sm primary" data-3d>${icon('cube')} 3D walkthrough</button>
      </div>
      <div class="pvtools" role="toolbar" aria-label="Plan tools">${TOOLS.filter(t => !ro || t[0] === 'pan').map(([k, l, i], n) => `${n === 1 || n === 5 || n === 8 ? '<span class="sep"></span>' : ''}<button data-tool="${k}" title="${esc(l)}">${icon(i)}<span>${esc(l)}</span></button>`).join('')}</div>
      <div class="pvbody">
        <div class="pv" tabindex="0"><div class="pvs"></div><p class="pvhint" id="pvHint"></p><p class="pvload" id="pvLoad">Loading sheet…</p></div>
        <aside class="pvside" id="pvSide"></aside>
      </div></div>`;
    const root = el.querySelector('.pvw'), pv = el.querySelector('.pv'), stage = el.querySelector('.pvs');
    const hint = el.querySelector('#pvHint'), side = el.querySelector('#pvSide');
    let W = 1000, H = 800, ready = false;
    let t = { x: 0, y: 0, s: 1 };
    let base = null, rs = 0, task = null, pdfPage = null;
    let tool = ro ? 'pan' : (S.tool || 'pan');
    let chain = [], hover = null, undo = [];
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.classList.add('pvo');

    const apply = () => { stage.style.transform = `translate(${t.x}px,${t.y}px) scale(${t.s})`; };
    const fit = () => {
      const w = pv.clientWidth, h = pv.clientHeight;
      t.s = Math.min(w / W, h / H) * .96;
      t.x = (w - W * t.s) / 2; t.y = (h - H * t.s) / 2;
      apply(); draw(); sharpen();
    };
    const toPage = (cx, cy) => { const r = pv.getBoundingClientRect(); return [(cx - r.left - t.x) / t.s, (cy - r.top - t.y) / t.s]; };
    const zoomAt = (k, cx, cy) => {
      const r = pv.getBoundingClientRect();
      const s2 = BW.clamp(t.s * k, .02, 40);
      const px = cx - r.left, py = cy - r.top;
      t.x = px - (px - t.x) * s2 / t.s; t.y = py - (py - t.y) * s2 / t.s; t.s = s2;
      apply(); draw(); sharpenSoon();
    };

    /* load the sheet */
    (async () => {
      try {
        if (rec0.kind === 'image') {
          const im = await getImg(rec0);
          W = im.naturalWidth; H = im.naturalHeight;
          const img = im.cloneNode(); img.className = 'pvimg'; img.style.width = W + 'px'; img.style.height = H + 'px'; img.draggable = false;
          stage.appendChild(img);
        } else {
          pdfPage = await (await getDoc(rec0)).getPage(page);
          const vp = pdfPage.getViewport({ scale: 1 });
          W = vp.width; H = vp.height;
          base = document.createElement('canvas'); base.className = 'pvimg';
          base.style.width = W + 'px'; base.style.height = H + 'px';
          stage.appendChild(base);
        }
        stage.style.width = W + 'px'; stage.style.height = H + 'px';
        svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('width', W); svg.setAttribute('height', H);
        stage.appendChild(svg);
        ready = true;
        el.querySelector('#pvLoad').hidden = true;
        fit();
      } catch (e) {
        el.querySelector('#pvLoad').textContent = (e && e.message) || 'This sheet could not be opened.';
      }
    })();

    /* keep the PDF sharp at the current zoom (canvas area capped for phones) */
    let sharpT = null;
    const sharpenSoon = () => { clearTimeout(sharpT); sharpT = setTimeout(sharpen, 180); };
    function sharpen() {
      if (!pdfPage || !base) return;
      const dpr = window.devicePixelRatio || 1;
      const want = Math.min(t.s * dpr, Math.sqrt(16e6 / (W * H)), 8);
      if (rs && Math.abs(want - rs) / rs < .2) return;
      rs = want;
      if (task) task.cancel();
      const vp = pdfPage.getViewport({ scale: rs });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      task = pdfPage.render({ canvasContext: g, viewport: vp });
      task.promise.then(() => {
        base.width = c.width; base.height = c.height;
        base.getContext('2d').drawImage(c, 0, 0);
        task = null;
      }).catch(() => {});
    }

    /* ---- data changes ---- */
    const mutate = fn => {
      if (ro) return;
      const r = JSON.parse(JSON.stringify(cur()));
      r.sheets = r.sheets || {};
      const sh = r.sheets[page] = r.sheets[page] || {};
      undo.push(JSON.stringify(sh));
      if (undo.length > 80) undo.shift();
      fn(sh);
      db.put('plans', r);
      draw(); panel();
    };
    const doUndo = () => {
      if (!undo.length) { BW.toast('Nothing to undo'); return; }
      const prev = JSON.parse(undo.pop());
      const r = JSON.parse(JSON.stringify(cur()));
      r.sheets = r.sheets || {}; r.sheets[page] = prev;
      db.put('plans', r); draw(); panel();
    };
    const f = () => sheet().ftPerUnit || 0;
    const needScale = () => { if (f()) return false; BW.toast('Set the scale first: pick the drawing scale or calibrate from a known dimension.'); openScale(); return true; };

    /* ---- snapping ---- */
    function snap(pt, alt) {
      const sh = sheet(), tol = 10 / t.s;
      const cands = [];
      (sh.walls || []).forEach(w => { cands.push(w.a, w.b); });
      (sh.marks || []).forEach(m => m.pts.forEach(q => cands.push(q)));
      chain.forEach(q => cands.push(q));
      let best = null, bd = tol;
      for (const q of cands) { const d = dist(q, pt); if (d < bd) { bd = d; best = q; } }
      if (best) return [best[0], best[1], true];
      if (!alt && chain.length && (tool === 'wall' || tool === 'len' || tool === 'area')) {
        const a = chain[chain.length - 1], dx = pt[0] - a[0], dy = pt[1] - a[1], L = Math.hypot(dx, dy);
        const ang = Math.atan2(dy, dx), step = Math.PI / 4, r = Math.round(ang / step) * step;
        if (Math.abs(ang - r) < .07) return [a[0] + Math.cos(r) * L, a[1] + Math.sin(r) * L, false];
      }
      return [pt[0], pt[1], false];
    }

    /* ---- clicks ---- */
    function click(pt, e) {
      if (ro || !ready) return;
      const sp = snap(pt, e.altKey);
      const q = [sp[0], sp[1]];
      if (tool === 'cal') {
        chain.push(q);
        if (chain.length === 2) {
          const a = chain[0], b = chain[1]; chain = [];
          ask({ title: 'How long is that line?', ok: 'Set scale', fields: [{ k: 'len', l: 'Real length', ph: `e.g. 24' 6"`, hint: `Feet and inches, like 24' 6" or 24.5` }] }).then(v => {
            if (!v) { draw(); return; }
            const ft = parseFt(v.len);
            if (!(ft > 0)) { BW.toast(`Could not read "${v.len}". Try 24' 6".`); draw(); return; }
            mutate(sh => { sh.ftPerUnit = ft / dist(a, b); sh.scaleLabel = `Calibrated (${fmtFt(ft)} line)`; });
            BW.toast('Scale set. Measurements on this sheet now read in feet.');
            setTool('len');
          });
        }
        draw(); return;
      }
      if (tool === 'len' || tool === 'area') { chain.push(q); draw(); return; }
      if (tool === 'count') { if (chain.length && dist(chain[chain.length - 1], q) < 3 / t.s) return; chain.push(q); draw(); panel(); return; }
      if (tool === 'wall') {
        if (needScale()) return;
        if (chain.length) {
          const a = chain[chain.length - 1];
          if (dist(a, q) * f() > .25) mutate(sh => { (sh.walls = sh.walls || []).push({ id: BW.uid(), a, b: q }); });
        }
        chain.push(q); draw(); return;
      }
      if (tool === 'door' || tool === 'window') {
        if (needScale()) return;
        const hit = nearestWall(pt);
        if (!hit) { BW.toast('Click on a traced wall. Trace walls with the Walls tool first.'); return; }
        mutate(sh => { (sh.openings = sh.openings || []).push({ id: BW.uid(), wall: hit.w.id, t: hit.t, kind: tool, width: tool === 'door' ? 3 : 4 }); });
        return;
      }
    }
    function nearestWall(pt) {
      let best = null, bd = 14 / t.s;
      for (const w of sheet().walls || []) {
        const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L2 = dx * dx + dy * dy;
        if (!L2) continue;
        const u = BW.clamp(((pt[0] - w.a[0]) * dx + (pt[1] - w.a[1]) * dy) / L2, 0, 1);
        const d = dist(pt, [w.a[0] + u * dx, w.a[1] + u * dy]);
        if (d < bd) { bd = d; best = { w, t: u }; }
      }
      return best;
    }
    function finish() {
      chain = chain.filter((q, i) => !i || dist(q, chain[i - 1]) > 1e-6);
      if (tool === 'len' && chain.length >= 2) { const pts = chain; mutate(sh => { (sh.marks = sh.marks || []).push({ t: 'len', pts, name: '' }); }); }
      else if (tool === 'area' && chain.length >= 3) { const pts = chain; mutate(sh => { (sh.marks = sh.marks || []).push({ t: 'area', pts, name: '' }); }); }
      else if (tool === 'count' && chain.length) { const pts = chain; mutate(sh => { (sh.marks = sh.marks || []).push({ t: 'count', pts, name: '' }); }); }
      chain = []; draw(); panel();
    }
    function erase(target) {
      const d = target.closest && target.closest('[data-del]');
      if (!d) return;
      const [kind, key] = d.dataset.del.split(':');
      mutate(sh => {
        if (kind === 'm') sh.marks.splice(+key, 1);
        if (kind === 'w') { sh.walls = sh.walls.filter(w => w.id !== key); sh.openings = (sh.openings || []).filter(o => o.wall !== key); }
        if (kind === 'o') sh.openings = sh.openings.filter(o => o.id !== key);
      });
    }

    /* ---- overlay ---- */
    function label(x, y, txt, c) {
      const fs = 13 / t.s;
      return `<text x="${x}" y="${y}" font-size="${fs}" fill="${c}" class="pvl">${esc(txt)}</text>`;
    }
    function valueOf(m) {
      const k = f();
      if (m.t === 'len') return k ? fmtFt(polyLen(m.pts) * k) : `${Math.round(polyLen(m.pts))} units`;
      if (m.t === 'area') return k ? fmtSf(polyArea(m.pts) * k * k) : 'Set scale';
      return `${m.pts.length}`;
    }
    function draw() {
      if (!ready) return;
      const sh = sheet(), k = f(), out = [], r = 4.5 / t.s;
      const wallW = k ? Math.max((sh.thick || .5) / k, 3 / t.s) : 4 / t.s;
      for (const w of sh.walls || []) {
        out.push(`<line x1="${w.a[0]}" y1="${w.a[1]}" x2="${w.b[0]}" y2="${w.b[1]}" stroke="#1b8ebf" stroke-opacity=".55" stroke-width="${wallW}" stroke-linecap="square"/>`);
        out.push(`<line class="hit" data-del="w:${w.id}" x1="${w.a[0]}" y1="${w.a[1]}" x2="${w.b[0]}" y2="${w.b[1]}" stroke-width="${Math.max(wallW, 14 / t.s)}"/>`);
      }
      for (const o of sh.openings || []) {
        const w = (sh.walls || []).find(x => x.id === o.wall);
        if (!w || !k) continue;
        const L = dist(w.a, w.b), half = (o.width / k) / 2 / (L || 1);
        const t0 = BW.clamp(o.t - half, 0, 1), t1 = BW.clamp(o.t + half, 0, 1);
        const P = u => [w.a[0] + (w.b[0] - w.a[0]) * u, w.a[1] + (w.b[1] - w.a[1]) * u];
        const a = P(t0), b = P(t1);
        const c = o.kind === 'door' ? '#d9480f' : '#22b8cf';
        out.push(`<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${c}" stroke-width="${wallW * 1.15}"/>`);
        out.push(`<line class="hit" data-del="o:${o.id}" x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke-width="${Math.max(wallW * 1.4, 16 / t.s)}"/>`);
      }
      (sh.marks || []).forEach((m, i) => {
        const c = COLORS[m.t], pts = m.pts.map(q => q.join(',')).join(' ');
        if (m.t === 'len') {
          out.push(`<polyline points="${pts}" fill="none" stroke="${c}" stroke-width="2.5" vector-effect="non-scaling-stroke"/>`);
          m.pts.forEach(q => out.push(`<circle cx="${q[0]}" cy="${q[1]}" r="${r * .7}" fill="${c}"/>`));
          const mid = m.pts[Math.floor(m.pts.length / 2) - (m.pts.length % 2 ? 0 : 1)], nx = m.pts[Math.min(m.pts.length - 1, m.pts.indexOf(mid) + 1)];
          out.push(label((mid[0] + nx[0]) / 2, (mid[1] + nx[1]) / 2 - 6 / t.s, `${m.name ? m.name + ': ' : ''}${valueOf(m)}`, c));
          out.push(`<polyline class="hit" data-del="m:${i}" points="${pts}" stroke-width="${14 / t.s}"/>`);
        } else if (m.t === 'area') {
          out.push(`<polygon points="${pts}" fill="${c}" fill-opacity=".16" stroke="${c}" stroke-width="2" vector-effect="non-scaling-stroke"/>`);
          const cx = BW.sum(m.pts, q => q[0]) / m.pts.length, cy = BW.sum(m.pts, q => q[1]) / m.pts.length;
          out.push(label(cx, cy, `${m.name ? m.name + ': ' : ''}${valueOf(m)}`, c));
          out.push(`<polygon class="hit fillhit" data-del="m:${i}" points="${pts}"/>`);
        } else {
          m.pts.forEach((q, j) => out.push(`<circle cx="${q[0]}" cy="${q[1]}" r="${r * 1.6}" fill="${c}" fill-opacity=".85"/><text x="${q[0]}" y="${q[1] + 4 / t.s}" font-size="${11 / t.s}" fill="#fff" text-anchor="middle" font-weight="700">${j + 1}</text>`));
          m.pts.forEach(q => out.push(`<circle class="hit" data-del="m:${i}" cx="${q[0]}" cy="${q[1]}" r="${r * 2.4}"/>`));
        }
      });
      if (chain.length) {
        const c = tool === 'wall' ? '#1b8ebf' : COLORS[tool] || '#d9480f';
        const pts = [...chain, ...(hover && tool !== 'count' ? [hover] : [])];
        if (tool === 'count') chain.forEach((q, j) => out.push(`<circle cx="${q[0]}" cy="${q[1]}" r="${r * 1.6}" fill="${c}"/><text x="${q[0]}" y="${q[1] + 4 / t.s}" font-size="${11 / t.s}" fill="#fff" text-anchor="middle" font-weight="700">${j + 1}</text>`));
        else {
          out.push(`<polyline points="${pts.map(q => q.join(',')).join(' ')}" fill="${tool === 'area' ? c : 'none'}" fill-opacity=".12" stroke="${c}" stroke-width="2.5" stroke-dasharray="6 4" vector-effect="non-scaling-stroke"/>`);
          chain.forEach(q => out.push(`<circle cx="${q[0]}" cy="${q[1]}" r="${r}" fill="${c}"/>`));
          if (hover && chain.length) {
            const k2 = f(), last = chain[chain.length - 1];
            const txt = tool === 'area' && pts.length > 2 ? (k2 ? fmtSf(polyArea(pts) * k2 * k2) : '') : (k2 ? fmtFt((tool === 'wall' || tool === 'cal' ? dist(last, hover) : polyLen(pts)) * k2) : '');
            if (txt) out.push(label(hover[0] + 10 / t.s, hover[1] - 10 / t.s, txt, c));
          }
        }
      }
      if (hover && tool !== 'pan' && tool !== 'erase') out.push(`<circle cx="${hover[0]}" cy="${hover[1]}" r="${r}" fill="none" stroke="${hover[2] ? '#2b8a3e' : '#555'}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`);
      svg.innerHTML = out.join('');
      svg.classList.toggle('erasing', tool === 'erase');
      const sc = el.querySelector('#pvScale');
      if (sc) sc.textContent = sh.ftPerUnit ? (sh.scaleLabel || 'Scale set') : 'Set scale';
    }

    /* ---- side panel: measurements and 3D settings ---- */
    function panel() {
      const sh = sheet(), marks = sh.marks || [], k = f();
      const tot = tp => marks.filter(m => m.t === tp);
      const lens = tot('len'), areas = tot('area'), counts = tot('count');
      const priceRow = (m, i) => {
        if (ro && !TK.hasPrice(m)) return '';
        const c = TK.cost(m, sh), u = TK.UNIT[m.t];
        return `<div class="mprice"><span class="tk-in">$<input class="cin" data-price="${i}" value="${TK.hasPrice(m) ? esc(m.price) : ''}" inputmode="decimal" placeholder="Price" aria-label="Price per ${u}, ${esc(m.name || 'measurement ' + (i + 1))}" ${ro ? 'readonly' : ''}><small class="mute">/${u}</small></span><b>${c == null ? (TK.hasPrice(m) ? '<span class="mute">set scale</span>' : '') : esc(BW.money(c))}</b></div>`;
      };
      side.innerHTML = `
        <section><h3>Measurements</h3>
          ${!k ? `<p class="note warn">No scale yet. ${rec0.kind === 'pdf' ? 'Pick the drawing scale, or' : ''} calibrate from a dimension you know.</p>` : ''}
          ${marks.length ? `<ul class="mlist">${marks.map((m, i) => `<li><span class="sw" style="background:${COLORS[m.t]}"></span>
            <input aria-label="Name" data-name="${i}" value="${esc(m.name || '')}" placeholder="${m.t === 'len' ? 'Length' : m.t === 'area' ? 'Area' : 'Count'} ${i + 1}" ${ro ? 'readonly' : ''}>
            <b>${esc(valueOf(m))}</b>${m.t === 'area' && k ? `<small class="mute">perimeter ${esc(fmtFt((polyLen(m.pts) + dist(m.pts[0], m.pts[m.pts.length - 1])) * k))}</small>` : ''}${priceRow(m, i)}</li>`).join('')}</ul>
            <div class="mtot">${lens.length ? `<span>Total length <b>${k ? esc(fmtFt(BW.sum(lens, m => polyLen(m.pts)) * k)) : '—'}</b></span>` : ''}${areas.length ? `<span>Total area <b>${k ? esc(fmtSf(BW.sum(areas, m => polyArea(m.pts)) * k * k)) : '—'}</b></span>` : ''}${counts.length ? `<span>Items counted <b>${BW.sum(counts, m => m.pts.length)}</b></span>` : ''}${marks.some(TK.hasPrice) ? `<span>Priced total <b>${esc(BW.money(TK.sheetTotal(sh)))}</b></span>` : ''}</div>
            <div class="row"><button class="btn sm" data-copy>${icon('copy')} Copy list</button><a class="btn sm" href="#p-${esc(rec0.projectId)}-takeoff">${icon('dollar')} Job takeoff</a></div>`
          : `<p class="mute sm">Pick Length, Area or Count above and click on the sheet.</p>`}
          ${chain.length && tool === 'count' ? `<p class="sm">Counting: <b>${chain.length}</b> <button class="btn sm" data-savecount>Save this count</button></p>` : ''}
        </section>
        <section><h3>3D model</h3>
          <p class="sm mute">${(sh.walls || []).length ? `${(sh.walls || []).length} walls, ${(sh.openings || []).filter(o => o.kind === 'door').length} doors and ${(sh.openings || []).filter(o => o.kind === 'window').length} windows traced by hand. They replace the walls read from the drawing.` : 'The model builds itself from this drawing: walls, doors, windows and equipment are read automatically. To correct it, trace walls with the Walls tool.'}</p>
          <div class="grid-f"><div class="fld half"><label for="pvH">Wall height</label><input id="pvH" value="${esc(sh.height ? fmtFt(sh.height) : '')}" placeholder="From plan, or 10'" ${ro ? 'readonly' : ''}></div>
          <div class="fld half"><label for="pvT">Wall thickness</label><input id="pvT" value="${esc(fmtFt(sh.thick || .5))}" ${ro ? 'readonly' : ''}></div></div>
          <button class="btn primary sm" data-3d>${icon('cube')} Open 3D walkthrough</button>
        </section>`;
      side.querySelectorAll('[data-name]').forEach(inp => inp.onchange = () => {
        const i = +inp.dataset.name, name = inp.value.trim(), m0 = marks[i];
        const known = m0 && !TK.hasPrice(m0) ? TK.remembered(rec0.projectId, name, m0.t) : null;
        mutate(sh2 => { const m = sh2.marks[i]; m.name = name; if (known) { m.price = known.price; if (!m.code && known.code) m.code = known.code; } });
        if (known) BW.toast(`Used the ${TK.fmtPrice(known.price)}/${TK.UNIT[m0.t]} price from another ${name}`);
      });
      side.querySelectorAll('[data-price]').forEach(inp => inp.onchange = () => {
        const v = TK.readPrice(inp.value);
        if (v === undefined) { BW.toast('Enter a price like 12.50'); return; }
        const i = +inp.dataset.price;
        mutate(sh2 => { sh2.marks[i].price = v; });
      });
      const hI = side.querySelector('#pvH'), tI = side.querySelector('#pvT');
      if (hI) hI.onchange = () => { const v = parseFt(hI.value); if (v > 0) mutate(s2 => { s2.height = v; }); else BW.toast('Enter a height like 12\' 0"'); };
      if (tI) tI.onchange = () => { const v = parseFt(tI.value); if (v > 0) mutate(s2 => { s2.thick = v; }); else BW.toast('Enter a thickness like 6"'); };
      const cp = side.querySelector('[data-copy]');
      if (cp) cp.onclick = () => {
        const txt = marks.map((m, i) => { const c = TK.cost(m, sh); return `${m.name || (m.t === 'len' ? 'Length' : m.t === 'area' ? 'Area' : 'Count') + ' ' + (i + 1)}\t${valueOf(m)}${TK.hasPrice(m) ? `\t${TK.fmtPrice(m.price)}/${TK.UNIT[m.t]}\t${c == null ? '' : BW.money(c)}` : ''}`; }).join('\n');
        navigator.clipboard.writeText(`${rec0.title}\n${txt}`).then(() => BW.toast('Measurements copied'), () => BW.toast('Copy was blocked here'));
      };
      side.querySelectorAll('[data-3d]').forEach(b => b.onclick = open3d);
      const sc2 = side.querySelector('[data-savecount]'); if (sc2) sc2.onclick = finish;
    }

    /* ---- toolbar ---- */
    function setTool(k) {
      if (chain.length && k !== tool) { if (['len', 'area', 'count'].includes(tool)) finish(); chain = []; }
      tool = k; S.tool = k;
      root.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === k));
      const d = TOOLS.find(x => x[0] === k);
      hint.textContent = d ? d[3] : '';
      pv.dataset.tool = k;
      draw(); panel();
    }
    async function openScale() {
      if (ro) return;
      const opts = [['', 'Choose a scale…'], ...(rec0.kind === 'pdf' ? [...ARCH.map(([l, x]) => ['a' + x, `${l} = 1'-0"`]), ...ENG.map(n => ['e' + n, `1" = ${n}'`])] : []), ['cal', 'Calibrate from a known dimension']];
      const v = await ask({
        title: 'Sheet scale', ok: 'Use this scale',
        body: `<p class="mute sm">${rec0.kind === 'pdf' ? 'Drawing scales assume the PDF is full size. If the set was printed half size, calibrate instead.' : 'Images have no built-in size, so calibrate from a dimension shown on the drawing.'}</p>`,
        fields: [{ k: 's', l: 'Scale', opts, v: '' }],
      });
      if (!v || !v.s) return;
      if (v.s === 'cal') { setTool('cal'); return; }
      const x = +v.s.slice(1), arch = v.s[0] === 'a';
      const lbl = arch ? `${ARCH.find(a => a[1] === x)[0]} = 1'-0"` : `1" = ${x}'`;
      mutate(sh => { sh.ftPerUnit = arch ? 1 / (72 * x) : x / 72; sh.scaleLabel = lbl; });
      BW.toast(`Scale set to ${lbl}`);
    }
    function open3d() {
      S.mode = '3d'; BW.app.render();
    }
    root.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
    root.querySelector('[data-back]').onclick = () => { S.open = null; BW.app.render(); };
    root.querySelector('[data-fit]').onclick = fit;
    root.querySelector('[data-undo]').onclick = doUndo;
    root.querySelector('[data-scale]').onclick = openScale;
    root.querySelectorAll('.pvbar [data-3d]').forEach(b => b.onclick = open3d);
    const ps = root.querySelector('#pvPage');
    if (ps) ps.onchange = () => { S.page = +ps.value; BW.app.render(); };

    /* ---- pointer: pan, pinch, click ---- */
    const ptrs = new Map();
    let drag = null, pinch = null, space = false;
    pv.addEventListener('pointerdown', e => {
      pv.focus({ preventScroll: true });
      try { pv.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ }
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        pinch = { d: Math.hypot(b[0] - a[0], b[1] - a[1]), s: t.s, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 };
        drag = null; return;
      }
      drag = { x: e.clientX, y: e.clientY, tx: t.x, ty: t.y, moved: false, pan: tool === 'pan' || e.button === 1 || e.button === 2 || space, target: e.target };
    });
    pv.addEventListener('pointermove', e => {
      if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinch && ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
        zoomAt((pinch.s * d / pinch.d) / t.s, pinch.mx, pinch.my);
        return;
      }
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) > 5) drag.moved = true;
        if (drag.moved) { t.x = drag.tx + dx; t.y = drag.ty + dy; apply(); }
        return;
      }
      if (e.pointerType === 'mouse' && tool !== 'pan') { const q = toPage(e.clientX, e.clientY); hover = snap(q, e.altKey); draw(); }
    });
    const up = e => {
      ptrs.delete(e.pointerId);
      if (ptrs.size < 2) pinch = null;
      if (drag && !drag.moved && e.button === 0 && !space) {
        if (tool === 'erase') erase(drag.target);
        else if (tool !== 'pan') click(toPage(e.clientX, e.clientY), e);
      }
      if (drag && drag.moved) sharpenSoon();
      drag = null;
    };
    pv.addEventListener('pointerup', up);
    pv.addEventListener('pointercancel', e => { ptrs.delete(e.pointerId); pinch = null; drag = null; });
    pv.addEventListener('pointerleave', () => { hover = null; draw(); });
    pv.addEventListener('contextmenu', e => e.preventDefault());
    pv.addEventListener('dblclick', e => { e.preventDefault(); if (tool === 'wall') { chain = []; draw(); } else if (tool !== 'count') finish(); });
    pv.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0015)), e.clientX, e.clientY); }, { passive: false });
    pv.addEventListener('keydown', e => {
      if (e.key === 'Escape') { if (chain.length) { e.stopPropagation(); chain = []; draw(); panel(); } return; }
      if (e.key === 'Enter') { e.preventDefault(); if (tool === 'wall') { chain = []; draw(); } else finish(); }
      if (e.key === 'Backspace' && chain.length) { e.preventDefault(); chain.pop(); draw(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); }
      if (e.key === ' ') { space = true; e.preventDefault(); }
      if (e.key === '+' || e.key === '=') zoomAt(1.25, pv.getBoundingClientRect().left + pv.clientWidth / 2, pv.getBoundingClientRect().top + pv.clientHeight / 2);
      if (e.key === '-') zoomAt(.8, pv.getBoundingClientRect().left + pv.clientWidth / 2, pv.getBoundingClientRect().top + pv.clientHeight / 2);
    });
    pv.addEventListener('keyup', e => { if (e.key === ' ') space = false; });
    const ro2 = new ResizeObserver(() => { if (ready && !drag) { apply(); } });
    ro2.observe(pv);

    setTool(tool);
    panel();
    return {
      key: id + ':' + page, root,
      refresh() { draw(); if (!side.contains(document.activeElement)) panel(); },
      destroy() { ro2.disconnect(); if (task) task.cancel(); },
    };
  }
})(window.BW);
