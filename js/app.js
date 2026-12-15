/* Blackwater PM — router, navigation, command palette, keyboard shortcuts */
(function (BW) {
  const { esc, db, icon, $ } = BW;

  const COMPANY = [
    ['dashboard', 'Dashboard', 'dashboard'], ['projects', 'Projects', 'folder'], ['calendar', 'Calendar', 'calendar'], ['todos', 'To-dos', 'check'],
    ['payapps', 'Pay applications', 'receipt'], ['subs', 'Subcontracts', 'contract'], ['directory', 'Directory', 'users'], ['time', 'Time cards', 'clock'], ['equipment', 'Equipment', 'truck'], ['reports', 'Reports', 'chart'], ['quickbooks', 'QuickBooks', 'dollar'], ['admin', 'Settings', 'settings'],
  ];
  const TOOLS = [
    ['', [['overview', 'Overview', 'home'], ['schedule', 'Schedule', 'gantt'], ['plans', 'Plans & 3D', 'layers']]],
    ['Financials', [['budget', 'Budget', 'dollar'], ['payapps', 'Pay applications', 'receipt'], ['sov', 'Schedule of values', 'list'], ['commitments', 'Subcontracts', 'contract'], ['changeOrders', 'Change orders', 'swap'], ['invoices', 'Owner invoices', 'receipt']]],
    ['Field', [['dailyLogs', 'Daily logs', 'book'], ['punch', 'Punch list', 'punch'], ['safety', 'Safety & inspections', 'shield'], ['time', 'Time', 'clock'], ['todos', 'To-dos', 'check']]],
    ['Design & client', [['rfis', 'RFIs', 'rfi'], ['submittals', 'Submittals', 'submittal'], ['selections', 'Selections', 'swatch'], ['meetings', 'Meetings', 'meeting'], ['documents', 'Documents', 'doc'], ['warranty', 'Warranty', 'wrench']]],
  ];
  const TOOL_LABEL = Object.fromEntries(TOOLS.flatMap(g => g[1]).map(t => [t[0], t[1]]));

  let route = { page: 'dashboard' };
  const ls = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* blocked */ } } };
  let lastPid = ls.get('bw-last-project') || '';

  // Routes are plain names so they survive inside a Claude artifact: #projects, #p-<id>, #p-<id>-<tool>
  function parseRoute() {
    const h = location.hash.replace(/^#\/?/, '');
    const m = h.match(/^p[-/]([a-z0-9]+)(?:[-/]([A-Za-z]+))?$/);
    if (m && BW.project(m[1])) return { pid: m[1], tool: m[2] || 'overview' };
    const page = h === 'settings' ? 'admin' : COMPANY.some(c => c[0] === h) ? h : 'dashboard';
    return { page };
  }

  function badge(tool, pid) {
    if (tool === 'payapps') { const n = BW.fin(pid).waitingApps.length; return n ? `<span class="badge" title="${n} waiting on payment">${n}</span>` : ''; }
    const reg = BW.REG[tool];
    if (!reg) return '';
    const late = BW.overdueItems(tool, pid).length;
    if (late) return `<span class="badge bad" title="${late} overdue">${late}</span>`;
    if (tool === 'changeOrders') { const n = db.list('changeOrders', pid).filter(c => c.status === 'Pending').length; return n ? `<span class="badge">${n}</span>` : ''; }
    if (['rfis', 'submittals', 'punch'].includes(tool)) { const n = BW.openItems(tool, pid).length; return n ? `<span class="badge">${n}</span>` : ''; }
    return '';
  }

  function renderNav() {
    const pid = route.pid || (BW.project(lastPid) ? lastPid : '');
    const p = pid && BW.project(pid);
    const live = db.d.projects.filter(x => x.status !== 'Complete');
    $('#brandName').textContent = (db.d.settings.company || 'Blackwater Construction Group').replace(/\s+Construction( Group)?$/i, '');
    $('#nav').innerHTML = `<div class="ngrp">${COMPANY.map(([k, l, i]) => `<a href="#${k}" class="${route.page === k ? 'on' : ''}" ${route.page === k ? 'aria-current="page"' : ''}>${icon(i)}<span>${l}</span></a>`).join('')}</div>
      <div class="nproj">
        <label for="projSwitch" class="nlab">Project</label>
        <select id="projSwitch"><option value="">Choose a project…</option>${live.map(x => `<option value="${esc(x.id)}" ${x.id === pid ? 'selected' : ''}>${esc(x.number)} ${esc(x.name)}</option>`).join('')}</select>
        ${p ? TOOLS.map(([g, items]) => `<div class="ngrp">${g ? `<div class="nlab">${g}</div>` : ''}${items.filter(([k]) => k !== "invoices" || route.tool === "invoices").map(([k, l, i]) => { const on = route.pid === pid && route.tool === k; return `<a href="#p-${esc(pid)}-${k}" class="${on ? 'on' : ''}" ${on ? 'aria-current="page"' : ''}>${icon(i)}<span>${l}</span>${badge(k, pid)}</a>`; }).join('')}</div>`).join('') : '<p class="nhint">Pick a job to open its schedule, budget, RFIs, logs and the rest.</p>'}
      </div>`;
    $('#projSwitch').onchange = e => { if (e.target.value) location.hash = `#p-${e.target.value}-${route.pid ? route.tool : 'overview'}`; };
  }

  function crumbs() {
    if (route.pid) {
      const p = BW.project(route.pid);
      return `<a href="#projects">Projects</a>${icon('chevron')}<a href="#p-${esc(p.id)}">${esc(p.number)} ${esc(p.name)}</a>${route.tool !== 'overview' ? `${icon('chevron')}<span>${esc(TOOL_LABEL[route.tool] || '')}</span>` : ''}`;
    }
    const c = COMPANY.find(x => x[0] === route.page);
    return `<span>${esc(db.d.settings.company)}</span>${icon('chevron')}<span>${esc(c ? c[1] : '')}</span>`;
  }

  function render() {
    if (!db.d) return;
    route = parseRoute();
    if (route.pid) { lastPid = route.pid; ls.set('bw-last-project', lastPid); }
    renderNav();
    $('#crumbs').innerHTML = crumbs();
    const el = $('#view');
    if (route.tool !== 'plans') { if (el._pv) { el._pv.destroy(); el._pv = null; } if (el._m3) { el._m3.destroy(); el._m3 = null; } }
    const keep = el.dataset.route === location.hash ? el.scrollTop : 0;
    el.dataset.route = location.hash;
    const V = BW.views;
    try {
      if (route.pid) {
        const t = route.tool;
        if (V[t]) V[t](el, route.pid);
        else if (BW.REG[t]) BW.registerView(el, t, { pid: route.pid, title: BW.REG[t].label });
        else V.overview(el, route.pid);
        document.title = `${TOOL_LABEL[t] || 'Overview'} · ${BW.project(route.pid).name}`;
      } else {
        const pg = route.page;
        if (pg === 'todos') BW.registerView(el, 'todos', { filter: '@open' });
        else if (pg === 'directory') BW.registerView(el, 'contacts', { title: 'Directory' });
        else if (pg === 'equipment') BW.registerView(el, 'equipment');
        else V[pg === 'admin' ? 'settings' : pg](el);
        document.title = `${(COMPANY.find(c => c[0] === pg) || [])[1]} · Blackwater PM`;
      }
    } catch (err) {
      console.error(err);
      el.innerHTML = `<div class="empty">${icon('alert')}<h3>This page hit an error</h3><p class="mute">${esc(err.message)}</p><a class="btn" href="#dashboard">Back to dashboard</a></div>`;
    }
    el.scrollTop = keep;
    $('#side').classList.remove('open'); $('#scrim').classList.remove('show');
  }

  /* ---------- + New menu ---------- */
  function newItems() {
    const pid = route.pid;
    const items = [];
    if (pid) {
      for (const k of ['dailyLogs', 'rfis', 'changeOrders', 'punch', 'submittals', 'safety', 'meetings', 'selections']) items.push([BW.REG[k].icon, `${BW.REG[k].singular}`, () => BW.editRecord(k, null, { pid })]);
      items.push(['contract', 'Subcontract', () => BW.editRecord('commitments', null, { pid, defaults: { type: 'Subcontract', retainage: 10, status: 'Executed' }, onSaved: r => setTimeout(() => BW.openSub(r.id), 50) })]);
      if (db.list('commitments', pid).length) items.push(['pay', 'Sub payment', () => { const cs = db.list('commitments', pid).filter(c => c.status !== 'Void'); location.hash = `#p-${pid}-commitments`; if (cs.length === 1) BW.editPayment(cs[0], null); else BW.toast('Pick the subcontract, then Record payment'); }]);
      items.push(['receipt', 'Pay application', () => BW.newPayApp(pid)]);
      items.push(['dollar', 'Expense or receipt', () => BW.editExpense(pid, null)]);
      items.push(['layers', 'Plan sheets', () => { if (BW.ui.plans) BW.ui.plans.open = null; location.hash = `#p-${pid}-plans`; setTimeout(() => { const i = document.getElementById('planUp'); if (i) i.click(); }, 120); }]);
      items.push(['gantt', 'Schedule activity', () => BW.editActivity(pid, null)]);
    }
    items.push(['folder', 'Project', () => BW.newProject()]);
    items.push(['check', 'To-do', () => BW.editRecord('todos', null, { pid, defaults: { projectId: pid || '' } })]);
    items.push(['clock', 'Time entry', () => BW.editRecord('timeEntries', null, { pid, defaults: { projectId: pid || '', code: '01-000', date: BW.today() } })]);
    items.push(['users', 'Contact', () => BW.editRecord('contacts', null, {})]);
    return items;
  }
  function toggleNew(show) {
    const m = $('#newMenu');
    const open = show ?? m.hidden;
    if (!open) { m.hidden = true; $('#newBtn').setAttribute('aria-expanded', 'false'); return; }
    const items = newItems();
    m.innerHTML = `${route.pid ? `<div class="mh">In ${esc(BW.project(route.pid).name)}</div>` : ''}${items.map(([i, l], n) => `<button role="menuitem" data-n="${n}">${icon(i)} ${esc(l)}</button>`).join('')}`;
    m.hidden = false; $('#newBtn').setAttribute('aria-expanded', 'true');
    m.querySelectorAll('[data-n]').forEach(b => b.onclick = () => { toggleNew(false); items[+b.dataset.n][2](); });
    m.querySelector('button').focus();
  }

  /* ---------- command palette ---------- */
  let palItems = [], palSel = 0;
  function paletteSource() {
    const out = [];
    const pid = route.pid || lastPid;
    COMPANY.forEach(([k, l, i]) => out.push({ g: 'Go to', i, t: l, s: '', go: `#${k}` }));
    if (BW.project(pid)) { const p = BW.project(pid); TOOLS.flatMap(g => g[1]).forEach(([k, l, i]) => out.push({ g: p.name, i, t: l, s: p.number, go: `#p-${pid}-${k}` })); }
    newItems().forEach(([i, l, fn]) => out.push({ g: 'Create', i: 'plus', t: `New ${BW.lc(l)}`, s: '', fn }));
    db.d.projects.forEach(p => out.push({ g: 'Projects', i: 'folder', t: p.name, s: `${p.number} · ${p.status} · ${BW.ccompany(p.client)}`, go: `#p-${p.id}` }));
    db.d.contacts.forEach(c => out.push({ g: 'People', i: 'users', t: c.name, s: `${c.company} · ${c.role || c.type}${c.phone ? ' · ' + c.phone : ''}`, fn: () => BW.editRecord('contacts', c, {}) }));
    for (const col of ['rfis', 'submittals', 'changeOrders', 'punch', 'selections', 'commitments']) {
      db.d[col].forEach(r => { const p = BW.project(r.projectId); if (p) out.push({ g: BW.REG[col].label, i: BW.REG[col].icon, t: `${r.number ? r.number + ' ' : ''}${r.subject || r.title || r.item}`, s: `${p.number} ${p.name} · ${r.status}`, fn: () => { location.hash = `#p-${p.id}-${col}`; setTimeout(() => BW.editRecord(col, r, { pid: p.id }), 30); } }); });
    }
    db.d.activities.forEach(a => { const p = BW.project(a.projectId); if (p) out.push({ g: 'Schedule', i: 'gantt', t: a.name, s: `${p.number} ${p.name} · ${a.pct || 0}%`, fn: () => { location.hash = `#p-${p.id}-schedule`; setTimeout(() => BW.editActivity(p.id, a), 30); } }); });
    return out;
  }
  function openPalette() {
    const pal = $('#palette');
    pal.innerHTML = `<div class="pal-box" role="dialog" aria-modal="true" aria-label="Search"><label class="pal-in">${icon('search')}<input id="palQ" placeholder="Search projects, people, RFIs, activities… or type a command" autocomplete="off" aria-label="Search"><kbd>Esc</kbd></label><ul id="palL" role="listbox"></ul></div>`;
    pal.hidden = false;
    const src = paletteSource();
    const q = $('#palQ');
    const draw = () => {
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      palItems = (words.length ? src.filter(x => { const h = (x.t + ' ' + x.s + ' ' + x.g).toLowerCase(); return words.every(w => h.includes(w)); }) : src.filter(x => x.g === 'Go to' || x.g === 'Create' || (route.pid && x.g === BW.project(route.pid).name))).slice(0, 40);
      palSel = Math.min(palSel, Math.max(0, palItems.length - 1));
      let g = '';
      $('#palL').innerHTML = palItems.length ? palItems.map((x, n) => { const head = x.g !== g ? `<li class="pal-g">${esc(x.g)}</li>` : ''; g = x.g; return `${head}<li role="option" aria-selected="${n === palSel}" class="${n === palSel ? 'sel' : ''}" data-n="${n}">${icon(x.i)}<span><b>${esc(x.t)}</b>${x.s ? `<small>${esc(x.s)}</small>` : ''}</span></li>`; }).join('') : '<li class="pal-none">No matches</li>';
      $('#palL').querySelectorAll('[data-n]').forEach(li => { li.onclick = () => choose(+li.dataset.n); });
      const s = $('#palL .sel'); if (s) s.scrollIntoView({ block: 'nearest' });
    };
    const choose = n => { const x = palItems[n]; if (!x) return; closePalette(); if (x.go) location.hash = x.go; if (x.fn) x.fn(); };
    q.oninput = () => { palSel = 0; draw(); };
    q.onkeydown = e => {
      if (e.key === 'ArrowDown') { palSel = Math.min(palItems.length - 1, palSel + 1); draw(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { palSel = Math.max(0, palSel - 1); draw(); e.preventDefault(); }
      else if (e.key === 'Enter') { choose(palSel); e.preventDefault(); }
      else if (e.key === 'Escape') closePalette();
    };
    pal.onclick = e => { if (e.target === pal) closePalette(); };
    palSel = 0; draw(); q.focus();
  }
  function closePalette() { $('#palette').hidden = true; $('#palette').innerHTML = ''; }

  /* ---------- boot ---------- */
  /* First visit to an empty shared database: choose how to start. Nothing is written until someone clicks. */
  function welcome() {
    const el = $('#view');
    const ro = BW.sync.readOnly;
    const shared = BW.sync.shared;
    el.innerHTML = `<div class="welcome">
      <picture class="wlogo"><source srcset="img/bw-logo-dark.png" media="(prefers-color-scheme: dark)"><img src="img/bw-logo.png" width="157" height="133" alt="Blackwater Construction Group"></picture>
      <h1>${shared ? 'Set up the shared project database' : 'Welcome to Blackwater PM'}</h1>
      <p class="sub">${shared ? 'Everything entered here is stored once and shared live with everyone you give access to this page.' : 'Everything you enter is saved in this browser on this device. Use Export backup in Settings to keep a copy or move it to another phone or computer.'}</p>
      ${ro ? '<p class="note bad">You have view-only access, and nothing has been set up yet. Ask the owner to open this page first.</p>' : `<div class="choices">
        ${BW.seedReal ? `<button class="choice" data-start="real"><b>Start with our current jobs</b><span>The open jobs, with trade partners, agency contacts and open to-dos. Add contract values, job numbers and schedules as you go.</span></button>` : ""}
        ${shared ? '' : `<label class="choice" for="wImp"><b>Import a backup</b><span>Open a backup file you exported from Blackwater PM (in Claude or on another device) to pick up where you left off.</span></label><input type="file" id="wImp" accept="application/json,.json" hidden>`}
        <button class="choice" data-start="sample"><b>Try it with sample data</b><span>Seven made-up jobs with full schedules, budgets, RFIs and logs, to see every screen filled in. Clear them in Settings later.</span></button>
        <button class="choice" data-start="fresh"><b>Start empty</b><span>No projects or people. Cost codes are set up.</span></button>
      </div>`}</div>`;
    const wi = el.querySelector('#wImp');
    if (wi) wi.onchange = e => {
      const f = e.target.files[0]; if (!f) return;
      f.text().then(t => {
        let data; try { data = JSON.parse(t); } catch (err) { BW.toast('That file is not a valid backup'); return; }
        if (!data || !Array.isArray(data.projects)) { BW.toast('That file is not a Blackwater PM backup'); return; }
        db.replace(data); db.fresh = false; BW.toast(`Backup imported: ${data.projects.length} projects`);
        location.hash = '#dashboard'; render();
      });
    };
    el.querySelectorAll('[data-start]').forEach(b => b.onclick = () => {
      const k = b.dataset.start;
      if (k === 'sample') { BW.seed(); BW.toast(BW.sync.shared ? 'Loading sample data for the team…' : 'Sample data loaded'); }
      else if (k === 'real') { BW.seedReal(); BW.toast('Loading current jobs for the team…'); }
      else { db.d.settings = { company: 'Blackwater Construction Group', sample: false }; BW.toast(BW.sync.shared ? 'Database created' : 'Ready. Start with New project.'); }
      db.fresh = false;
      db.save(true);
      location.hash = '#dashboard';
      render();
    });
  }

  async function boot() {
    BW.app = { render };
    await BW.lock.ready();
    if (BW.lock.on) { const lb = $('#lockBtn'); lb.hidden = false; lb.onclick = () => BW.lock.lockNow(); }
    BW.sync.status();
    const shared = await BW.sync.connect();
    if (shared) {
      $('#view').innerHTML = '<p class="loading">Loading the shared project database…</p>';
      const { empty } = await BW.sync.subscribe();
      BW.sync.status();
      if (empty) { db.d.settings.company = db.d.settings.company || 'Blackwater Construction Group'; renderNav(); welcome(); wire(); return; }
    } else {
      db.load();
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      if (db.fresh) { renderNav(); welcome(); wire(); return; }
    }
    wire();
    if (!location.hash) location.hash = '#dashboard';
    render();
  }

  function wire() {
    if (wire.done) return; wire.done = true;
    window.addEventListener('hashchange', render);
    $('#menuBtn').onclick = () => { $('#side').classList.add('open'); $('#scrim').classList.add('show'); };
    $('#scrim').onclick = () => { $('#side').classList.remove('open'); $('#scrim').classList.remove('show'); };
    $('#drScrim').onclick = () => BW.drawer.close();
    $('#searchBtn').onclick = openPalette;
    $('#newBtn').onclick = e => { e.stopPropagation(); toggleNew(); };
    document.addEventListener('click', e => { if (!e.target.closest('.newwrap')) toggleNew(false); });
    document.addEventListener('keydown', e => {
      const typing = e.target.closest && e.target.closest('input, textarea, select, [contenteditable]');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#palette').hidden ? openPalette() : closePalette(); return; }
      if (e.key === 'Escape') { if (!$('#palette').hidden) closePalette(); else if (!$('#newMenu').hidden) toggleNew(false); else if (BW.drawer.isOpen()) BW.drawer.close(); return; }
      if (typing || BW.drawer.isOpen() || !$('#palette').hidden || document.querySelector('dialog[open]')) return;
      if (e.key === '/') { e.preventDefault(); openPalette(); }
      else if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey && !BW.sync.readOnly) { const b = $('#view [data-new], #view [data-add]'); if (b) { e.preventDefault(); b.click(); } else { e.preventDefault(); toggleNew(true); } }
    });
  }
  document.addEventListener('DOMContentLoaded', boot);
})(window.BW);
