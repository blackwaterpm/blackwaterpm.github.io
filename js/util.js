/* Blackwater PM — shared helpers: dates, money, escaping, icons, UI primitives */
window.BW = window.BW || {};
(function (BW) {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 8);

  /* ---------- dates (all ISO yyyy-mm-dd, local) ---------- */
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
  const today = () => iso(new Date());
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
  // Workday index: Monday-Friday counted continuously from a fixed Monday epoch.
  const EPOCH = new Date(2000, 0, 3); // a Monday
  const dayNum = s => Math.round((parse(s) - EPOCH) / 864e5);
  const wd = s => { const n = dayNum(s); const w = Math.floor(n / 7); const r = n - w * 7; return w * 5 + Math.min(r, 5); };
  const fromWd = i => { const w = Math.floor(i / 5); const r = i - w * 5; const d = new Date(EPOCH); d.setDate(d.getDate() + w * 7 + r); return iso(d); };
  const nextWorkday = s => fromWd(wd(s));
  const addWorkdays = (s, n) => fromWd(wd(s) + n);
  const dow = s => parse(s).getDay();
  const startOfWeek = s => addDays(s, -((dow(s) + 6) % 7)); // Monday
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const fmtDate = (s, withYear) => {
    if (!s) return '';
    const d = parse(s);
    const y = withYear === undefined ? d.getFullYear() !== new Date().getFullYear() : withYear;
    return `${MONTHS[d.getMonth()]} ${d.getDate()}${y ? ', ' + d.getFullYear() : ''}`;
  };
  const fmtDay = s => s ? `${DAYS[dow(s)]} ${fmtDate(s)}` : '';
  const rel = s => {
    if (!s) return '';
    const n = diffDays(today(), s);
    if (n === 0) return 'today';
    if (n === 1) return 'tomorrow';
    if (n === -1) return 'yesterday';
    return n > 0 ? `in ${n} days` : `${-n} days ago`;
  };

  /* ---------- numbers ---------- */
  const money = (n, opts = {}) => {
    n = Number(n) || 0;
    if (opts.short) {
      const a = Math.abs(n);
      const s = a >= 1e6 ? (a / 1e6).toFixed(a >= 1e7 ? 1 : 2) + 'M' : a >= 1e3 ? Math.round(a / 1e3) + 'K' : Math.round(a);
      return (n < 0 ? '−$' : '$') + s;
    }
    const s = Math.round(Math.abs(n)).toLocaleString('en-US');
    return (n < 0 ? '−$' : '$') + s;
  };
  const num = n => (Number(n) || 0).toLocaleString('en-US');
  const pct = (n, d = 0) => `${(Number(n) || 0).toFixed(d)}%`;
  const lc = s => /^[A-Z]{2,}/.test(s) ? s : String(s).toLowerCase(); // keeps "RFIs" as is
  BW.lc = lc;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const sum = (arr, f) => arr.reduce((t, x) => t + (Number(typeof f === 'function' ? f(x) : x[f]) || 0), 0);

  /* ---------- seeded random for sample data ---------- */
  const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

  /* ---------- icons (stroke paths, 24 grid) ---------- */
  const ICONS = {
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
    cube: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
    ruler: '<path d="M3 17 17 3l4 4L7 21z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>',
    pay: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9v.01M18 15v.01"/>',
    walk: '<circle cx="13" cy="4" r="2"/><path d="m9 21 2-6 3 3v3M7 12l3-4h4l2 4M10 8l-1 5"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-.5a6 6 0 0 1-5-2.7L3 15a1.6 1.6 0 0 1 2.5-2L8 15"/>',
    area: '<path d="M4 6 14 4l6 8-5 8-11-3z"/>',
    count: '<circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="7" r="2.5"/><circle cx="7" cy="17" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
    wall: '<path d="M3 5h18v14H3zM3 10h18M3 15h18M9 5v5M15 10v5M9 15v4"/>',
    door: '<path d="M5 21V4h10v17M3 21h18"/><path d="M15 4l4 2v15"/><circle cx="12" cy="13" r=".8"/>',
    window: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M12 4v16M4 12h16"/>',
    erase: '<path d="m7 21-4-4L14 6l6 6-9 9z"/><path d="M11 21h10"/>',
    scale: '<path d="M3 12h18M3 9v6M21 9v6M8 11v2M13 11v2M17 11v2"/>',
    fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-9 8"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    check: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m8 12 3 3 5-6"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c2 .7 3.2 2.5 3.6 5.2"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    truck: '<path d="M3 17V7h11v10M14 10h4l3 3v4h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7 16v-3M12 16V8M17 16v-6"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
    gantt: '<path d="M3 4v16"/><rect x="6" y="5" width="8" height="3" rx="1"/><rect x="9" y="10.5" width="10" height="3" rx="1"/><rect x="13" y="16" width="7" height="3" rx="1"/>',
    dollar: '<path d="M12 2v20M17 6.5c-1-1.3-2.8-2-5-2-2.8 0-4.5 1.4-4.5 3.4 0 4.6 10 2.4 10 7.2 0 2-1.9 3.4-5 3.4-2.4 0-4.3-.8-5.3-2.2"/>',
    rfi: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.8-.9 1.4V14M12 17.2v.1"/>',
    submittal: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 11h6M9 15h4"/>',
    swap: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
    book: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11M9 8h6"/>',
    punch: '<path d="m3 6 2 2 3-3M3 13l2 2 3-3M11 7h10M11 14h10M11 20h10"/>',
    shield: '<path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z"/><path d="m9 12 2 2 4-4"/>',
    meeting: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
    doc: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
    swatch: '<circle cx="12" cy="12" r="9"/><circle cx="8.5" cy="10" r="1.2"/><circle cx="12" cy="7.5" r="1.2"/><circle cx="15.5" cy="10" r="1.2"/><path d="M12 21c-1.5 0-2-1-2-2s1-2 2.5-2H15a3 3 0 0 0 3-3"/>',
    wrench: '<path d="M15 4a5 5 0 0 0-4.6 6.9L3.5 17.8a1.8 1.8 0 0 0 2.6 2.6l6.9-6.9A5 5 0 0 0 20 9l-3 1-2-2 1-3a5 5 0 0 0-1-1z"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    contract: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 16c1.5-2 2.5-2 3 0s1.5 2 3 0M9 9h5"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    download: '<path d="M12 4v11m-4-4 4 4 4-4M5 20h14"/>',
    upload: '<path d="M12 16V5m-4 4 4-4 4 4M5 20h14"/>',
    print: '<path d="M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z"/>',
    home: '<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z"/>',
    alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.1"/>',
    arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
    board: '<rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="11" rx="1"/><rect x="17" y="4" width="4" height="7" rx="1"/>',
    table: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 9h18M3 14h18M9 4v16"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
    left: '<path d="m15 6-6 6 6 6"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
    flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  };
  const icon = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;

  /* ---------- status tones ---------- */
  const TONES = {
    ok: ['Active', 'Approved', 'Approved as noted', 'Closed', 'Answered', 'Paid', 'Executed', 'Complete', 'Done', 'Pass', 'Resolved', 'Installed', 'Available', 'Selected'],
    warn: ['Open', 'Pending', 'On hold', 'Awaiting client', 'In progress', 'Ready for review', 'Out for signature', 'Sent', 'In review', 'Scheduled', 'Ordered', 'In use', 'Corrective action', 'Medium'],
    bad: ['Rejected', 'Revise & resubmit', 'Fail', 'Overdue', 'Incident', 'High', 'Maintenance', 'Void'],
    info: ['Bid', 'Pre-construction', 'Submitted', 'Draft', 'To do', 'Toolbox talk', 'Inspection', 'Observation'],
  };
  const tone = s => { for (const k in TONES) if (TONES[k].includes(s)) return k; return 'mute'; };
  const pill = (s, t) => s ? `<span class="pill ${t || tone(s)}">${esc(s)}</span>` : '';

  /* ---------- toasts with undo ---------- */
  function toast(msg, undo) {
    const host = $('#toasts');
    const el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button class="btn ghost sm" type="button">Undo</button>' : ''}`;
    host.appendChild(el);
    let done = false;
    const close = () => { if (done) return; done = true; el.classList.add('out'); setTimeout(() => el.remove(), 250); };
    if (undo) el.querySelector('button').onclick = () => { undo(); close(); };
    setTimeout(close, undo ? 7000 : 3200);
  }

  /* ---------- confirm dialog ---------- */
  function confirmBox(title, body, okLabel = 'Delete') {
    return new Promise(res => {
      const d = document.createElement('dialog');
      d.className = 'dlg';
      d.innerHTML = `<form method="dialog"><h3>${esc(title)}</h3><p>${esc(body)}</p><div class="row end"><button class="btn" value="no">Cancel</button><button class="btn danger" value="yes">${esc(okLabel)}</button></div></form>`;
      document.body.appendChild(d);
      d.addEventListener('close', () => { res(d.returnValue === 'yes'); d.remove(); });
      d.showModal();
    });
  }

  /* ---------- CSV export ---------- */
  function downloadCSV(name, headers, rows) {
    const q = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
    const csv = [headers.map(q).join(','), ...rows.map(r => r.map(q).join(','))].join('\r\n');
    download(name.replace(/[^\w.-]+/g, '-') + '.csv', csv, 'text/csv');
  }
  async function download(filename, text, type = 'application/json') {
    // Inside a Claude artifact, files go through the `downloads` capability (the frame blocks <a download>).
    if (window.claude && typeof window.claude.use === 'function') {
      const dl = await window.claude.use('downloads').catch(() => null);
      if (dl) {
        try { await dl.save({ filename, data: text }); toast(`Saved ${filename}`); }
        catch (e) { if (!e || e.code !== 'declined') toast('This file could not be saved here.'); }
        return;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* Print where the browser allows it; inside a Claude artifact (no window.print) save a printable HTML copy instead. */
  async function printView(el, title) {
    if (!(window.claude && typeof window.claude.use === 'function')) { window.print(); return; }
    let css = '';
    try { css = await (await fetch('css/app.css')).text(); } catch (e) { /* unstyled copy is still readable */ }
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}\nbody{overflow:auto;padding:24px}.btn,.seg,.toolbar .chips{display:none!important}</style></head><body>${el.innerHTML}<p class="foot mute">Printed ${esc(fmtDay(today()))}</p></body></html>`;
    await download(`${title.toLowerCase().replace(/\s+/g, '-')}-${today()}.html`, html, 'text/html');
  }

  Object.assign(BW, { printView, $, $$, esc, uid, iso, parse, today, addDays, diffDays, wd, fromWd, nextWorkday, addWorkdays, dow, startOfWeek, MONTHS, DAYS, fmtDate, fmtDay, rel, money, num, pct, clamp, sum, rng, icon, tone, pill, toast, confirmBox, downloadCSV, download });
})(window.BW);
