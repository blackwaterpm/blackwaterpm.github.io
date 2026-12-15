/* Blackwater PM — time clock: clock in and out, with where it happened and the weather at that moment.
   Location: the device's GPS when the viewer allows it, otherwise the project's job site address.
   Weather: inside Claude, live from the viewer's AccuWeather connector; anywhere else (the GitHub Pages
   site), live from Open-Meteo, a free weather service that needs no key. If neither answers, the picked
   conditions or the project's daily log for that day are kept. A punch always saves first; location and
   weather are added to it as they arrive. */
(function (BW) {
  const { esc, db, icon } = BW;
  const V = BW.views;
  const WX = 'AccuWeather®';
  const CUR = 'widgets-current-claude';
  const SEARCH = 'widgets-search-claude';
  const CONDS = ['Clear', 'Partly cloudy', 'Overcast', 'Rain', 'Storms', 'Fog', 'Windy', 'Snow or ice'];
  const LS = 'bwpm-clock';
  const IN_CLAUDE = !!(window.claude && typeof window.claude.use === 'function');

  const mem = (() => { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { return {}; } })();
  const remember = o => { Object.assign(mem, o); try { localStorage.setItem(LS, JSON.stringify(mem)); } catch (e) { /* not kept */ } };
  const fmtT = iso => iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  const dur = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`; };
  const short = (v, n = 80) => v == null ? '' : String(v).replace(/\s+/g, ' ').trim().slice(0, n);
  const num = v => (typeof v === 'number' && isFinite(v)) ? v : (typeof v === 'string' && v.trim() !== '' && isFinite(+v) ? +v : null);

  /* ---------- location ---------- */
  const siteAddr = p => p ? [p.address, p.city].filter(Boolean).join(', ') : '';
  const gps = () => new Promise(res => {
    let done = false;
    const fin = v => { if (!done) { done = true; res(v); } };
    if (!navigator.geolocation) return fin(null);
    const guard = setTimeout(() => fin(null), 9000);
    try {
      navigator.geolocation.getCurrentPosition(
        pos => { clearTimeout(guard); fin({ lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6), acc: Math.round(pos.coords.accuracy || 0) }); },
        () => { clearTimeout(guard); fin(null); },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
    } catch (e) { clearTimeout(guard); fin(null); }
  });
  async function locate(p) {
    const g = await gps();
    if (g) return Object.assign({ src: 'gps' }, g);
    const a = siteAddr(p);
    return a ? { src: 'site', addr: a } : null;
  }
  const mapUrl = l => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(l.src === 'gps' ? `${l.lat},${l.lng}` : l.addr);
  const locHtml = l => {
    if (!l) return '<span class="mute">No location</span>';
    const txt = l.src === 'gps' ? `GPS ${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}${l.acc ? ` (±${l.acc} m)` : ''}` : `Job site: ${l.addr}`;
    return `<a href="${esc(mapUrl(l))}" target="_blank" rel="noopener">${esc(txt)}</a>`;
  };

  /* ---------- weather: AccuWeather through the viewer's connector ---------- */
  let mcpP = null;
  const getMcp = () => mcpP || (mcpP = (window.claude && typeof window.claude.use === 'function')
    ? Promise.race([Promise.resolve(window.claude.use('mcp')).catch(() => null), new Promise(r => setTimeout(() => r(null), 20000))])
    : Promise.resolve(null));
  const schemas = {};
  async function schemaOf(m, tool) {
    if (!schemas[tool]) { try { schemas[tool] = (await m.describeTool(WX, tool)).inputSchema || null; } catch (e) { return null; } }
    return schemas[tool];
  }
  /* Fill a tool's input from its own schema; never invent fields it does not list. */
  function buildInput(schema, ctx) {
    const props = (schema && schema.properties) || {};
    const req = (schema && schema.required) || [];
    const out = {};
    for (const [k, s] of Object.entries(props)) {
      const n = k.toLowerCase().replace(/[^a-z]/g, '');
      const t = s && s.type;
      if (/^(lat|latitude)$/.test(n)) { if (ctx.lat != null) out[k] = ctx.lat; }
      else if (/^(lon|lng|long|longitude)$/.test(n)) { if (ctx.lng != null) out[k] = ctx.lng; }
      else if (/key|locationid/.test(n)) { if (ctx.key != null) out[k] = String(ctx.key); }
      else if (/^(q|query|location|locationquery|locationname|city|address|place|search|searchtext|text|name)$/.test(n)) { if (ctx.q) out[k] = ctx.q; }
      else if (/unit|metric/.test(n)) {
        if (Array.isArray(s && s.enum)) { const im = s.enum.find(v => /imperial|^us$|^f|fahrenheit/i.test(String(v))); if (im != null) out[k] = im; }
        else if (t === 'boolean' && /metric/.test(n)) out[k] = false;
        else if (t === 'string' && /unit/.test(n)) out[k] = 'imperial';
      }
      else if (/lang/.test(n) && t === 'string') out[k] = 'en-us';
    }
    return { input: out, missing: req.filter(k => !(k in out)) };
  }
  /* Every value in a result, with the path of keys that led to it. */
  function walk(v, path, out, depth = 0) {
    if (depth > 8 || out.length > 600) return out;
    if (v && typeof v === 'object') {
      if (!Array.isArray(v) && 'Value' in v && 'Unit' in v && num(v.Value) != null) { out.push({ p: path, v: num(v.Value), u: String(v.Unit) }); return out; }
      for (const [k, x] of Object.entries(v)) walk(x, path + '/' + k, out, depth + 1);
    } else out.push({ p: path, v });
    return out;
  }
  function bodies(r) {
    const list = [];
    if (r && r.structuredContent) list.push(r.structuredContent);
    else if (r && r.payload != null && typeof r.payload === 'object') list.push(r.payload);
    for (const b of (r && r.content) || []) if (b && b.type === 'text' && b.text) { try { list.push(JSON.parse(b.text)); } catch (e) { list.push(b.text); } }
    return list;
  }
  function findKey(r) {
    const leaves = bodies(r).flatMap(b => walk(b, '', []));
    const k = leaves.find(x => /\/(key|locationkey|location_key|locationid)$/i.test(x.p) && (typeof x.v === 'string' || typeof x.v === 'number'));
    const lat = leaves.find(x => /latitude$/i.test(x.p) && num(x.v) != null);
    const lng = leaves.find(x => /longitude$/i.test(x.p) && num(x.v) != null);
    return { key: k ? k.v : null, lat: lat ? num(lat.v) : null, lng: lng ? num(lng.v) : null };
  }
  function parseWx(r) {
    const bs = bodies(r);
    const leaves = bs.filter(b => typeof b === 'object').flatMap(b => walk(b, '', []));
    const nums = leaves.filter(x => num(x.v) != null);
    const pick = (re, not) => {
      const c = nums.filter(x => re.test(x.p) && !(not && not.test(x.p)));
      return c.find(x => /imperial|fahrenheit|\/f$|mi\/h|mph/i.test(x.p + ' ' + (x.u || ''))) || c[0];
    };
    const tp = pick(/temp/i, /feel|real|dew|bulb|chill|apparent|max|min|range|past|summary|departure|index|shade/i);
    const wd = pick(/wind.*speed|speed.*wind|windspeed/i, /dir|degree|gust|chill/i) || pick(/\/wind(\/|$)/i, /dir|degree|gust|chill|speed/i);
    const hm = pick(/humidity/i, /indoor/i);
    const pp = leaves.find(x => /hasprecipitation$/i.test(x.p) && typeof x.v === 'boolean');
    const pt = leaves.find(x => /precipitationtype$/i.test(x.p) && typeof x.v === 'string' && x.v);
    const pa = pick(/precip/i, /prob|chance|percent|type|has/i);
    const cd = leaves.find(x => typeof x.v === 'string' && x.v.length < 60 && /(weathertext|conditions?|phrase|iconphrase|summary|description|\/weather)$/i.test(x.p));
    const unitOf = x => { const s = ((x && x.u) || '') + ' ' + ((x && x.p) || ''); return /metric|celsius|\/c$|\bC\b/.test(s) && !/imperial|fahrenheit/i.test(s) ? 'C' : 'F'; };
    const w = { src: 'AccuWeather', at: new Date().toISOString() };
    if (tp) { w.temp = Math.round(tp.v * 10) / 10; w.unit = unitOf(tp); }
    if (cd) w.cond = short(cd.v, 50);
    if (wd) { w.wind = Math.round(wd.v); w.windUnit = /km/i.test((wd.u || '') + wd.p) || /metric/i.test(wd.p) ? 'km/h' : 'mph'; }
    if (hm) w.hum = Math.round(hm.v);
    if (pp) w.precip = pp.v ? (pt ? short(pt.v, 20) : 'Yes') : 'None';
    else if (pa) w.precip = `${pa.v} ${short(pa.u || '', 8)}`.trim();
    if (w.temp == null && !w.cond) {
      const txt = bs.filter(b => typeof b === 'string').join(' ');
      const plain = txt ? short(new DOMParser().parseFromString(txt, 'text/html').body.textContent, 160) : '';
      if (!plain) return null;
      w.text = plain;
    }
    return w;
  }
  const WXERR = {
    off: 'Live weather works when the app is opened in Claude, so the picked or daily-log weather was kept.',
    server_not_connected: 'AccuWeather isn’t connected for you. Check claude.ai Settings → Connectors, then clock in again.',
    needs_reauth: 'AccuWeather needs to be reconnected in claude.ai Settings → Connectors.',
    not_in_manifest: 'AccuWeather is turned off for this app, so the picked or daily-log weather was kept.',
    approval_required: 'AccuWeather needs your OK for this app. Clock in or out again and allow it when Claude asks.',
    consent_required: 'AccuWeather needs your OK for this app. Clock in or out again and allow it when Claude asks.',
    blocked_by_policy: 'AccuWeather isn’t available to this app, so the picked or daily-log weather was kept.',
    selection_required: 'You have more than one AccuWeather connector. Pick one when Claude asks.',
    held_export: 'Connectors can’t run on this copy of the app, so the picked or daily-log weather was kept.',
    noplace: 'This project has no street address, so live weather had no place to look up. Add the address on the project.',
    schema: 'AccuWeather answered in a form the app couldn’t read, so the picked or daily-log weather was kept.',
    empty: IN_CLAUDE ? 'AccuWeather returned no readable weather, so the picked or daily-log weather was kept.' : 'The weather service returned nothing readable, so the picked or daily-log weather was kept.',
    nogeo: 'The job address couldn’t be found on the map and GPS was off, so the picked or daily-log weather was kept. Check the address on the project, or allow location.',
    offline: 'The weather service didn’t answer (no signal?), so the picked or daily-log weather was kept.',
  };
  let lastWx = null;
  async function liveWeather(loc, p) {
    const m = await getMcp();
    if (!m) return { err: 'off' };
    const ctx = { q: siteAddr(p) || (loc && loc.src === 'gps' ? `${loc.lat},${loc.lng}` : ''), lat: loc && loc.src === 'gps' ? loc.lat : null, lng: loc && loc.src === 'gps' ? loc.lng : null };
    if (!ctx.q && ctx.lat == null) return { err: 'noplace' };
    const call = async (tool, input, opts) => {
      try { return await m.callTool(WX, tool, input, opts); }
      catch (e) {
        if (e && e.retryable) { await new Promise(r => setTimeout(r, Math.min(e.retryAfterMs || 1500 + Math.random() * 1500, 8000))); return m.callTool(WX, tool, input, opts); }
        throw e;
      }
    };
    try {
      let sc = await schemaOf(m, CUR);
      if (!sc) {
        /* The schema is readable only once the viewer has allowed AccuWeather for this app; this first lookup asks. */
        try { await call(SEARCH, { query: ctx.q }); } catch (e) { if (!/^(tool_error|bad_request|upstream_error)$/.test(e && e.code)) throw e; }
        sc = await schemaOf(m, CUR);
        if (!sc) return { err: 'schema' };
      }
      let b = buildInput(sc, ctx);
      if (b.missing.length) {
        const ss = await schemaOf(m, SEARCH);
        const bs = buildInput(ss, ctx);
        if (!ss || bs.missing.length) return { err: 'schema' };
        const found = findKey(await call(SEARCH, bs.input, { cache: { staleTime: 7 * 864e5, gcTime: 7 * 864e5 } }));
        if (found.key != null) ctx.key = found.key;
        if (ctx.lat == null && found.lat != null) { ctx.lat = found.lat; ctx.lng = found.lng; }
        b = buildInput(sc, ctx);
        if (b.missing.length) return { err: 'schema' };
      }
      const w = parseWx(await call(CUR, b.input, { cache: false }));
      return w || { err: 'empty' };
    } catch (e) { return { err: (e && e.code) || 'upstream_error' }; }
  }

  /* ---------- weather: Open-Meteo, for copies running outside Claude ---------- */
  const WMO = c => c === 0 ? 'Clear' : c === 1 ? 'Mostly clear' : c === 2 ? 'Partly cloudy' : c === 3 ? 'Overcast'
    : c === 45 || c === 48 ? 'Fog' : c >= 51 && c <= 55 ? 'Drizzle' : c === 56 || c === 57 ? 'Freezing drizzle'
    : c >= 61 && c <= 65 ? 'Rain' : c === 66 || c === 67 ? 'Freezing rain' : c >= 71 && c <= 77 ? 'Snow'
    : c >= 80 && c <= 82 ? 'Rain showers' : c === 85 || c === 86 ? 'Snow showers' : c === 95 ? 'Thunderstorm'
    : c === 96 || c === 99 ? 'Thunderstorm with hail' : '';
  const getJSON = async (url, ms = 10000) => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
    try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error(String(r.status)); return await r.json(); }
    finally { clearTimeout(t); }
  };
  const GEO = 'bwpm-geo';
  const geoMem = (() => { try { return JSON.parse(localStorage.getItem(GEO)) || {}; } catch (e) { return {}; } })();
  /* Street address to latitude/longitude: OpenStreetMap first, then the city name through Open-Meteo. Cached per address. */
  async function geocode(p) {
    const full = siteAddr(p);
    if (!full) return null;
    if (geoMem[full]) return geoMem[full];
    let hit = null;
    try {
      const a = await getJSON('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=' + encodeURIComponent(full));
      if (a && a[0] && isFinite(+a[0].lat)) hit = { lat: +(+a[0].lat).toFixed(4), lng: +(+a[0].lon).toFixed(4) };
    } catch (e) { /* try the city */ }
    if (!hit) {
      const parts = full.split(',').map(x => x.trim()).filter(Boolean);
      const city = String(p.city || parts[parts.length - 2] || parts[0] || '').split(',')[0].trim();
      if (city) {
        try {
          const g = await getJSON('https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=' + encodeURIComponent(city));
          const r = g && g.results && g.results[0];
          if (r) hit = { lat: +r.latitude.toFixed(4), lng: +r.longitude.toFixed(4) };
        } catch (e) { /* no place */ }
      }
    }
    if (hit) { geoMem[full] = hit; try { localStorage.setItem(GEO, JSON.stringify(geoMem)); } catch (e) { /* not kept */ } }
    return hit;
  }
  async function openMeteo(loc, p) {
    let at = loc && loc.src === 'gps' ? { lat: loc.lat, lng: loc.lng } : null;
    if (!at) at = await geocode(p);
    if (!at) return { err: siteAddr(p) ? 'nogeo' : 'noplace' };
    try {
      const j = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${at.lat}&longitude=${at.lng}&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=auto`);
      const c = j && j.current;
      if (!c) return { err: 'empty' };
      const w = { src: 'Open-Meteo', at: new Date().toISOString() };
      if (num(c.temperature_2m) != null) { w.temp = Math.round(c.temperature_2m * 10) / 10; w.unit = 'F'; }
      const cd = WMO(c.weather_code); if (cd) w.cond = cd;
      if (num(c.wind_speed_10m) != null) { w.wind = Math.round(c.wind_speed_10m); w.windUnit = 'mph'; }
      if (num(c.relative_humidity_2m) != null) w.hum = Math.round(c.relative_humidity_2m);
      if (num(c.precipitation) != null) w.precip = c.precipitation > 0 ? `${c.precipitation} in` : 'None';
      return (w.temp == null && !w.cond) ? { err: 'empty' } : w;
    } catch (e) { return { err: 'offline' }; }
  }
  const getWeather = (loc, p) => IN_CLAUDE ? liveWeather(loc, p) : openMeteo(loc, p);
  const WXNAME = IN_CLAUDE ? 'AccuWeather' : 'live weather';

  /* ---------- weather the person picked, or the daily log ---------- */
  function fallbackWx(pid) {
    const cond = document.getElementById('ckCond'), temp = document.getElementById('ckTemp');
    const c = cond ? cond.value : '', t = temp ? num(temp.value) : null;
    if (c || t != null) return { src: 'picked', cond: c || undefined, temp: t == null ? undefined : t, unit: 'F', at: new Date().toISOString() };
    const l = db.d.dailyLogs.filter(x => x.projectId === pid && x.date === BW.today() && x.weather).pop();
    return l ? { src: 'daily log', cond: l.weather, hi: num(l.high), lo: num(l.low) } : null;
  }
  const wxText = w => {
    if (!w) return '';
    if (w.text && w.temp == null && !w.cond) return w.text;
    return [w.temp != null ? `${Math.round(w.temp)}°${w.unit || 'F'}` : '', w.cond || '', w.hi != null ? `${w.hi}°/${w.lo != null ? w.lo + '°' : ''}` : '',
      w.wind != null ? `wind ${w.wind} ${w.windUnit || 'mph'}` : '', w.precip && w.precip !== 'None' ? `precip ${w.precip}` : ''].filter(Boolean).join(', ');
  };
  const wxHtml = w => w ? `${esc(wxText(w))} <span class="mute">(${esc(w.src)})</span>` : '<span class="mute">No weather</span>';

  /* ---------- punches ---------- */
  const openFor = cid => db.d.timeEntries.find(t => t.contactId === cid && t.onClock);
  const upd = (id, fn) => { const r = db.get('timeEntries', id); if (!r) return; fn(r); db.put('timeEntries', r); };
  const refresh = () => { if (document.getElementById('clockCard')) BW.app.render(); };
  const note = msg => { const n = document.getElementById('ckNote'); if (n) n.textContent = msg; };

  async function stamp(id, side, p) {
    const loc = await locate(p);
    upd(id, r => { r[side + 'Loc'] = loc; });
    refresh();
    const w = await getWeather(loc, p);
    lastWx = w;
    if (!w.err) upd(id, r => { r[side + 'Wx'] = w; });
    refresh();
  }
  function clockIn() {
    const cid = document.getElementById('ckWho').value, pid = document.getElementById('ckJob').value;
    if (!cid) return BW.toast('Pick the employee first');
    if (!pid) return BW.toast('Pick the project first');
    if (openFor(cid)) return BW.toast(`${BW.cname(cid)} is already on the clock`);
    const now = new Date().toISOString();
    const prev = db.d.timeEntries.filter(t => t.contactId === cid && t.projectId === pid && t.code).sort((a, b) => String(a.date).localeCompare(String(b.date))).pop();
    const rec = db.put('timeEntries', { date: BW.today(), contactId: cid, projectId: pid, code: prev ? prev.code : '01-000', hours: 0, clockIn: now, onClock: true, inWx: fallbackWx(pid) });
    remember({ cid, pid });
    BW.toast(`${BW.cname(cid)} clocked in at ${fmtT(now)}`);
    BW.app.render();
    note(`Getting location and ${WXNAME}…`);
    stamp(rec.id, 'in', BW.project(pid));
  }
  function clockOut(id) {
    const r = db.get('timeEntries', id);
    if (!r || !r.onClock) return;
    const now = new Date().toISOString();
    r.clockOut = now; r.onClock = false;
    r.hours = Math.max(0.25, Math.round((new Date(now) - new Date(r.clockIn)) / 9e5) / 4);
    r.outWx = fallbackWx(r.projectId) || r.inWx || null;
    db.put('timeEntries', r);
    BW.toast(`${BW.cname(r.contactId)} clocked out at ${fmtT(now)}, ${r.hours} hr`);
    BW.app.render();
    note(`Getting location and ${WXNAME}…`);
    stamp(r.id, 'out', BW.project(r.projectId));
  }

  /* ---------- time clock card on the Time cards page ---------- */
  let ticker = null;
  function clockCard(pid) {
    const emps = db.d.contacts.filter(c => c.type === 'Employee').sort((a, b) => a.name.localeCompare(b.name));
    const jobs = db.d.projects.filter(p => p.status !== 'Complete');
    const on = db.d.timeEntries.filter(t => t.onClock && (!pid || t.projectId === pid)).sort((a, b) => String(a.clockIn).localeCompare(String(b.clockIn)));
    const selP = pid || mem.pid || '';
    const log = db.d.dailyLogs.filter(x => x.projectId === selP && x.date === BW.today() && x.weather).pop();
    const msg = lastWx && lastWx.err ? (WXERR[lastWx.err] || 'The weather service didn’t answer, so the picked or daily-log weather was kept.')
      : lastWx ? 'Location and live weather were added to the last punch.'
      : `Each punch records the time, the location (phone GPS when allowed, otherwise the job site address) and ${IN_CLAUDE ? 'live AccuWeather weather' : 'live weather from Open-Meteo'}. If that can’t answer, the weather you pick here or today’s daily log is used.`;
    return `<section class="card clock" id="clockCard">
      <header class="ch"><h2>${icon('clock')} Time clock</h2><span class="mute sm" id="ckNow">${esc(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))}</span></header>
      ${emps.length ? `<div class="ck-form">
        <label>Employee<select id="ckWho"><option value="">Choose…</option>${emps.map(c => `<option value="${esc(c.id)}" ${mem.cid === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <label>Project<select id="ckJob" ${pid ? 'disabled' : ''}><option value="">Choose…</option>${jobs.map(p => `<option value="${esc(p.id)}" ${selP === p.id ? 'selected' : ''}>${esc(p.number)} ${esc(p.name)}</option>`).join('')}</select></label>
        <label>Weather if live weather fails<select id="ckCond"><option value="">${log ? `Daily log: ${esc(log.weather)}` : 'Not picked'}</option>${CONDS.map(c => `<option>${esc(c)}</option>`).join('')}</select></label>
        <label>Temp °F<input id="ckTemp" type="number" inputmode="numeric" step="1" placeholder="${log && log.high ? esc(log.high) : ''}"></label>
        <button class="btn primary" id="ckIn">${icon('clock')} Clock in</button>
      </div>` : `<p class="mute">Add employees in the Directory to use the time clock.</p>`}
      <p class="sm mute ck-note" id="ckNote" role="status">${esc(msg)}</p>
      ${on.length ? `<h3 class="ck-h">On the clock now (${on.length})</h3><ul class="ck-on">${on.map(t => { const p = BW.project(t.projectId); return `<li>
        <div class="who"><b><span class="ck-dot"></span>${esc(BW.cname(t.contactId))}</b><span class="mute sm">${p ? esc(p.number + ' ' + p.name) : ''}</span></div>
        <div class="ck-meta"><span>In ${esc(fmtT(t.clockIn))}, <span data-since="${esc(t.clockIn)}">${esc(dur(Date.now() - new Date(t.clockIn)))}</span></span><span>${t.inLoc === undefined ? '<span class="mute">Finding location…</span>' : locHtml(t.inLoc)}</span><span>${wxHtml(t.inWx)}</span></div>
        <button class="btn sm" data-out="${esc(t.id)}">Clock out</button></li>`; }).join('')}</ul>` : ''}
    </section>`;
  }
  function wireCard(el, pid) {
    const card = el.querySelector('#clockCard');
    if (!card) return;
    const btn = card.querySelector('#ckIn');
    if (btn) btn.onclick = clockIn;
    const job = card.querySelector('#ckJob');
    if (job && !pid) job.onchange = () => { remember({ pid: job.value }); BW.app.render(); };
    if (pid) remember({ pid });
    card.querySelectorAll('[data-out]').forEach(b => b.onclick = () => clockOut(b.dataset.out));
    clearInterval(ticker);
    ticker = setInterval(() => {
      if (!document.getElementById('clockCard')) { clearInterval(ticker); return; }
      const n = document.getElementById('ckNow'); if (n) n.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      document.querySelectorAll('[data-since]').forEach(s => { s.textContent = dur(Date.now() - new Date(s.dataset.since)); });
    }, 30000);
  }
  const baseTime = V.time;
  V.time = (el, pid) => {
    baseTime(el, pid);
    const ph = el.querySelector('.ph');
    if (ph) ph.insertAdjacentHTML('afterend', clockCard(pid));
    else el.insertAdjacentHTML('afterbegin', clockCard(pid));
    wireCard(el, pid);
  };

  /* ---------- show punches in the time entry list and drawer ---------- */
  const reg = BW.REG.timeEntries;
  if (!reg.cols.some(c => c.k === 'clockIn')) reg.cols.splice(4, 0, { k: 'clockIn', l: 'Clock', f: r => r.clockIn
    ? `${esc(fmtT(r.clockIn))}${r.clockOut ? ` to ${esc(fmtT(r.clockOut))}` : ' <span class="pill ok">On the clock</span>'}<div class="mute sm">${esc(wxText(r.inWx))}</div>`
    : '' });
  const detail = r => {
    const row = (side, label, at) => `<dt>${label}</dt><dd>${at ? esc(fmtT(at)) + ', ' + esc(new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' })) : '<span class="mute">Not yet</span>'}</dd>
      ${at ? `<dt>Location</dt><dd>${r[side + 'Loc'] === undefined ? '<span class="mute">Not recorded</span>' : locHtml(r[side + 'Loc'])}</dd><dt>Weather</dt><dd>${wxHtml(r[side + 'Wx'])}${r[side + 'Wx'] && r[side + 'Wx'].hum != null ? `<div class="mute sm">Humidity ${esc(r[side + 'Wx'].hum)}%</div>` : ''}</dd>` : ''}`;
    return `<div class="ckd"><h3>Time clock</h3><dl>${row('in', 'Clocked in', r.clockIn)}${row('out', 'Clocked out', r.clockOut)}</dl>
      ${r.onClock ? '<p class="sm mute">Hours fill in when this person clocks out.</p>' : '<p class="sm mute">Hours were rounded to the nearest quarter hour. Editing them here keeps the punch times.</p>'}</div>`;
  };
  const baseEdit = BW.editRecord;
  BW.editRecord = (col, rec, opts = {}) => baseEdit(col, rec, col === 'timeEntries' && rec && rec.clockIn ? Object.assign({}, opts, { extra: (opts.extra || '') + detail(rec) }) : opts);
})(window.BW);
