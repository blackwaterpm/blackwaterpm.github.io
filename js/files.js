/* Blackwater PM — file storage for plans and a lazy script loader.
   On the shared page files go to the artifact's asset store (only Editors and the owner may upload);
   anywhere else they stay in this browser's IndexedDB. Records keep { fileId, fileStore }. */
(function (BW) {
  const F = BW.files = {};
  let assetsP = null;
  F.assets = () => assetsP || (assetsP = (window.claude && typeof window.claude.use === 'function')
    ? Promise.resolve(window.claude.use('assets')).catch(() => null) : Promise.resolve(null));

  /* ---- IndexedDB (local mode) ---- */
  let idbP = null;
  const idb = () => idbP || (idbP = new Promise((res, rej) => {
    try {
      const r = indexedDB.open('bw-files', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('f');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  }));
  const tx = async (mode, fn) => {
    const d = await idb();
    return new Promise((res, rej) => {
      const t = d.transaction('f', mode);
      const req = fn(t.objectStore('f'));
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
    });
  };

  const TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
  F.typeOf = file => file.type && Object.values(TYPES).includes(file.type) ? file.type : TYPES[(file.name.split('.').pop() || '').toLowerCase()] || '';

  /** Can this viewer upload? Resolves { ok, why }. */
  F.canUpload = async () => {
    if (!BW.sync.shared) return { ok: true };
    if (BW.sync.readOnly) return { ok: false, why: 'You have view-only access.' };
    const a = await F.assets();
    return a ? { ok: true } : { ok: false, why: 'Only Editors can upload plans on the shared page. Ask the owner to make you an Editor.' };
  };

  /** Store a Blob. Resolves { fileId, fileStore }. */
  F.put = async (blob, type) => {
    if (BW.sync.shared) {
      const a = await F.assets();
      if (!a) throw { code: 'not_granted', message: 'Only Editors can upload plans on the shared page.' };
      const r = await a.upload(blob, type ? { type } : undefined);
      return { fileId: r.id, fileStore: 'asset' };
    }
    const id = 'L' + BW.uid() + BW.uid();
    const val = BW.lock && BW.lock.key ? await BW.lock.encBlob(blob) : blob;
    await tx('readwrite', s => s.put(val, id));
    return { fileId: id, fileStore: 'local' };
  };

  const urls = new Map();
  /** A URL the page can load, or '' when the file is not reachable from here. */
  F.url = async (id, store) => {
    if (!id) return '';
    if (store === 'asset') return '/_blob/' + id;
    if (urls.has(id)) return urls.get(id);
    try {
      const val = await tx('readonly', s => s.get(id));
      if (!val) return '';
      const blob = val.enc ? await BW.lock.decBlob(val) : val;
      const u = URL.createObjectURL(blob);
      urls.set(id, u);
      return u;
    } catch (e) { return ''; }
  };
  F.bytes = async (id, store) => {
    const u = await F.url(id, store);
    if (!u) throw new Error('This file is not available here. It may have been uploaded in another browser.');
    const r = await fetch(u);
    if (!r.ok) throw new Error('The file could not be loaded (' + r.status + ').');
    return r.arrayBuffer();
  };
  /** Encrypt plan files saved before the password lock was turned on. */
  F.encryptAll = async () => {
    if (!BW.lock || !BW.lock.key) return 0;
    const keys = await tx('readonly', s => s.getAllKeys());
    let n = 0;
    for (const k of keys || []) {
      const v = await tx('readonly', s => s.get(k));
      if (v instanceof Blob) { const e = await BW.lock.encBlob(v); await tx('readwrite', s => s.put(e, k)); n++; }
    }
    return n;
  };
  F.remove = async (id, store) => {
    if (!id) return;
    try {
      if (store === 'asset') { const a = await F.assets(); if (a) await a.delete(id); }
      else await tx('readwrite', s => s.delete(id));
    } catch (e) { /* leave orphaned file rather than block the delete */ }
  };

  /* ---- scripts from the allowed CDNs, loaded once when a tool first needs them ---- */
  const loaded = new Map();
  BW.loadScript = src => {
    if (!loaded.has(src)) loaded.set(src, new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.async = false; s.crossOrigin = 'anonymous';
      s.onload = res;
      s.onerror = () => { loaded.delete(src); rej(new Error('Could not load ' + src.split('/').slice(-1)[0])); };
      document.head.appendChild(s);
    }));
    return loaded.get(src);
  };
  BW.LIB = {
    pdf: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
    pdfWorker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
    three: 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js',
    orbit: 'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js',
    pdflib: 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
  };
  /* pdf.js runs its worker code on the page (the artifact frame only allows workers from its own files). */
  BW.loadPdf = async () => {
    await BW.loadScript(BW.LIB.pdf);
    await BW.loadScript(BW.LIB.pdfWorker);
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = BW.LIB.pdfWorker;
    return window.pdfjsLib;
  };
  BW.loadPdfLib = async () => { await BW.loadScript(BW.LIB.pdflib); return window.PDFLib; };
  BW.loadThree = async () => {
    await BW.loadScript(BW.LIB.three);
    await BW.loadScript(BW.LIB.orbit);
    return window.THREE;
  };
})(window.BW);
