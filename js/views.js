/* Blackwater PM — page views: dashboard, projects, project overview, budget, calendar, time, reports, settings */
(function (BW) {
  const { esc, db, money, icon } = BW;
  const V = BW.views;
  const go = h => { location.hash = h; };
  const bar = (p, cls = '') => `<span class="bar ${cls}"><i style="width:${BW.clamp(p, 0, 100)}%"></i></span>`;
  const dot = p => `<span class="dot" style="--c:${esc(p.color || '#777')}"></span>`;
  const daysTxt = v => v == null ? '<span class="mute">No baseline</span>' : v > 0 ? `<span class="neg">${v}d late</span>` : v < 0 ? `<span class="pos">${-v}d early</span>` : '<span class="pos">On time</span>';
  BW.bar = bar; BW.dot = dot;

  const LIVE = ['Active', 'Pre-construction', 'Closeout', 'On hold'];
  const summary = p => {
    const st = BW.schedStats(p.id);
    const fin = BW.fin(p.id);
    return { p, st, fin, pct: st ? st.pct : 0 };
  };

  /* ================= dashboard ================= */
  const ago = iso => {
    if (!iso) return '';
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} hr ago`;
    const d = Math.round(h / 24);
    return d < 8 ? `${d} day${d > 1 ? 's' : ''} ago` : BW.fmtDate(iso.slice(0, 10));
  };
  const titleOf = r => r.title || r.subject || r.name || r.item || r.description || r.number || (r.date ? BW.fmtDate(r.date) : 'Record');
  const ring = (pct, c) => {
    const r = 21, L = 2 * Math.PI * r, v = BW.clamp(pct || 0, 0, 100);
    return `<svg class="ring" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="${r}" class="rbg"/><circle cx="26" cy="26" r="${r}" class="rfg" style="stroke:${esc(c || 'var(--acc)')}" stroke-dasharray="${(L * v / 100).toFixed(1)} ${L.toFixed(1)}" transform="rotate(-90 26 26)"/><text x="26" y="30" text-anchor="middle">${Math.round(v)}%</text></svg>`;
  };
  const ACTIVITY = { projects: 'Project', rfis: 'RFI', submittals: 'Submittal', changeOrders: 'Change order', commitments: 'Subcontract', subPayments: 'Sub payment', dailyLogs: 'Daily log',
    punch: 'Punch item', safety: 'Safety item', todos: 'To-do', meetings: 'Meeting', documents: 'Document', plans: 'Plan sheet', sov: 'SOV line', payApps: 'Pay application', invoices: 'Pay application', expenses: 'Expense', payDocs: 'Pay app document', selections: 'Selection' };
  const TOOLOF = { subPayments: 'commitments', payApps: 'payapps', invoices: 'payapps', expenses: 'payapps', payDocs: 'payapps' };

  async function pickProject(title, ok) {
    const list = db.d.projects.filter(p => p.status !== 'Complete');
    if (!list.length) { BW.toast('Add a project first'); return null; }
    const cur = (location.hash.match(/^#p-([^-]+)/) || [])[1];
    const v = await BW.ask({ title, ok, fields: [{ k: 'p', l: 'Project', v: cur || list[0].id, opts: list.map(p => [p.id, `${p.number} ${p.name}`]) }] });
    return v ? v.p : null;
  }
  const QUICK = {
    log: async () => { const pid = await pickProject('New daily log', 'Start log'); if (pid) BW.editRecord('dailyLogs', null, { pid }); },
    plans: async () => {
      const pid = await pickProject('Upload plans to which job?', 'Choose files');
      if (!pid) return;
      if (BW.ui.plans) BW.ui.plans.open = null;
      go(`#p-${pid}-plans`);
      setTimeout(() => { const i = document.getElementById('planUp'); if (i) i.click(); }, 120);
    },
    subpay: async () => {
      const subs = db.d.commitments.filter(c => c.status !== 'Void' && BW.project(c.projectId));
      if (!subs.length) { const pid = await pickProject('Add a subcontract first', 'Go to subcontracts'); if (pid) go(`#p-${pid}-commitments`); return; }
      const v = await BW.ask({ title: 'Record a sub payment', ok: 'Next', fields: [{ k: 'c', l: 'Subcontract', v: subs[0].id, opts: subs.map(c => [c.id, `${BW.project(c.projectId).number} · ${BW.ccompany(c.vendor) || BW.cname(c.vendor) || c.title} · ${c.title}`]) }] });
      if (v) BW.editPayment(db.get('commitments', v.c), null);
    },
    payapp: async () => { const pid = await pickProject('Pay application for which job?', 'Open pay applications'); if (pid) go(`#p-${pid}-payapps`); },
    todo: () => BW.editRecord('todos', null, {}),
  };

  V.dashboard = el => {
    const T = BW.today();
    const projects = db.d.projects;
    const live = projects.filter(p => LIVE.includes(p.status)).map(summary);
    const active = live.filter(x => x.p.status === 'Active');
    const att = attention(live);
    const pipeline = projects.filter(p => p.status === 'Bid');
    const h = new Date().getHours();
    const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    const late = att.filter(a => a.tone === 'bad').length, soon = att.length - late;
    const contract = BW.sum(live, x => x.fin.revisedContract);
    const subsAll = db.d.commitments.filter(c => BW.project(c.projectId));
    const ST = BW.subTotals(subsAll);
    const todos = db.d.todos.filter(t => t.status !== 'Done').sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
    const order = ['Active', 'Pre-construction', 'Closeout', 'On hold', 'Bid'];
    const jobs = projects.filter(p => order.includes(p.status)).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || String(a.number).localeCompare(String(b.number))).map(p => live.find(x => x.p === p) || summary(p));
    const recent = BW.COLLECTIONS.filter(c => ACTIVITY[c]).flatMap(c => db.d[c].filter(r => r.updated).map(r => ({ c, r }))).sort((a, b) => b.r.updated.localeCompare(a.r.updated)).slice(0, 8);

    const card = x => {
      const p = x.p, f = x.fin, pid = p.id;
      const pct = x.st ? x.pct : f.revisedContract ? f.billed / f.revisedContract * 100 : 0;
      const next = todos.find(t => t.projectId === pid);
      const subs = BW.subTotals(db.list('commitments', pid));
      const sheets = db.list('plans', pid).length;
      return `<article class="job" style="--c:${esc(p.color || 'var(--acc)')}">
        <a class="jtop" href="#p-${esc(pid)}">${ring(pct, p.color)}
          <span class="jt"><b>${esc(p.name)}</b><small>${esc([p.number, p.city].filter(Boolean).join(' · '))}</small></span>${BW.pill(p.status)}</a>
        <p class="jkind mute sm">${p.status === 'Bid' ? 'Out to bid' : x.st ? 'Schedule progress' : f.revisedContract ? 'Billed to date' : 'No schedule or contract yet'}</p>
        <dl class="jnums">
          <div><dt>Contract</dt><dd>${f.revisedContract ? money(f.revisedContract, { short: true }) : '<span class="mute">Not entered</span>'}</dd></div>
          <div><dt>Billed</dt><dd>${f.revisedContract || f.billed ? money(f.billed, { short: true }) : '—'}</dd></div>
          <div><dt>Paid to subs</dt><dd>${subs.revised ? money(subs.paid, { short: true }) : '—'}</dd></div>
        </dl>
        ${next ? `<p class="jnext">${icon('check')}<span><b>${esc(next.title)}</b>${next.due ? `<small class="${next.due < T ? 'neg' : 'mute'}">${esc(next.due < T ? 'Late, due ' + BW.rel(next.due) : 'Due ' + BW.rel(next.due))}</small>` : ''}</span></p>` : ''}
        <nav class="jlinks" aria-label="${esc(p.name)} shortcuts">
          <a href="#p-${esc(pid)}-schedule">${icon('gantt')}Schedule</a>
          <a href="#p-${esc(pid)}-plans" data-plans>${icon('layers')}Plans${sheets ? ` <i>${sheets}</i>` : ''}</a>
          <a href="#p-${esc(pid)}-payapps">${icon('receipt')}Pay apps${f.waitingApps.length ? ` <i>${f.waitingApps.length}</i>` : ''}</a>
          <a href="#p-${esc(pid)}-commitments">${icon('contract')}Subs</a>
        </nav></article>`;
    };

    el.innerHTML = `
      <section class="hero">
        <img class="hero-mark" src="img/bw-mark-dark.png" alt="">
        <div class="hero-txt">
          <p class="eyebrow">${esc(BW.fmtDay(T))}</p>
          <h1>${esc(hello)}<span id="heroName"></span>.</h1>
          <p class="lede">${active.length ? `${active.length} job${active.length > 1 ? 's' : ''} under construction${live.length > active.length ? `, ${live.length - active.length} more in preconstruction or closeout` : ''}${pipeline.length ? ` and ${pipeline.length} out to bid` : ''}.` : `${live.length} job${live.length === 1 ? '' : 's'} on the books${pipeline.length ? ` and ${pipeline.length} out to bid` : ''}.`}
            ${att.length ? `<a href="#attn">${late ? `${late} item${late > 1 ? 's are' : ' is'} late` : ''}${late && soon ? ' and ' : ''}${soon ? `${soon} need${soon > 1 ? '' : 's'} a look` : ''}.</a>` : 'Nothing is late.'}</p>
        </div>
        <div class="quick" role="group" aria-label="Quick actions">
          <button data-q="log">${icon('book')}<span>Daily log</span></button>
          <button data-q="plans">${icon('upload')}<span>Upload plans</span></button>
          <button data-q="subpay">${icon('pay')}<span>Pay a sub</span></button>
          <button data-q="payapp">${icon('receipt')}<span>Pay app</span></button>
          <button data-q="todo">${icon('check')}<span>To-do</span></button>
        </div>
      </section>
      ${BW.kpiStrip([
        ['Live jobs', `${live.length} <small>${active.length} active</small>`],
        ['Under contract', contract ? money(contract, { short: true }) : '<span class="mute">Not entered</span>'],
        ['Billed to owners', `${money(BW.sum(live, x => x.fin.billed), { short: true })} <small>${money(BW.sum(live, x => x.fin.paid), { short: true })} paid</small>`],
        ['Waiting on payment', `<a href="#payapps">${money(BW.sum(live, x => x.fin.waiting), { short: true })}</a> <small>${BW.sum(live, x => x.fin.waitingApps.length)} pay app${BW.sum(live, x => x.fin.waitingApps.length) === 1 ? '' : 's'}</small>`],
        ['Committed to subs', `${money(ST.revised, { short: true })} <small>${money(ST.paid, { short: true })} paid</small>`],
        ['Sub retainage held', money(ST.retainage, { short: true })],
        ['Open to-dos', `${todos.length} <small class="${todos.some(t => t.due && t.due < T) ? 'neg' : ''}">${todos.filter(t => t.due && t.due < T).length} late</small>`],
      ])}
      <div class="sech"><h2>Your jobs</h2><a href="#projects" class="mute">All projects ${icon('chevron')}</a></div>
      ${jobs.length ? `<div class="jobs">${jobs.map(card).join('')}</div>` : `<div class="empty">${icon('folder')}<h3>No jobs yet</h3><a class="btn primary" href="#projects">Add a project</a></div>`}
      <div class="cols3">
        <section class="card" id="attn"><header class="ch"><h2>Needs attention</h2><span class="mute">${att.length}</span></header>
          ${att.length ? `<ul class="att">${att.slice(0, 8).map(a => `<li><a href="${esc(a.href)}"><span class="pip ${a.tone}"></span><span><b>${esc(a.title)}</b><small>${esc(a.sub)}</small></span>${icon('chevron')}</a></li>`).join('')}</ul>${att.length > 8 ? `<p class="foot mute">${att.length - 8} more in each project's tools.</p>` : ''}` : `<p class="empty-s">${icon('check')} All clear.</p>`}
        </section>
        <section class="card"><header class="ch"><h2>To-dos</h2><a href="#todos" class="mute">See all</a></header>
          ${todos.length ? `<ul class="tdl">${todos.slice(0, 8).map(t => { const p = BW.project(t.projectId); return `<li><input type="checkbox" class="tick" data-tick="${esc(t.id)}" aria-label="Mark ${esc(t.title)} done"><button class="linkish" data-todo="${esc(t.id)}"><b>${esc(t.title)}</b><small class="mute">${p ? `${dot(p)}${esc(p.name)}` : ''}${t.assignee ? ` · ${esc(BW.cname(t.assignee))}` : ''}</small></button>${t.due ? `<span class="due ${t.due < T ? 'neg' : 'mute'}">${esc(BW.fmtDate(t.due))}</span>` : ''}</li>`; }).join('')}</ul>${todos.length > 8 ? `<p class="foot mute">${todos.length - 8} more open.</p>` : ''}` : `<p class="empty-s">${icon('check')} No open to-dos.</p>`}
        </section>
        <section class="card"><header class="ch"><h2>Next two weeks</h2><a href="#calendar" class="mute">Calendar</a></header>${agendaHtml(events(T, BW.addDays(T, 14)).slice(0, 10))}</section>
      </div>
      <div class="cols2">
        <section class="card"><header class="ch"><h2>Recent activity</h2></header>
          ${recent.length ? `<ul class="feed">${recent.map(({ c, r }) => { const p = BW.project(r.projectId) || (c === 'projects' ? r : null); const href = c === 'projects' ? `#p-${r.id}` : p && c !== 'todos' ? `#p-${p.id}-${TOOLOF[c] || c}` : '#todos'; return `<li><a href="${esc(href)}"><span class="fi">${icon((BW.REG[c] && BW.REG[c].icon) || (c === 'plans' ? 'layers' : c === 'sov' || c === 'payApps' ? 'receipt' : 'folder'))}</span>
            <span><b>${esc(ACTIVITY[c])}: ${esc(titleOf(r))}</b><small class="mute">${p && c !== 'projects' ? `${esc(p.name)} · ` : ''}${esc(ago(r.updated))}<span data-who="${esc(r.updatedBy || '')}"></span></small></span></a></li>`; }).join('')}</ul>`
          : '<p class="empty-s">Changes you and your team make show up here.</p>'}
        </section>
        <section class="card"><header class="ch"><h2>Latest from the field</h2><span class="mute">Daily logs</span></header>
          ${db.d.dailyLogs.length ? `<div class="logs">${db.d.dailyLogs.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3).map(l => { const p = BW.project(l.projectId); return p ? `<a class="log" href="#p-${esc(p.id)}-dailyLogs"><div class="row sp"><b>${dot(p)}${esc(p.name)}</b><span class="mute sm">${esc(BW.fmtDay(l.date))}</span></div><p class="sm mute">${esc([l.weather, l.high ? `${l.high}°/${l.low}°` : ''].filter(Boolean).join(' '))}${l.crew ? ` · ${esc(l.crew)} on site` : ''}</p><p class="sm clip2">${esc(l.work || l.notes || '')}</p></a>` : ''; }).join('')}</div>`
          : `<p class="empty-s">No daily logs yet. <button class="linkish" data-q="log">Write the first one</button></p>`}
        </section>
      </div>
      <section class="card flush"><header class="ch pad"><h2>Portfolio</h2><span class="mute">Schedule against baseline, cost against budget</span></header>
        <div class="tbl-wrap bare"><table class="t stack health">
          <thead><tr><th>Project</th><th>Status</th><th>Progress</th><th>Forecast finish</th><th>Schedule</th><th class="num">Revised contract</th><th class="num">Projected margin</th><th class="num">Open RFIs</th></tr></thead>
          <tbody>${live.sort((a, b) => LIVE.indexOf(a.p.status) - LIVE.indexOf(b.p.status)).map(x => `<tr data-go="#p-${esc(x.p.id)}" tabindex="0">
            <td class="main">${dot(x.p)}<b>${esc(x.p.name)}</b><div class="mute sm">${esc(x.p.number)}${x.p.pm ? ` · ${esc(BW.cname(x.p.pm))}` : ''}</div></td>
            <td>${BW.pill(x.p.status)}</td>
            <td>${x.st ? `${bar(x.pct)} <span class="sm">${Math.round(x.pct)}%</span>` : '<span class="mute">No schedule</span>'}</td>
            <td>${x.st ? esc(BW.fmtDate(x.st.finish, true)) : ''}</td>
            <td>${x.st ? daysTxt(x.st.variance) : ''}</td>
            <td class="num">${x.fin.revisedContract ? money(x.fin.revisedContract) : '<span class="mute">Not entered</span>'}</td>
            <td class="num">${x.fin.revisedContract ? `<span class="${x.fin.marginPct < 8 ? 'neg' : ''}">${money(x.fin.margin)}</span> <small class="mute">${BW.pct(x.fin.marginPct, 1)}</small>` : '<span class="mute">—</span>'}</td>
            <td class="num">${BW.openItems('rfis', x.p.id).length}${BW.overdueItems('rfis', x.p.id).length ? ` <small class="neg">${BW.overdueItems('rfis', x.p.id).length} late</small>` : ''}</td></tr>`).join('')}</tbody></table></div></section>
      ${db.d.settings.sample ? '<p class="foot mute">Sample data. Clear it in Settings when you are ready to enter real jobs.</p>' : ''}`;

    el.querySelectorAll('[data-go]').forEach(tr => { tr.onclick = () => go(tr.dataset.go); tr.onkeydown = e => { if (e.key === 'Enter') go(tr.dataset.go); }; });
    el.querySelectorAll('[data-q]').forEach(b => b.onclick = () => QUICK[b.dataset.q]());
    el.querySelectorAll('[data-plans]').forEach(a => a.onclick = () => { if (BW.ui.plans) BW.ui.plans.open = null; });
    el.querySelectorAll('[data-todo]').forEach(b => b.onclick = () => BW.editRecord('todos', db.get('todos', b.dataset.todo)));
    el.querySelectorAll('[data-tick]').forEach(cb => cb.onchange = () => {
      const t = db.get('todos', cb.dataset.tick);
      if (!t) return;
      const prev = t.status;
      db.put('todos', Object.assign({}, t, { status: 'Done' }));
      BW.toast(`Done: ${t.title}`, () => { db.put('todos', Object.assign({}, db.get('todos', t.id), { status: prev })); BW.app.render(); });
      const li = cb.closest('li'); li.classList.add('gone');
      setTimeout(() => BW.app.render(), 350);
    });
    if (BW.sync.uid && BW.sync.nameOf) BW.sync.nameOf(BW.sync.uid).then(n => { const s = el.querySelector('#heroName'); if (s && n) s.textContent = ', ' + n.split(/\s+/)[0]; });
    const who = [...new Set([...el.querySelectorAll('[data-who]')].map(s => s.dataset.who).filter(Boolean))];
    who.forEach(id => BW.sync.nameOf(id).then(n => { if (n) el.querySelectorAll(`[data-who="${CSS.escape(id)}"]`).forEach(s => { s.textContent = ` · ${n}`; }); }));
  };

  function attention(live) {
    const out = [];
    const T = BW.today();
    for (const { p, st, fin } of live) {
      const base = `#p-${p.id}`;
      const r = BW.overdueItems('rfis', p.id);
      if (r.length) { const old = Math.max(...r.map(x => BW.diffDays(x.due, T))); out.push({ tone: 'bad', w: 9, title: `${r.length} late RFI${r.length > 1 ? 's' : ''} on ${p.name}`, sub: `Oldest is ${old} days past due · ${BW.ccompany(r[0].assignee)}`, href: base + '-rfis' }); }
      const s = BW.db.list('submittals', p.id).filter(x => x.status === 'Revise & resubmit' || BW.isOverdue(BW.REG.submittals, x));
      if (s.length) out.push({ tone: 'bad', w: 8, title: `${s.length} submittal${s.length > 1 ? 's' : ''} late or returned on ${p.name}`, sub: s.slice(0, 2).map(x => x.title).join(', '), href: base + '-submittals' });
      if (st && st.behind.length) out.push({ tone: 'bad', w: 7, title: `${st.behind.length} activit${st.behind.length > 1 ? 'ies' : 'y'} behind plan on ${p.name}`, sub: `${st.behind[0].a.name}: ${st.behind[0].a.pct || 0}% done, should be ${Math.round(st.behind[0].expected)}%`, href: base + '-schedule' });
      if (st && st.variance > 0) out.push({ tone: 'warn', w: 6, title: `${p.name} forecasts ${st.variance} workdays late`, sub: `Finish ${BW.fmtDate(st.finish, true)} vs baseline ${BW.fmtDate(st.baseline, true)}`, href: base + '-schedule' });
      if (fin.overLines.length) out.push({ tone: 'warn', w: 5, title: `${fin.overLines.length} cost code${fin.overLines.length > 1 ? 's' : ''} over budget on ${p.name}`, sub: fin.overLines.slice(0, 2).map(l => `${l.name} ${money(l.variance)}`).join(' · '), href: base + '-budget' });
      const co = BW.db.list('changeOrders', p.id).filter(c => c.status === 'Pending');
      if (co.length) out.push({ tone: 'warn', w: 4, title: `${money(BW.sum(co, 'amount'))} in change orders waiting on ${BW.ccompany(p.client) || 'owner'}`, sub: `${co.length} pending on ${p.name}`, href: base + '-changeOrders' });
      const sel = BW.overdueItems('selections', p.id);
      if (sel.length) out.push({ tone: 'bad', w: 6, title: `${sel.length} client selection${sel.length > 1 ? 's' : ''} overdue on ${p.name}`, sub: sel.map(x => x.item).join(', '), href: base + '-selections' });
      const sa = BW.openItems('safety', p.id);
      if (sa.length) out.push({ tone: 'bad', w: 7, title: `Open safety corrective action on ${p.name}`, sub: sa[0].title, href: base + '-safety' });
      const inv = BW.overdueItems('invoices', p.id);
      if (inv.length) out.push({ tone: 'warn', w: 5, title: `${money(BW.sum(inv, 'amount'))} owner payment past due`, sub: `${inv[0].number} on ${p.name}`, href: base + '-payapps' });
      for (const a of fin.waitingApps) { const d = a.submittedOn ? BW.diffDays(a.submittedOn, T) : 0; if (d > 21) out.push({ tone: 'warn', w: 5, title: `${money(a.requested)} ${a.label} on ${p.name} waiting ${d} days`, sub: `${a.status}${a.lender ? ' with ' + a.lender : ''}, submitted ${BW.fmtDate(a.submittedOn)}`, href: base + '-payapps' }); }
      const dr = fin.apps.filter(a => a.status === 'Draft' && a.period && a.period < T);
      if (dr.length) out.push({ tone: 'warn', w: 3, title: `${dr[0].label} on ${p.name} is still a draft`, sub: `Its period ended ${BW.fmtDate(dr[0].period)}`, href: base + '-payapps' });
    }
    for (const t of BW.overdueItems('todos')) out.push({ tone: 'bad', w: 6, title: t.title, sub: `To-do for ${BW.cname(t.assignee)}, due ${BW.rel(t.due)}`, href: '#todos' });
    for (const e of BW.overdueItems('equipment')) out.push({ tone: 'warn', w: 3, title: `${e.name} (${e.tag}) is due for service`, sub: `Service was due ${BW.rel(e.nextService)}`, href: '#equipment' });
    return out.sort((a, b) => b.w - a.w);
  }

  /* calendar events from every module */
  function events(from, to, pid) {
    const ev = [];
    const inR = d => d && d >= from && d <= to;
    const projects = pid ? [BW.project(pid)] : db.d.projects.filter(p => p.status !== 'Complete');
    for (const p of projects) {
      const base = `#p-${p.id}`;
      const s = BW.cpm(p.id);
      for (const a of s.acts) {
        const r = s.R.get(a.id);
        if (a.milestone && inR(r.start)) ev.push({ d: r.start, p, k: 'Milestone', t: a.name, href: base + '-schedule', tone: 'acc' });
        else if (!a.milestone && inR(r.start)) ev.push({ d: r.start, p, k: 'Starts', t: a.name, href: base + '-schedule', tone: 'mute' });
      }
      const add = (col, dk, k, tf, tone) => db.list(col, p.id).forEach(r => { if (inR(r[dk]) && BW.isOpen(BW.REG[col], r)) ev.push({ d: r[dk], p, k, t: tf(r), href: `${base}-${col}`, tone }); });
      add('rfis', 'due', 'RFI due', r => `${r.number} ${r.subject}`, 'warn');
      add('submittals', 'due', 'Submittal due', r => r.title, 'warn');
      add('selections', 'due', 'Selection due', r => r.item, 'warn');
      add('punch', 'due', 'Punch due', r => r.title, 'mute');
      add('invoices', 'due', 'Payment due', r => `${r.number} ${money(r.amount)}`, 'info');
      db.list('meetings', p.id).forEach(m => { if (inR(m.date)) ev.push({ d: m.date, p, k: 'Meeting', t: m.title, href: base + '-meetings', tone: 'info' }); });
    }
    db.d.todos.forEach(t => { if (inR(t.due) && t.status !== 'Done' && (!pid || t.projectId === pid)) ev.push({ d: t.due, p: BW.project(t.projectId), k: 'To-do', t: t.title, href: '#todos', tone: 'mute' }); });
    return ev.sort((a, b) => a.d.localeCompare(b.d) || (a.tone === 'acc' ? -1 : 1));
  }
  BW.events = events;

  function agendaHtml(ev) {
    if (!ev.length) return '<p class="empty-s">Nothing scheduled.</p>';
    let last = '';
    return `<ul class="agenda">${ev.map(e => { const head = e.d !== last ? `<li class="ag-d">${esc(BW.fmtDay(e.d))} <span class="mute">${esc(BW.rel(e.d))}</span></li>` : ''; last = e.d; return `${head}<li><a href="${esc(e.href)}"><span class="tag ${e.tone}">${esc(e.k)}</span><span class="ag-t">${esc(e.t)}</span>${e.p ? `<span class="ag-p">${dot(e.p)}${esc(e.p.number)}</span>` : ''}</a></li>`; }).join('')}</ul>`;
  }

  /* ================= projects ================= */
  const PS = BW.ui.projects = { mode: 'table', f: '@live', q: '' };
  V.projects = el => {
    const all = db.d.projects;
    let rows = all;
    if (PS.f === '@live') rows = rows.filter(p => p.status !== 'Complete');
    else if (PS.f) rows = rows.filter(p => p.status === PS.f);
    if (PS.q) { const q = PS.q.toLowerCase(); rows = rows.filter(p => [p.name, p.number, p.city, BW.ccompany(p.client), BW.cname(p.pm)].join(' ').toLowerCase().includes(q)); }
    const sums = rows.map(summary);
    el.innerHTML = `<div class="ph"><div><h1>Projects</h1><p class="sub">Every job from bid to warranty. ${all.length} on file.</p></div>
      <div class="row"><div class="seg">${[['table', 'Table', 'table'], ['board', 'Board', 'board']].map(([k, l, i]) => `<button class="${PS.mode === k ? 'on' : ''}" data-mode="${k}">${icon(i)} ${l}</button>`).join('')}</div><button class="btn primary" data-new>${icon('plus')} New project</button></div></div>
      <div class="toolbar"><label class="srch">${icon('search')}<input type="search" id="pq" placeholder="Search by name, number, client, city" value="${esc(PS.q)}" aria-label="Search projects"></label>
        <div class="chips">${[['@live', 'Open jobs'], ['', 'All'], ...BW.PROJECT_STATUSES.map(s => [s, s])].map(([v, l]) => { const n = v === '@live' ? all.filter(p => p.status !== 'Complete').length : v ? all.filter(p => p.status === v).length : all.length; return n || !v || v === '@live' ? `<button class="chip ${PS.f === v ? 'on' : ''}" data-f="${esc(v)}">${esc(l)} <b>${n}</b></button>` : ''; }).join('')}</div></div>
      <div id="pbody"></div>`;
    const body = el.querySelector('#pbody');
    if (PS.mode === 'board') board(body, sums);
    else body.innerHTML = sums.length ? `<div class="tbl-wrap"><table class="t stack">
      <thead><tr><th>Job</th><th>Project</th><th>Status</th><th>Project manager</th><th>Progress</th><th>Finish</th><th class="num">Contract</th><th class="num">Margin</th></tr></thead>
      <tbody>${sums.map(x => `<tr data-go="#p-${esc(x.p.id)}" tabindex="0"><td class="n">${esc(x.p.number)}</td><td class="main">${dot(x.p)}<b>${esc(x.p.name)}</b><div class="mute sm">${esc(BW.ccompany(x.p.client))} · ${esc(x.p.city)}</div></td><td>${BW.pill(x.p.status)}</td><td>${esc(BW.cname(x.p.pm))}</td>
        <td>${x.st ? `${bar(x.pct)} <span class="sm">${Math.round(x.pct)}%</span>` : '<span class="mute">—</span>'}</td><td>${x.st ? esc(BW.fmtDate(x.st.finish, true)) : ''}</td><td class="num">${money(x.fin.revisedContract)}</td><td class="num">${BW.pct(x.fin.marginPct, 1)}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="empty">${icon('folder')}<h3>No projects match</h3><button class="btn" data-clear>Clear filters</button></div>`;
    const q = el.querySelector('#pq');
    q.oninput = () => { PS.q = q.value; const pos = q.selectionStart; V.projects(el); const n = el.querySelector('#pq'); n.focus(); n.setSelectionRange(pos, pos); };
    el.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { PS.f = b.dataset.f; V.projects(el); });
    el.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { PS.mode = b.dataset.mode; V.projects(el); });
    el.querySelector('[data-new]').onclick = () => newProject();
    const c = el.querySelector('[data-clear]'); if (c) c.onclick = () => { PS.f = ''; PS.q = ''; V.projects(el); };
    el.querySelectorAll('[data-go]').forEach(tr => { tr.onclick = () => go(tr.dataset.go); tr.onkeydown = e => { if (e.key === 'Enter') go(tr.dataset.go); }; });
  };

  function board(el, sums) {
    const cols = PS.f && PS.f !== '@live' ? [PS.f] : BW.PROJECT_STATUSES.filter(s => PS.f !== '@live' || s !== 'Complete');
    el.innerHTML = `<div class="board">${cols.map(s => { const items = sums.filter(x => x.p.status === s); return `<section class="bcol" data-status="${esc(s)}"><header>${BW.pill(s)} <span class="mute">${items.length} · ${money(BW.sum(items, x => x.fin.revisedContract), { short: true })}</span></header>
      <div class="bdrop">${items.map(x => `<article class="bcard" draggable="true" data-id="${esc(x.p.id)}" tabindex="0"><div class="row sp"><span class="mute sm">${esc(x.p.number)}</span>${dot(x.p)}</div><b>${esc(x.p.name)}</b><p class="sm mute">${esc(BW.ccompany(x.p.client))}</p>
        <div class="row sp sm"><span>${money(x.fin.revisedContract, { short: true })}</span><span class="mute">${esc(BW.cname(x.p.pm))}</span></div>${x.st && x.pct ? bar(x.pct) : ''}</article>`).join('') || '<p class="mute sm drop-hint">Drag a project here</p>'}</div></section>`; }).join('')}</div>
      <p class="foot mute">Drag cards between columns to move a job through your pipeline.</p>`;
    let dragId = null;
    el.querySelectorAll('.bcard').forEach(c => {
      c.ondragstart = e => { dragId = c.dataset.id; e.dataTransfer.effectAllowed = 'move'; c.classList.add('drag'); };
      c.ondragend = () => c.classList.remove('drag');
      c.onclick = () => go('#p-' + c.dataset.id);
      c.onkeydown = e => { if (e.key === 'Enter') go('#p-' + c.dataset.id); };
    });
    el.querySelectorAll('.bcol').forEach(col => {
      col.ondragover = e => { e.preventDefault(); col.classList.add('over'); };
      col.ondragleave = () => col.classList.remove('over');
      col.ondrop = e => {
        e.preventDefault(); col.classList.remove('over');
        const p = BW.project(dragId); if (!p || p.status === col.dataset.status) return;
        const prev = p.status; p.status = col.dataset.status; db.put('projects', p);
        BW.toast(`${p.name} moved to ${p.status}`, () => { p.status = prev; db.put('projects', p); BW.app.render(); });
        BW.app.render();
      };
    });
  }

  function newProject() {
    const reg = BW.REG.projects;
    const n = Math.max(0, ...db.d.projects.map(p => +p.number || 0)) + 1;
    const base = { number: String(n), status: 'Bid', start: BW.nextWorkday(BW.addDays(BW.today(), 30)), color: '#1b8ebf' };
    const F = BW.F;
    const tplFields = [F('schedTpl', 'Schedule template', 'select', { half: 1, opts: ['None', ...Object.keys(BW.SCHEDULE_TEMPLATES)] }), F('budgetTpl', 'Budget template', 'select', { half: 1, opts: ['None', ...BW.BUDGET_TEMPLATES] })];
    BW.drawer.open({
      title: 'New project', saveLabel: 'Create project',
      body: `<div class="grid-f">${reg.fields.map(f => BW.fieldHtml(f, base[f.k], reg)).join('')}</div><h3 class="h3">Start from a template</h3><p class="mute sm">Templates build a linked schedule and a cost-code budget sized to the contract value. You can change everything afterwards.</p><div class="grid-f">${tplFields.map(f => BW.fieldHtml(f, f.k === 'schedTpl' ? 'Commercial' : 'Commercial')).join('')}</div>`,
      onSave: form => {
        const v = BW.readForm(reg.fields, form);
        const t = BW.readForm(tplFields, form);
        const p = db.put('projects', Object.assign(base, v));
        if (t.schedTpl && t.schedTpl !== 'None') BW.applyScheduleTemplate(p.id, t.schedTpl);
        if (t.budgetTpl && t.budgetTpl !== 'None') BW.applyBudgetTemplate(p.id, t.budgetTpl);
        BW.toast('Project created');
        go('#p-' + p.id);
      },
    });
  }
  BW.newProject = newProject;
  BW.editProject = pid => BW.editRecord('projects', BW.project(pid), { onSaved: () => {} });

  /* ================= project overview ================= */
  V.overview = (el, pid) => {
    const p = BW.project(pid);
    const { st, fin } = summary(p);
    const T = BW.today();
    const counts = [
      ['rfis', 'Open RFIs', BW.openItems('rfis', pid).length, BW.overdueItems('rfis', pid).length],
      ['submittals', 'Submittals in progress', BW.openItems('submittals', pid).length, BW.overdueItems('submittals', pid).length],
      ['changeOrders', 'Pending change orders', BW.openItems('changeOrders', pid).length, 0, money(BW.sum(db.list('changeOrders', pid).filter(c => c.status === 'Pending'), 'amount'), { short: true })],
      ['punch', 'Open punch items', BW.openItems('punch', pid).length, BW.overdueItems('punch', pid).length],
      ['selections', 'Selections awaiting client', db.list('selections', pid).filter(s => s.status === 'Awaiting client').length, BW.overdueItems('selections', pid).length],
      ['safety', 'Open safety actions', BW.openItems('safety', pid).length, 0],
    ].filter(c => c[2] || c[0] !== 'selections');
    const team = [['Project manager', p.pm], ['Superintendent', p.super], ['Client', p.client], ['Architect / engineer', p.architect]].filter(x => x[1]);
    const log = db.list('dailyLogs', pid).sort((a, b) => b.date.localeCompare(a.date))[0];
    const phs = st ? (() => { const s = st.s; const m = {}; const order = []; for (const a of s.acts) { const k = a.phase || 'General'; if (!m[k]) { m[k] = []; order.push(k); } m[k].push(a); } return order.map(k => { const rs = m[k].map(a => s.R.get(a.id)); const d = BW.sum(rs, 'dur'); return { k, s: rs.map(r => r.start).sort()[0], f: rs.map(r => r.finish).sort().pop(), pct: d ? BW.sum(m[k], a => (+a.pct || 0) * s.R.get(a.id).dur) / d : (m[k].every(a => (+a.pct || 0) >= 100) ? 100 : 0) }; }); })() : [];
    const span = st ? Math.max(1, BW.diffDays(st.start, st.finish)) : 1;
    const tpos = st ? BW.clamp(BW.diffDays(st.start, T) / span * 100, 0, 100) : 0;

    el.innerHTML = `<div class="ph"><div><p class="sub">${dot(p)}${[p.number, p.type, [p.address, p.city].filter(Boolean).join(', ')].filter(Boolean).map(esc).join(' · ')}</p><h1>${esc(p.name)}</h1><p class="sub">${BW.pill(p.status)} ${esc(BW.ccompany(p.client))}</p></div>
      <div class="row"><button class="btn" data-edit>Edit project</button><button class="btn primary" data-log>${icon('book')} New daily log</button></div></div>
      ${BW.kpiStrip([
        ['Complete', st ? `${Math.round(st.pct)}% ${bar(st.pct)}` : '—'],
        ['Forecast finish', st ? `${esc(BW.fmtDate(st.finish, true))} <small>${daysTxt(st.variance)}</small>` : '—'],
        ['Revised contract', fin.revisedContract ? money(fin.revisedContract) : '<span class="mute">Not entered</span>'],
        ['Projected margin', fin.revisedContract ? `<span class="${fin.marginPct < 8 ? 'neg' : ''}">${money(fin.margin)}</span> <small>${BW.pct(fin.marginPct, 1)}</small>` : '—'],
        ['Billed', `${money(fin.billed, { short: true })} <small>${BW.pct(fin.revisedContract ? fin.billed / fin.revisedContract * 100 : 0)} · ${money(fin.paid, { short: true })} paid${fin.waiting ? ` · ${money(fin.waiting, { short: true })} waiting` : ''}</small>`],
      ])}
      <div class="cols2 wide-l">
        <section class="card"><header class="ch"><h2>Schedule by phase</h2><a href="#p-${esc(pid)}-schedule">Open schedule</a></header>
          ${phs.length ? `<div class="phases"><div class="ph-today" style="left:calc(var(--phl) + (100% - var(--phl)) * ${tpos / 100})"><span>Today</span></div>${phs.map(x => { const l = BW.diffDays(st.start, x.s) / span * 100, w = Math.max(1.2, (BW.diffDays(x.s, x.f) + 1) / span * 100); return `<div class="phr"><span class="phn">${esc(x.k)}<small class="mute">${Math.round(x.pct)}%</small></span><span class="pht"><i style="left:${l}%;width:${w}%" class="${x.pct >= 100 ? 'done' : ''}" title="${esc(BW.fmtDate(x.s))} – ${esc(BW.fmtDate(x.f))}"><b style="width:${x.pct}%"></b></i></span></div>`; }).join('')}
          <div class="phr axis"><span></span><span class="pht"><small>${esc(BW.fmtDate(st.start, true))}</small><small>${esc(BW.fmtDate(st.finish, true))}</small></span></div></div>
          ${st.behind.length ? `<p class="sm"><span class="neg">Behind plan:</span> ${st.behind.slice(0, 3).map(b => `${esc(b.a.name)} (${b.a.pct || 0}% vs ${Math.round(b.expected)}%)`).join(', ')}</p>` : ''}`
          : `<div class="empty-s">No schedule yet. <a href="#p-${esc(pid)}-schedule">Build one from a template</a>.</div>`}
        </section>
        <section class="card"><header class="ch"><h2>Team</h2></header><ul class="team">${team.map(([r, id]) => { const c = BW.contact(id) || {}; return `<li><span class="av">${esc((c.name || '?').split(' ').map(s => s[0]).join('').slice(0, 2))}</span><span><b>${esc(c.name)}</b><small>${esc(r)}${c.company && c.company !== 'Blackwater Construction Group' ? ' · ' + esc(c.company) : ''}</small></span><span class="row">${c.phone ? `<a class="icon-btn" href="tel:${esc(c.phone)}" aria-label="Call ${esc(c.name)}">${icon('phone')}</a>` : ''}${c.email ? `<a class="icon-btn" href="mailto:${esc(c.email)}" aria-label="Email ${esc(c.name)}">${icon('mail')}</a>` : ''}</span></li>`; }).join('')}</ul></section>
      </div>
      <div class="tiles">${counts.map(([k, l, n, late, extra]) => `<a class="tile" href="#p-${esc(pid)}-${k}"><span>${icon(BW.REG[k].icon)} ${esc(l)}</span><b>${n}${extra ? ` <small>${esc(extra)}</small>` : ''}</b>${late ? `<small class="neg">${late} overdue</small>` : '<small class="mute">None late</small>'}</a>`).join('')}</div>
      <div class="cols2">
        <section class="card"><header class="ch"><h2>Coming up</h2></header>${agendaHtml(events(T, BW.addDays(T, 21), pid).slice(0, 10))}</section>
        <section class="card"><header class="ch"><h2>Latest daily log</h2><a href="#p-${esc(pid)}-dailyLogs">All logs</a></header>
          ${log ? `<p class="mute sm">${esc(BW.fmtDay(log.date))} · ${esc(log.weather)} ${esc(log.high)}°/${esc(log.low)}° · ${esc(log.crew)} workers · ${esc(BW.cname(log.author))}</p><p>${esc(log.work)}</p>${log.delays ? `<p class="sm"><b>Delays:</b> ${esc(log.delays)}</p>` : ''}${log.manpower ? `<pre class="mp">${esc(log.manpower)}</pre>` : ''}` : '<p class="empty-s">No logs yet.</p>'}
        </section>
      </div>
      ${p.description ? `<section class="card"><header class="ch"><h2>Scope</h2></header><p class="prewrap">${esc(p.description)}</p></section>` : ''}`;
    el.querySelector('[data-edit]').onclick = () => BW.editProject(pid);
    el.querySelector('[data-log]').onclick = () => BW.editRecord('dailyLogs', null, { pid });
  };

  /* ================= budget ================= */
  V.budget = (el, pid) => {
    const p = BW.project(pid);
    const f = BW.fin(pid);
    const T = f.tot;
    if (!f.rows.length) {
      el.innerHTML = `${BW.pageHead(p, 'Budget')}<div class="empty big">${icon('dollar')}<h3>No budget yet</h3><p>Spread the contract value across standard cost codes, then adjust each line.</p><div class="row center">${BW.BUDGET_TEMPLATES.map(k => `<button class="btn primary" data-tpl="${esc(k)}">Use ${esc(k.toLowerCase())} budget</button>`).join('')}<button class="btn" data-add>${icon('plus')} Add a cost code</button></div></div>`;
      el.querySelectorAll('[data-tpl]').forEach(b => b.onclick = () => { BW.applyBudgetTemplate(pid, b.dataset.tpl); BW.toast('Budget created'); BW.app.render(); });
      el.querySelector('[data-add]').onclick = () => editLine(pid, null);
      return;
    }
    const cols = [['original', 'Original budget'], ['coApproved', 'Approved changes'], ['revised', 'Revised budget'], ['coPending', 'Pending changes'], ['committed', 'Committed'], ['actual', 'Cost to date'], ['projected', 'Projected cost'], ['variance', 'Over / under']];
    el.innerHTML = `${BW.pageHead(p, 'Budget', `<button class="btn" data-csv>${icon('download')} Export</button><button class="btn primary" data-add>${icon('plus')} Cost code</button>`)}
      ${BW.kpiStrip([['Revised contract', money(f.revisedContract)], ['Projected cost', money(T.projected)], ['Projected margin', `<span class="${f.marginPct < 8 ? 'neg' : ''}">${money(f.margin)}</span> <small>${BW.pct(f.marginPct, 1)}</small>`], ['Committed', `${money(T.committed, { short: true })} <small>${BW.pct(T.revised ? T.committed / T.revised * 100 : 0)} of budget</small>`], ['Cost to date', money(T.actual, { short: true })], ['Billed to owner', `${money(f.billed, { short: true })} <small>${money(f.paid, { short: true })} paid</small>`]])}
      <div class="tbl-wrap"><table class="t stack budget">
        <thead><tr><th>Cost code</th>${cols.map(([, l]) => `<th class="num">${l}</th>`).join('')}</tr></thead>
        <tbody>${f.rows.map(r => `<tr data-code="${esc(r.code)}" tabindex="0" class="${r.variance < 0 ? 'over' : ''}"><td class="main"><span class="mute">${esc(r.code)}</span> ${esc(r.name)}</td>${cols.map(([k]) => `<td class="num">${k === 'variance' ? BW.varCell(r[k]) : r[k] ? money(r[k]) : '<span class="mute">—</span>'}</td>`).join('')}</tr>`).join('')}</tbody>
        <tfoot><tr><td>Total</td>${cols.map(([k]) => `<td class="num">${k === 'variance' ? BW.varCell(T[k]) : money(T[k])}</td>`).join('')}</tr></tfoot>
      </table></div>
      <p class="foot mute">Revised = original + approved change orders. Cost to date = subcontractor and PO billings + labor from time cards + expenses and receipts not tied to a subcontract. Projected = the larger of committed + labor or cost to date; codes with nothing committed assume the full budget will be spent.</p>
      <div class="cols2">
        <section class="card"><header class="ch"><h2>Contract</h2></header>${BW.kpiStrip([['Original contract', money(f.contract)], ['Approved change orders', money(f.coRevenue)], ['Pending change orders', money(f.pendingRevenue)], ['Revised contract', money(f.revisedContract)], ['Billed', money(f.billed)], ['Paid by owner', money(f.paid)], ['Waiting on payment', money(f.waiting)], ['Left to bill', money(f.revisedContract - f.billed)]])}<p class="row"><a href="#p-${esc(pid)}-changeOrders">Change orders</a> · <a href="#p-${esc(pid)}-payapps">Pay applications</a> · <a href="#p-${esc(pid)}-commitments">Commitments</a></p></section>
        <section class="card"><header class="ch"><h2>Where the money goes</h2></header>${(() => { const top = f.rows.slice().sort((a, b) => b.projected - a.projected).slice(0, 8); const mx = Math.max(...top.map(r => Math.max(r.projected, r.revised))) || 1; return `<div class="hbars">${top.map(r => `<div class="hb"><span>${esc(r.name)}</span><span class="hbt"><i style="width:${r.revised / mx * 100}%" class="rb"></i><i style="width:${r.projected / mx * 100}%" class="${r.variance < 0 ? 'pb over' : 'pb'}"></i></span><span class="num sm">${money(r.projected, { short: true })}</span></div>`).join('')}</div><div class="legend mute"><span><i class="lg rb"></i> Revised budget</span><span><i class="lg pb"></i> Projected cost</span></div>`; })()}</section>
      </div>`;
    el.querySelector('[data-add]').onclick = () => editLine(pid, null);
    el.querySelectorAll('tr[data-code]').forEach(tr => { const open = () => editLine(pid, tr.dataset.code); tr.onclick = open; tr.onkeydown = e => { if (e.key === 'Enter') open(); }; });
    el.querySelector('[data-csv]').onclick = () => BW.downloadCSV(`${p.number}-budget`, ['Cost code', 'Description', ...cols.map(c => c[1])], f.rows.map(r => [r.code, r.name, ...cols.map(([k]) => Math.round(r[k]))]));
  };

  function editLine(pid, code) {
    const line = code ? db.list('budget', pid).find(l => l.code === code) : null;
    const F = BW.F;
    const fields = [F('code', 'Cost code', 'code', { req: 1 }), F('original', 'Original budget', 'money', { req: 1 }), F('selfPerform', 'Self-performed: forecast the full budget even when partly committed', 'check'), F('notes', 'Notes', 'textarea', { rows: 2 })];
    const r = code ? BW.fin(pid).rows.find(x => x.code === code) : null;
    const rel = code ? `<h3 class="h3">Commitments on this code</h3>${(() => { const cm = db.list('commitments', pid).filter(c => c.code === code); return cm.length ? `<ul class="list">${cm.map(c => `<li>${esc(c.number)} ${esc(BW.ccompany(c.vendor))}: ${money(c.amount)} committed, ${money(c.billed)} billed</li>`).join('')}</ul>` : '<p class="mute sm">None. Projected cost assumes the full budget.</p>'; })()}` : '';
    BW.drawer.open({
      title: code ? `${code} ${BW.codeName(code)}` : 'Add cost code', sub: esc(BW.project(pid).name),
      body: `${r ? BW.kpiStrip([['Revised', money(r.revised)], ['Committed', money(r.committed)], ['Cost to date', money(r.actual)], ['Over / under', BW.varCell(r.variance)]]) : ''}<div class="grid-f">${fields.map(f => BW.fieldHtml(f, line ? line[f.k] : (f.k === 'code' ? code : ''))).join('')}</div>${rel}`,
      onSave: form => { const v = BW.readForm(fields, form); const out = Object.assign(line || { projectId: pid }, v); db.put('budget', out); BW.toast('Budget line saved'); BW.app.render(); },
      onDelete: line ? () => { const undo = db.del('budget', line.id); BW.toast('Budget line removed', undo); BW.app.render(); } : null,
    });
  }

  /* ================= calendar ================= */
  const CS = BW.ui.cal = { month: null, pid: '' };
  V.calendar = el => {
    const T = BW.today();
    const m0 = CS.month || T.slice(0, 8) + '01';
    const first = BW.parse(m0);
    const gridStart = BW.addDays(m0, -((first.getDay() + 6) % 7));
    const last = BW.iso(new Date(first.getFullYear(), first.getMonth() + 1, 0));
    const ev = events(gridStart, BW.addDays(gridStart, 41), CS.pid || null);
    const byDay = {}; ev.forEach(e => (byDay[e.d] = byDay[e.d] || []).push(e));
    const cells = Array.from({ length: 42 }, (_, i) => BW.addDays(gridStart, i));
    const shift = n => { CS.month = BW.iso(new Date(first.getFullYear(), first.getMonth() + n, 1)); BW.app.render(); };
    el.innerHTML = `<div class="ph"><div><h1>${BW.MONTHS[first.getMonth()]} ${first.getFullYear()}</h1><p class="sub">Milestones, activity starts, due dates and meetings from every project.</p></div>
      <div class="row"><select id="calP" aria-label="Filter by project"><option value="">All projects</option>${db.d.projects.filter(p => p.status !== 'Complete').map(p => `<option value="${esc(p.id)}" ${CS.pid === p.id ? 'selected' : ''}>${esc(p.number)} ${esc(p.name)}</option>`).join('')}</select>
      <div class="seg"><button data-m="-1" aria-label="Previous month">${icon('left')}</button><button data-m="0">Today</button><button data-m="1" aria-label="Next month">${icon('chevron')}</button></div></div></div>
      <div class="cal" role="grid">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="cal-h">${d}</div>`).join('')}
        ${cells.map(d => { const es = byDay[d] || []; return `<div class="cal-d ${d.slice(0, 7) !== m0.slice(0, 7) ? 'out' : ''} ${d === T ? 'today' : ''} ${BW.dow(d) % 6 === 0 ? 'we' : ''}"><span class="cal-n">${BW.parse(d).getDate()}</span>${es.slice(0, 4).map(e => `<a class="cev ${e.tone}" href="${esc(e.href)}" title="${esc(e.k + ': ' + e.t + (e.p ? ' · ' + e.p.name : ''))}" style="--c:${esc(e.p ? e.p.color : '#777')}">${esc(e.t)}</a>`).join('')}${es.length > 4 ? `<span class="more">+${es.length - 4} more</span>` : ''}</div>`; }).join('')}</div>
      <section class="card cal-list"><header class="ch"><h2>This month</h2></header>${agendaHtml(ev.filter(e => e.d >= m0 && e.d <= last))}</section>`;
    el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { if (b.dataset.m === '0') { CS.month = null; BW.app.render(); } else shift(+b.dataset.m); });
    el.querySelector('#calP').onchange = e => { CS.pid = e.target.value; BW.app.render(); };
  };

  /* ================= time cards ================= */
  const TS = BW.ui.time = { week: null };
  V.time = (el, pid) => {
    const wk = TS.week || BW.startOfWeek(BW.today());
    const days = Array.from({ length: 7 }, (_, i) => BW.addDays(wk, i));
    const entries = db.d.timeEntries.filter(t => t.date >= wk && t.date <= days[6] && (!pid || t.projectId === pid));
    const keys = [...new Set(entries.map(t => t.contactId + '|' + t.projectId))].sort((a, b) => BW.cname(a.split('|')[0]).localeCompare(BW.cname(b.split('|')[0])));
    const cost = BW.sum(entries, t => (t.hours || 0) * ((BW.contact(t.contactId) || {}).rate || 0));
    const p = pid && BW.project(pid);
    el.innerHTML = `<div class="ph"><div><h1>Time cards</h1><p class="sub">${p ? `${esc(p.number)} · ${esc(p.name)} · ` : ''}Hours by person and job. Labor cost posts to each project's budget by cost code.</p></div>
      <div class="row"><div class="seg"><button data-w="-7" aria-label="Previous week">${icon('left')}</button><button data-w="0">This week</button><button data-w="7" aria-label="Next week">${icon('chevron')}</button></div><button class="btn primary" data-new>${icon('plus')} Log time</button></div></div>
      ${BW.kpiStrip([['Week of', BW.fmtDate(wk, true)], ['Hours', BW.num(BW.sum(entries, 'hours'))], ['People', new Set(entries.map(t => t.contactId)).size], ['Labor cost', money(cost)]])}
      ${keys.length ? `<div class="tbl-wrap"><table class="t tc"><thead><tr><th>Person</th>${pid ? '' : '<th>Project</th>'}${days.map(d => `<th class="num ${d === BW.today() ? 'today' : ''}">${BW.DAYS[BW.dow(d)]} ${BW.parse(d).getDate()}</th>`).join('')}<th class="num">Total</th></tr></thead>
        <tbody>${keys.map(k => { const [cid, ppid] = k.split('|'); const mine = entries.filter(t => t.contactId === cid && t.projectId === ppid); const pp = BW.project(ppid); return `<tr><td class="main">${esc(BW.cname(cid))}<div class="mute sm">${esc((BW.contact(cid) || {}).role || '')}</div></td>${pid ? '' : `<td>${pp ? dot(pp) + esc(pp.number) : ''}</td>`}${days.map(d => { const h = BW.sum(mine.filter(t => t.date === d), 'hours'); return `<td class="num"><button class="hcell ${h ? '' : 'empty'}" data-c="${esc(cid)}" data-p="${esc(ppid)}" data-d="${d}" aria-label="${esc(BW.cname(cid))} ${esc(d)}">${h || '+'}</button></td>`; }).join('')}<td class="num"><b>${BW.sum(mine, 'hours')}</b></td></tr>`; }).join('')}</tbody>
        <tfoot><tr><td>Total</td>${pid ? '' : '<td></td>'}${days.map(d => `<td class="num">${BW.sum(entries.filter(t => t.date === d), 'hours') || ''}</td>`).join('')}<td class="num">${BW.sum(entries, 'hours')}</td></tr></tfoot></table></div>
        <p class="foot mute">Click a cell to add or edit hours for that day.</p>` : `<div class="empty">${icon('clock')}<h3>No time logged this week</h3><button class="btn primary" data-new>${icon('plus')} Log time</button></div>`}
      <div id="teList"></div>`;
    el.querySelectorAll('[data-w]').forEach(b => b.onclick = () => { TS.week = b.dataset.w === '0' ? null : BW.addDays(wk, +b.dataset.w); BW.app.render(); });
    el.querySelectorAll('[data-new]').forEach(b => b.onclick = () => BW.editRecord('timeEntries', null, { pid, defaults: { date: BW.today(), projectId: pid || '', code: '01-000' } }));
    el.querySelectorAll('.hcell').forEach(b => b.onclick = () => {
      const ex = entries.find(t => t.contactId === b.dataset.c && t.projectId === b.dataset.p && t.date === b.dataset.d);
      if (ex) BW.editRecord('timeEntries', ex, { pid });
      else { const prev = entries.find(t => t.contactId === b.dataset.c && t.projectId === b.dataset.p); BW.editRecord('timeEntries', null, { pid, defaults: { date: b.dataset.d, contactId: b.dataset.c, projectId: b.dataset.p, code: prev ? prev.code : '01-000', hours: 8 } }); }
    });
    BW.registerView(el.querySelector('#teList'), 'timeEntries', { pid, rows: entries, noHeader: true });
  };

  /* ================= reports ================= */
  V.reports = el => {
    const ps = db.d.projects.filter(p => p.status !== 'Bid').map(summary);
    const open = ps.filter(x => x.p.status !== 'Complete');
    const regs = ['rfis', 'submittals', 'changeOrders', 'punch', 'selections'];
    const labor = {}; db.d.timeEntries.forEach(t => { labor[t.projectId] = (labor[t.projectId] || 0) + (+t.hours || 0); });
    const lmax = Math.max(1, ...Object.values(labor));
    const tot = k => BW.sum(open, x => x.fin[k]);
    el.innerHTML = `<div class="ph"><div><h1>Reports</h1><p class="sub">Company-wide roll-ups. Print or save them for an owner or the weekly ops meeting.</p></div><div class="row"><button class="btn" data-print>${icon('print')} Print or save</button></div></div>
      <section class="card flush"><header class="ch"><h2>Financial summary</h2><span class="mute">Open jobs</span></header><div class="tbl-wrap"><table class="t stack">
        <thead><tr><th>Project</th><th class="num">Contract</th><th class="num">Approved COs</th><th class="num">Revised contract</th><th class="num">Projected cost</th><th class="num">Projected margin</th><th class="num">Billed</th><th class="num">Left to bill</th></tr></thead>
        <tbody>${open.map(x => `<tr><td class="main">${dot(x.p)}<a href="#p-${esc(x.p.id)}-budget">${esc(x.p.name)}</a></td><td class="num">${money(x.fin.contract)}</td><td class="num">${money(x.fin.coRevenue)}</td><td class="num">${money(x.fin.revisedContract)}</td><td class="num">${money(x.fin.tot.projected)}</td><td class="num"><span class="${x.fin.marginPct < 8 ? 'neg' : ''}">${money(x.fin.margin)}</span> <small class="mute">${BW.pct(x.fin.marginPct, 1)}</small></td><td class="num">${money(x.fin.billed)}</td><td class="num">${money(x.fin.revisedContract - x.fin.billed)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td>Total</td><td class="num">${money(tot('contract'))}</td><td class="num">${money(tot('coRevenue'))}</td><td class="num">${money(tot('revisedContract'))}</td><td class="num">${money(BW.sum(open, x => x.fin.tot.projected))}</td><td class="num">${money(tot('margin'))}</td><td class="num">${money(tot('billed'))}</td><td class="num">${money(tot('revisedContract') - tot('billed'))}</td></tr></tfoot></table></div></section>
      <section class="card flush"><header class="ch"><h2>Schedule performance</h2></header><div class="tbl-wrap"><table class="t stack">
        <thead><tr><th>Project</th><th>Progress</th><th>Baseline finish</th><th>Forecast finish</th><th>Variance</th><th class="num">Behind plan</th><th class="num">Critical open</th></tr></thead>
        <tbody>${open.filter(x => x.st).map(x => `<tr><td class="main">${dot(x.p)}<a href="#p-${esc(x.p.id)}-schedule">${esc(x.p.name)}</a></td><td>${bar(x.pct)} <span class="sm">${Math.round(x.pct)}%</span></td><td>${esc(BW.fmtDate(x.st.baseline, true))}</td><td>${esc(BW.fmtDate(x.st.finish, true))}</td><td>${daysTxt(x.st.variance)}</td><td class="num">${x.st.behind.length}</td><td class="num">${x.st.critical}</td></tr>`).join('')}</tbody></table></div></section>
      <section class="card flush"><header class="ch"><h2>Open items by project</h2><span class="mute">Late in red</span></header><div class="tbl-wrap"><table class="t stack">
        <thead><tr><th>Project</th>${regs.map(k => `<th class="num">${esc(BW.REG[k].label)}</th>`).join('')}</tr></thead>
        <tbody>${open.map(x => `<tr><td class="main">${dot(x.p)}${esc(x.p.name)}</td>${regs.map(k => { const n = BW.openItems(k, x.p.id).length, l = BW.overdueItems(k, x.p.id).length; return `<td class="num"><a href="#p-${esc(x.p.id)}-${k}">${n}</a>${l ? ` <small class="neg">${l}</small>` : ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div></section>
      <section class="card"><header class="ch"><h2>Labor hours logged</h2><span class="mute">All time entries</span></header>
        <div class="hbars">${Object.keys(labor).sort((a, b) => labor[b] - labor[a]).map(id => { const p = BW.project(id); return p ? `<div class="hb"><span>${dot(p)}${esc(p.name)}</span><span class="hbt"><i class="pb" style="width:${labor[id] / lmax * 100}%"></i></span><span class="num sm">${BW.num(labor[id])} h</span></div>` : ''; }).join('')}</div></section>`;
    el.querySelector('[data-print]').onclick = () => BW.printView(el, 'Blackwater reports');
  };

  /* ================= settings ================= */
  V.settings = el => {
    const s = db.d.settings;
    const shared = BW.sync.shared;
    let size = 0; try { size = new Blob([localStorage.getItem('blackwater-pm-v1') || '']).size; } catch (e) { /* storage blocked */ }
    const where = shared ? 'the shared database' : 'this browser';
    const count = BW.COLLECTIONS.reduce((t, c) => t + db.d[c].length, 0);
    el.innerHTML = `<div class="ph"><div><h1>Settings</h1><p class="sub">Company details, cost codes, backups and sample data.</p></div></div>
      <div class="cols2">
        <section class="card"><header class="ch"><h2>Company</h2></header>
          <div class="fld"><label for="coName">Company name</label><input id="coName" value="${esc(s.company)}"></div>
          <p class="mute sm">${shared ? `Data lives in the shared project database: ${BW.num(count)} records of 25,000 allowed. Everyone you share this page with sees changes live. Export a backup now and then to keep your own copy.` : `Data lives in this browser only (${Math.round(size / 1024)} KB used of about 5,000 KB). Export a backup regularly, and import it on another phone or computer to move your data. Plan sheets you upload stay on this device and are not in the backup.`}</p>
          <div class="row"><button class="btn" data-export>${icon('download')} Export backup</button><label class="btn" for="imp">${icon('upload')} Import backup</label><input type="file" id="imp" accept="application/json,.json" hidden></div></section>
        <section class="card"><header class="ch"><h2>Starting data</h2></header>
          <p>${s.sample ? 'You are looking at made-up sample jobs, people and numbers so every screen has something in it. Clear them' + (BW.seedReal ? ', or load Blackwater\'s current jobs,' : '') + ' when you are ready for real work.' : 'Your own data. Either set below replaces everything, so export a backup first.'}</p>
          <div class="row">${s.sample ? `<button class="btn danger" data-clearsample>Clear sample data</button>` : ''}<button class="btn" data-real>Load current Blackwater jobs</button><button class="btn" data-reset>Load sample data</button></div></section>
      </div>
      <section class="card"><header class="ch"><h2>Cost codes</h2><button class="btn sm" data-addcode>${icon('plus')} Add code</button></header>
        <div class="tbl-wrap"><table class="t"><thead><tr><th>Code</th><th>Description</th><th class="num">Used on budgets</th><th></th></tr></thead>
        <tbody>${db.d.costCodes.map((c, i) => `<tr><td><input class="cc" data-i="${i}" data-k="code" value="${esc(c.code)}" aria-label="Code"></td><td><input class="cc" data-i="${i}" data-k="name" value="${esc(c.name)}" aria-label="Description"></td><td class="num">${db.d.budget.filter(b => b.code === c.code).length}</td><td><button class="icon-btn" data-rmcode="${i}" aria-label="Remove ${esc(c.code)}">${icon('trash')}</button></td></tr>`).join('')}</tbody></table></div></section>
      <section class="card"><header class="ch"><h2>Keyboard shortcuts</h2></header><ul class="kbd-list"><li><kbd>Ctrl</kbd> <kbd>K</kbd> or <kbd>/</kbd> Search and jump anywhere</li><li><kbd>N</kbd> New record on the current page</li><li><kbd>Ctrl</kbd> <kbd>Enter</kbd> Save the open form</li><li><kbd>Esc</kbd> Close a form or search</li></ul></section>`;
    const n = el.querySelector('#coName'); n.onchange = () => { s.company = n.value.trim() || 'Blackwater Construction Group'; db.save(); BW.app.render(); BW.toast('Saved'); };
    el.querySelector('[data-export]').onclick = () => BW.download(`blackwater-pm-backup-${BW.today()}.json`, JSON.stringify(db.d, null, 1));
    el.querySelector('#imp').onchange = e => {
      const f = e.target.files[0]; if (!f) return;
      f.text().then(async t => {
        let data; try { data = JSON.parse(t); } catch (err) { BW.toast('That file is not a valid backup'); return; }
        if (!data || !Array.isArray(data.projects)) { BW.toast('That file is not a Blackwater PM backup'); return; }
        if (!(await BW.confirmBox('Replace all data?', `Importing ${data.projects.length} projects will replace everything currently in ${where}.`, 'Import'))) return;
        db.replace(data); BW.toast('Backup imported'); BW.app.render();
      });
    };
    const c = el.querySelector('[data-clearsample]');
    if (c) c.onclick = async () => {
      if (!(await BW.confirmBox('Clear sample data?', 'All sample projects, people and records will be removed. Cost codes and settings stay. Export a backup first if you have added anything you want to keep.', 'Clear data'))) return;
      for (const k of BW.COLLECTIONS) db.d[k] = [];
      s.sample = false; db.save(true); BW.toast('Sample data cleared. Start with New project.'); location.hash = '#dashboard'; BW.app.render();
    };
    el.querySelector('[data-reset]').onclick = async () => {
      if (!(await BW.confirmBox('Load sample data?', `This replaces everything in ${where} with the sample set${shared ? ', for everyone' : ''}.`, 'Load sample'))) return;
      db.reset(BW.seed); BW.toast('Sample data loaded'); location.hash = '#dashboard'; BW.app.render();
    };
    if (!BW.seedReal) { const r = el.querySelector('[data-real]'); if (r) r.remove(); }
    if (el.querySelector('[data-real]')) el.querySelector('[data-real]').onclick = async () => {
      if (!(await BW.confirmBox("Load Blackwater's current jobs?", `This replaces everything in ${where} with the six current jobs, trade partners and agency contacts${shared ? ', for everyone' : ''}.`, 'Load jobs'))) return;
      db.reset(BW.seedReal); BW.toast('Current jobs loaded'); location.hash = '#dashboard'; BW.app.render();
    };
    el.querySelectorAll('.cc').forEach(i => i.onchange = () => { const cc = db.d.costCodes[+i.dataset.i]; const old = cc.code; cc[i.dataset.k] = i.value.trim(); if (i.dataset.k === 'code') for (const col of ['budget', 'commitments', 'changeOrders', 'timeEntries']) db.d[col].forEach(r => { if (r.code === old) r.code = cc.code; }); db.save(); BW.toast('Cost code saved'); });
    el.querySelectorAll('[data-rmcode]').forEach(b => b.onclick = () => { const i = +b.dataset.rmcode; const [rm] = db.d.costCodes.splice(i, 1); db.save(); BW.toast(`Removed ${rm.code}`, () => { db.d.costCodes.splice(i, 0, rm); db.save(); BW.app.render(); }); BW.app.render(); });
    el.querySelector('[data-addcode]').onclick = () => { db.d.costCodes.push({ code: '99-000', name: 'New cost code' }); db.d.costCodes.sort((a, b) => a.code.localeCompare(b.code)); db.save(); BW.app.render(); };
  };
})(window.BW);
