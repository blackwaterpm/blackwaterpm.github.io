/* Blackwater PM — password lock for copies hosted outside Claude (GitHub Pages, a local server).
   - The real job data ships only as data/real.enc.json: AES-256-GCM, key from the company password with PBKDF2-SHA-256.
   - Everything this browser saves (records in localStorage, plan files in IndexedDB) is encrypted with a random
     per-browser data key. That key is stored wrapped (encrypted) with the password, never in the clear.
   - Unlocking keeps the keys in sessionStorage, so closing the tab, Lock, or an hour without use locks it again.
   Inside Claude the lock is off: the artifact's own sharing decides who can open it. */
(function (BW) {
  const L = BW.lock = { on: false, key: null, plain: null };
  const te = new TextEncoder(), td = new TextDecoder();
  const ITER = 600000;
  const LOCAL = 'bw-lock', SESSION = 'bw-unlock', DATA = 'blackwater-pm-v1';
  const IDLE_MS = 60 * 60 * 1000;

  /* ---------- crypto helpers (also used by tools/set-password.html) ---------- */
  const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const derive = async (pw, salt, iter = ITER) => {
    const base = await crypto.subtle.importKey('raw', te.encode(pw), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  };
  const seal = async (key, bytes) => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
    return { iv, ct };
  };
  const unseal = async (key, iv, ct) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
  const rawOf = async k => new Uint8Array(await crypto.subtle.exportKey('raw', k));
  const keyOf = raw => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
  L.crypto = { b64, unb64, derive, seal, unseal, ITER };

  /** Encrypt a password-protected bundle: { v, kdf, iter, salt, iv, ct }. */
  L.makeBundle = async (pw, text) => {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const { iv, ct } = await seal(await derive(pw, salt), te.encode(text));
    return { v: 1, alg: 'AES-256-GCM', kdf: 'PBKDF2-SHA-256', iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
  };

  /* ---------- data saved in this browser ---------- */
  /** Encrypt a string for storage, or return it as is when the lock is off. */
  L.encText = async s => { if (!L.key) return s; const { iv, ct } = await seal(L.key, te.encode(s)); return `enc1:${b64(iv)}:${b64(ct)}`; };
  L.decText = async s => { if (!s || !s.startsWith('enc1:')) return s; const [, iv, ct] = s.split(':'); return td.decode(await unseal(L.key, unb64(iv), unb64(ct))); };
  L.encBlob = async blob => { const { iv, ct } = await seal(L.key, new Uint8Array(await blob.arrayBuffer())); return { enc: 1, iv, ct, type: blob.type }; };
  L.decBlob = async v => new Blob([await unseal(L.key, v.iv, v.ct)], { type: v.type || '' });

  let chain = Promise.resolve();
  /** Save the records. Writes go in order; the latest one wins. */
  L.writeData = json => {
    if (!L.on) { localStorage.setItem(DATA, json); return chain; }
    chain = chain.then(async () => localStorage.setItem(DATA, await L.encText(json))).catch(() => BW.toast && BW.toast('Could not save: browser storage is full or blocked. Export a backup in Settings.'));
    return chain;
  };
  /** The records as saved (decrypted at unlock). */
  L.readData = () => (L.on ? L.plain : localStorage.getItem(DATA));

  /* ---------- unlocking ---------- */
  const runScript = src => new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    s.onload = () => { URL.revokeObjectURL(s.src); res(); };
    s.onerror = () => rej(new Error('Could not run the job data'));
    document.head.appendChild(s);
  });
  async function openBundle(bundle, bundleKey) {
    const src = td.decode(await unseal(bundleKey, unb64(bundle.iv), unb64(bundle.ct)));
    await runScript(src);
  }
  async function finish(bundleKey, dataKey) {
    L.key = dataKey;
    sessionStorage.setItem(SESSION, JSON.stringify({ bk: b64(await rawOf(bundleKey)), dk: b64(await rawOf(dataKey)) }));
    const stored = localStorage.getItem(DATA);
    L.plain = await L.decText(stored);
    if (stored && !stored.startsWith('enc1:')) await L.writeData(stored); // records saved before the lock: encrypt them now
    if (BW.files && BW.files.encryptAll) BW.files.encryptAll().catch(() => {});
  }
  /** Unwrap this browser's data key with the password, or make one the first time. Throws 'old' if it was wrapped with another password. */
  async function dataKeyFor(pw) {
    const saved = JSON.parse(localStorage.getItem(LOCAL) || 'null');
    if (!saved) {
      const dk = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
      await wrap(pw, dk);
      return dk;
    }
    try { return await keyOf(await unseal(await derive(pw, unb64(saved.salt), saved.iter), unb64(saved.iv), unb64(saved.wk))); }
    catch (e) { throw Object.assign(new Error('old'), { code: 'old' }); }
  }
  async function wrap(pw, dk) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const { iv, ct } = await seal(await derive(pw, salt), await rawOf(dk));
    localStorage.setItem(LOCAL, JSON.stringify({ v: 1, iter: ITER, salt: b64(salt), iv: b64(iv), wk: b64(ct) }));
  }
  async function wipeLocal() {
    localStorage.removeItem(DATA); localStorage.removeItem(LOCAL);
    await new Promise(res => { const r = indexedDB.deleteDatabase('bw-files'); r.onsuccess = r.onerror = r.onblocked = () => res(); });
  }

  function screen(bundle) {
    return new Promise(resolve => {
      const el = document.createElement('div');
      el.className = 'lockscr';
      el.innerHTML = `<form class="lockbox" autocomplete="on">
        <img src="img/bw-logo-dark.png" alt="Blackwater Construction Group" class="locklogo">
        <h1>Project database</h1>
        <p class="lockmsg">Enter the company password to open the job data.</p>
        <input type="text" name="username" value="Blackwater PM" autocomplete="username" hidden>
        <label for="lockPw">Password</label>
        <input type="password" id="lockPw" autocomplete="current-password" required>
        <div class="lockold" hidden><label for="lockOld">Previous password</label><input type="password" id="lockOld" autocomplete="off"></div>
        <p class="lockerr" role="alert"></p>
        <button class="btn primary" type="submit">Unlock</button>
        <button class="btn ghost lockwipe" type="button" hidden>Start fresh on this browser</button>
        <p class="locknote">The job data on this site and everything saved in this browser is encrypted. It stays unlocked until you close the tab, press Lock, or leave it unused for an hour.</p>
      </form>`;
      document.body.appendChild(el);
      const f = el.querySelector('form'), pw = el.querySelector('#lockPw'), err = el.querySelector('.lockerr'), btn = el.querySelector('[type=submit]');
      const oldBox = el.querySelector('.lockold'), old = el.querySelector('#lockOld'), wipe = el.querySelector('.lockwipe');
      pw.focus();
      let bk = null;
      f.onsubmit = async e => {
        e.preventDefault();
        err.textContent = ''; btn.disabled = true; btn.textContent = 'Unlocking…';
        try {
          if (!bk) {
            try { bk = await derive(pw.value, unb64(bundle.salt), bundle.iter); await openBundle(bundle, bk); }
            catch (x) { bk = null; throw new Error('That password is not right.'); }
          }
          let dk;
          if (!oldBox.hidden) {
            try { dk = await dataKeyFor(old.value); } catch (x) { throw new Error('That is not the previous password either.'); }
            await wrap(pw.value, dk);
          } else {
            try { dk = await dataKeyFor(pw.value); }
            catch (x) {
              oldBox.hidden = false; wipe.hidden = false; pw.readOnly = true; old.focus();
              el.querySelector('.lockmsg').textContent = 'The password has changed. Records and plans saved in this browser are still locked with the previous password. Enter it once to move them over.';
              throw new Error('');
            }
          }
          await finish(bk, dk);
          el.remove();
          resolve();
        } catch (x) {
          err.textContent = x.message; btn.disabled = false; btn.textContent = 'Unlock';
        }
      };
      wipe.onclick = async () => {
        if (!bk) return;
        wipe.textContent = 'Click again to delete what this browser saved';
        if (!wipe.dataset.sure) { wipe.dataset.sure = '1'; return; }
        await wipeLocal();
        const dk = await dataKeyFor(pw.value);
        await finish(bk, dk);
        el.remove();
        resolve();
      };
    });
  }

  /** Runs before the app starts. Resolves once the data can be read. */
  L.ready = async () => {
    if (window.claude && typeof window.claude.use === 'function') { await BW.loadScript('js/real.js').catch(() => {}); return; }
    let bundle = null;
    try { const r = await fetch('data/real.enc.json', { cache: 'no-store' }); if (r.ok) bundle = await r.json(); } catch (e) { /* no bundle */ }
    if (!bundle || !bundle.ct) return; // public copy: no job data ships with it, each browser keeps its own
    L.on = true;
    document.documentElement.classList.add('locked');
    const ss = JSON.parse(sessionStorage.getItem(SESSION) || 'null');
    let done = false;
    if (ss) {
      try {
        const bk = await keyOf(unb64(ss.bk)), dk = await keyOf(unb64(ss.dk));
        await openBundle(bundle, bk);
        await finish(bk, dk);
        done = true;
      } catch (e) { sessionStorage.removeItem(SESSION); }
    }
    if (!done) await screen(bundle);
    document.documentElement.classList.remove('locked');
    watchIdle();
  };

  L.lockNow = async () => {
    sessionStorage.removeItem(SESSION);
    await chain;
    location.reload();
  };
  function watchIdle() {
    let last = Date.now();
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(ev => window.addEventListener(ev, () => { last = Date.now(); }, { passive: true, capture: true }));
    setInterval(() => { if (Date.now() - last > IDLE_MS) L.lockNow(); }, 60000);
  }
})(window.BW = window.BW || {});
