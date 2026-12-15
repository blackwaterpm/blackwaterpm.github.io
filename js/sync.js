/* Blackwater PM — shared database sync.
   When the app runs as a Claude artifact with the `db` capability, every record is one document
   (`<collection>/<id>`, plus `meta/settings`) that all teammates read and write live.
   Anywhere else (localhost, a file server) the app falls back to this browser's localStorage. */
(function (BW) {
  const S = BW.sync = {
    shared: false, ready: false, readOnly: false, uid: null, user: null, remote: null,
    last: {},          // last[col][id] = JSON of what the store holds, as far as we know
    lastMeta: null,
    pending: 0, failed: false, stale: false,
  };

  const META = 'meta/settings';
  const metaBody = d => ({ company: d.settings.company, sample: !!d.settings.sample, costCodes: d.costCodes });
  const clone = o => JSON.parse(JSON.stringify(o));
  const wait = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- status pill in the top bar ---------- */
  function status() {
    const el = document.getElementById('syncState');
    if (!el) return;
    let t, c;
    if (!S.shared) { t = 'This browser only'; c = 'mute'; }
    else if (S.readOnly) { t = 'View only'; c = 'mute'; }
    else if (S.failed) { t = 'Not saved, retrying'; c = 'bad'; }
    else if (S.pending) { t = `Saving ${S.pending}…`; c = 'warn'; }
    else if (S.stale) { t = 'Reconnecting…'; c = 'warn'; }
    else { t = 'Saved for the team'; c = 'ok'; }
    el.className = 'sync ' + c;
    el.textContent = t;
    el.title = S.shared ? 'Data is stored in the shared project database. Everyone with access sees changes live.' : 'Data is stored in this browser. Export a backup in Settings to move it.';
  }
  S.status = status;

  /* ---------- connect ---------- */
  S.connect = async () => {
    if (!(window.claude && typeof window.claude.use === 'function')) return false;
    let rdb = null;
    try { rdb = await Promise.race([window.claude.use('db'), wait(20000).then(() => null)]); } catch (e) { rdb = null; }
    if (!rdb) return false;
    S.remote = rdb; S.shared = true;
    try {
      const u = await window.claude.use('user');
      if (u) {
        S.user = u;
        S.uid = await u.id().catch(() => null);
        const w = await (u.can ? u.can('data.write') : null);
        if (w === false) S.readOnly = true;
      }
    } catch (e) { /* identity is optional */ }
    if (S.readOnly) document.body.classList.add('ro');
    return true;
  };

  /* ---------- initial load + live subscriptions ---------- */
  S.subscribe = onFirstLoad => new Promise(resolve => {
    const d = { settings: { company: 'Blackwater Construction Group', sample: false }, costCodes: BW.COST_CODES.slice() };
    for (const c of BW.COLLECTIONS) { d[c] = []; S.last[c] = {}; }
    BW.db.d = d;
    const cols = [...BW.COLLECTIONS, META];
    const confirmed = new Set();
    let done = false, metaExists = false;
    const finish = () => { if (done) return; done = true; clearTimeout(timer); S.ready = true; status(); resolve({ empty: !metaExists && BW.COLLECTIONS.every(c => !BW.db.d[c].length) }); };
    const timer = setTimeout(() => { S.stale = true; finish(); BW.toast('The shared database is slow to answer. Showing what has loaded so far.'); }, 12000);
    const seen = (key, snap) => {
      if (!snap.metadata.fromCache) { confirmed.add(key); if (S.stale && confirmed.size === cols.length) { S.stale = false; status(); } }
      if (!done && confirmed.size === cols.length) finish();
      else if (done) S.renderSoon();
    };
    for (const col of BW.COLLECTIONS) {
      S.remote.collection(col).onSnapshot(snap => { merge(col, snap.docs); seen(col, snap); },
        err => { S.stale = true; status(); console.warn('db', col, err && err.code); });
    }
    S.remote.doc(META).onSnapshot(snap => {
      if (snap.exists) {
        metaExists = true;
        const v = snap.data();
        const j = JSON.stringify(v);
        if (JSON.stringify(metaBody(BW.db.d)) === S.lastMeta || S.lastMeta === null) {
          BW.db.d.settings = { company: v.company || 'Blackwater Construction Group', sample: !!v.sample };
          BW.db.d.costCodes = Array.isArray(v.costCodes) && v.costCodes.length ? clone(v.costCodes) : BW.COST_CODES.slice();
          S.lastMeta = j;
        }
      }
      seen(META, snap);
    }, err => { S.stale = true; status(); console.warn('db meta', err && err.code); });
    S.onFirstLoad = onFirstLoad;
  });

  /* Three-way merge: take the store's version unless this browser has an edit it hasn't written yet. */
  function merge(col, docs) {
    const L = S.last[col];
    const remote = new Map(docs.map(s => [s.id, s.data()]));
    const out = [], have = new Set();
    for (const r of BW.db.d[col]) {
      have.add(r.id);
      const dirty = L[r.id] !== JSON.stringify(r);
      if (remote.has(r.id)) {
        if (dirty) out.push(r);
        else { const v = clone(remote.get(r.id)); out.push(v); L[r.id] = JSON.stringify(v); }
      } else if (dirty) out.push(r);          // created here, not written yet
      else delete L[r.id];                    // deleted by someone else
    }
    for (const [id, v] of remote) {
      if (have.has(id) || id in L) continue;  // `id in L` without a local copy = our delete in flight
      const c = clone(v); if (!c.id) c.id = id;
      out.push(c); L[id] = JSON.stringify(c);
    }
    BW.db.d[col] = out;
  }

  /* ---------- write what changed ---------- */
  let timer = null, flushing = false, again = false, warnedRO = false;
  S.schedule = () => { clearTimeout(timer); timer = setTimeout(S.flush, 250); };

  S.flush = async () => {
    if (!S.ready || !S.shared) return;
    if (S.readOnly) {
      if (!warnedRO) { warnedRO = true; BW.toast('You have view-only access. Ask the owner for Contributor access to make changes.'); }
      return;
    }
    if (flushing) { again = true; return; }
    flushing = true;
    const ops = [];
    for (const col of BW.COLLECTIONS) {
      const L = S.last[col], live = new Set();
      for (const r of BW.db.d[col]) {
        if (!r.id) r.id = BW.uid();
        live.add(r.id);
        const j = JSON.stringify(r);
        if (L[r.id] !== j) ops.push({ k: 'set', col, id: r.id, j });
      }
      for (const id in L) if (!live.has(id)) ops.push({ k: 'del', col, id });
    }
    const mj = JSON.stringify(metaBody(BW.db.d));
    if (mj !== S.lastMeta) ops.push({ k: 'meta', j: mj });
    S.pending = ops.length; S.failed = false; status();

    const run = async op => {
      for (let attempt = 0; attempt < 6; attempt++) {
        try {
          if (op.k === 'set') { await S.remote.doc(`${op.col}/${op.id}`).set(JSON.parse(op.j)); S.last[op.col][op.id] = op.j; }
          else if (op.k === 'del') { await S.remote.doc(`${op.col}/${op.id}`).delete(); delete S.last[op.col][op.id]; }
          else { await S.remote.doc(META).set(JSON.parse(op.j)); S.lastMeta = op.j; }
          return true;
        } catch (e) {
          const code = e && e.code;
          if (code === 'invalid_argument' && attempt === 0 && op.k !== 'del') {
            // Most often: this viewer may not write. Confirm once with the user capability.
            const w = S.user && S.user.can ? await S.user.can('data.write').catch(() => null) : null;
            if (w === false || w === null) { S.readOnly = true; document.body.classList.add('ro'); return false; }
            return false;
          }
          if (code === 'quota_exceeded') { BW.toast('The shared database is full. Delete old records (time entries, logs) to make room.'); return false; }
          if (code === 'revoked' || code === 'not_granted') { S.failed = true; return false; }
          await wait(code === 'resource_exhausted' ? 1500 * (attempt + 1) : 400 + Math.random() * 600);
        }
      }
      return false;
    };

    let i = 0, failures = 0;
    const lane = async () => { while (i < ops.length) { const op = ops[i++]; if (!(await run(op))) failures++; S.pending = Math.max(0, S.pending - 1); if (S.pending % 25 === 0) status(); } };
    await Promise.all(Array.from({ length: Math.min(6, ops.length) }, lane));
    S.pending = 0;
    S.failed = failures > 0 && !S.readOnly;
    status();
    flushing = false;
    if (S.readOnly && !warnedRO) { warnedRO = true; BW.toast('You have view-only access. Ask the owner for Contributor access to make changes.'); BW.app.render(); }
    if (S.failed) { BW.toast(`${failures} change${failures > 1 ? 's were' : ' was'} not saved. Retrying shortly.`); setTimeout(S.flush, 8000); }
    if (again) { again = false; S.schedule(); }
  };

  /* ---------- re-render on teammates' changes, without stealing focus ---------- */
  let rt = null;
  S.renderSoon = () => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      const a = document.activeElement;
      if (a && a.closest && a.closest('#view') && a.matches('input, textarea, select')) {
        a.addEventListener('blur', () => S.renderSoon(), { once: true });
        return;
      }
      if (BW.app) BW.app.render();
    }, 200);
  };

  /* Display name for a stored user id (names are resolved fresh, never stored). */
  S.nameOf = async id => {
    if (!id || !S.user || !S.user.profiles) return '';
    try { const ps = await S.user.profiles([id]); return (ps[id] && ps[id].name) || ''; } catch (e) { return ''; }
  };

  window.addEventListener('beforeunload', e => { if (S.shared && (S.pending || timer && !S.ready)) { e.preventDefault(); } });
})(window.BW);
