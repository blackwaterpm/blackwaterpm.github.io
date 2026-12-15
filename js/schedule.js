/* Blackwater PM — CPM scheduling engine and schedule views (Gantt, lookahead, resources) */
(function (BW) {
  const { esc, db, wd, fromWd } = BW;

  /* "4, 7SS+2, 9FF-1" -> [{n:4,type:'FS',lag:0}, ...] */
  BW.parsePreds = s => String(s || '').split(/[,;]/).map(t => t.trim()).filter(Boolean).map(t => {
    const m = t.match(/^(\d+)\s*(FS|SS|FF)?\s*([+-]\s*\d+)?\s*d?$/i);
    return m ? { n: +m[1], type: (m[2] || 'FS').toUpperCase(), lag: m[3] ? parseInt(m[3].replace(/\s/g, ''), 10) : 0 } : null;
  }).filter(Boolean);

  /* Critical path method: forward and backward pass in workdays (Mon–Fri). */
  BW.cpm = pid => {
    const p = BW.project(pid) || {};
    const acts = db.list('activities', pid).slice().sort((a, b) => a.n - b.n);
    const byN = new Map(acts.map(a => [a.n, a]));
    const P0 = wd(p.start || BW.today());
    const preds = new Map(), succs = new Map(acts.map(a => [a.id, []]));
    for (const a of acts) {
      const ps = BW.parsePreds(a.preds).filter(x => byN.has(x.n) && x.n !== a.n);
      preds.set(a.id, ps);
      for (const x of ps) succs.get(byN.get(x.n).id).push({ a, type: x.type, lag: x.lag });
    }
    // topological order (Kahn)
    const indeg = new Map(acts.map(a => [a.id, preds.get(a.id).length]));
    const queue = acts.filter(a => !indeg.get(a.id));
    const order = [];
    while (queue.length) {
      const a = queue.shift(); order.push(a);
      for (const s of succs.get(a.id)) { indeg.set(s.a.id, indeg.get(s.a.id) - 1); if (!indeg.get(s.a.id)) queue.push(s.a); }
    }
    const loop = acts.filter(a => !order.includes(a));
    order.push(...loop);
    const R = new Map();
    for (const a of order) {
      const dur = a.milestone ? 0 : Math.max(0, Math.round(+a.dur || 0));
      let es = P0;
      if (a.snet) es = Math.max(es, wd(a.snet));
      for (const x of preds.get(a.id)) {
        const q = R.get(byN.get(x.n).id);
        if (!q) continue;
        if (x.type === 'SS') es = Math.max(es, q.es + x.lag);
        else if (x.type === 'FF') es = Math.max(es, q.ef + x.lag - dur);
        else es = Math.max(es, q.ef + x.lag);
      }
      R.set(a.id, { es, ef: es + dur, dur });
    }
    const finish = Math.max(P0, ...[...R.values()].map(r => r.ef));
    for (const a of order.slice().reverse()) {
      const r = R.get(a.id);
      let lf = finish;
      for (const s of succs.get(a.id)) {
        const q = R.get(s.a.id);
        if (q.ls === undefined) continue;
        if (s.type === 'SS') lf = Math.min(lf, q.ls - s.lag + r.dur);
        else if (s.type === 'FF') lf = Math.min(lf, q.lf - s.lag);
        else lf = Math.min(lf, q.ls - s.lag);
      }
      r.lf = lf; r.ls = lf - r.dur; r.tf = r.ls - r.es; r.crit = r.tf <= 0;
      r.start = fromWd(r.es);
      r.finish = r.dur ? fromWd(r.ef - 1) : fromWd(r.es);
    }
    const finishDate = acts.length ? [...R.values()].map(r => r.finish).sort().pop() : fromWd(P0);
    return { acts, R, preds, byN, P0, finish, finishDate, loop };
  };

  BW.schedStats = pid => {
    const s = BW.cpm(pid);
    if (!s.acts.length) return null;
    const t = wd(BW.today());
    let wsum = 0, w = 0;
    const behind = [];
    for (const a of s.acts) {
      const r = s.R.get(a.id);
      const pc = +a.pct || 0;
      if (r.dur) { wsum += r.dur * pc; w += r.dur; }
      const expected = r.dur ? BW.clamp((t - r.es) / r.dur * 100, 0, 100) : (t > r.es ? 100 : 0);
      if (pc < 100 && expected - pc > 15) behind.push({ a, r, expected, gap: expected - pc });
    }
    const starts = s.acts.map(a => s.R.get(a.id).start).sort();
    const bf = s.acts.map(a => a.bf).filter(Boolean).sort().pop();
    const finish = s.finishDate;
    const variance = bf ? wd(finish) - wd(bf) : null;
    const milestones = s.acts.filter(a => a.milestone).map(a => ({ a, r: s.R.get(a.id) }));
    return { s, pct: w ? wsum / w : 0, start: starts[0], finish, baseline: bf, variance, behind: behind.sort((x, y) => y.gap - x.gap), milestones, critical: s.acts.filter(a => s.R.get(a.id).crit && (+a.pct || 0) < 100).length };
  };

  BW.setBaseline = pid => {
    const s = BW.cpm(pid);
    for (const a of s.acts) { const r = s.R.get(a.id); a.bs = r.start; a.bf = r.finish; }
    db.save();
  };

  /* ---------- schedule view ---------- */
  const ZOOM = { day: 26, week: 9, month: 3.2 };
  const VS = BW.ui.sched = { view: 'gantt', zoom: 'week', crit: true, base: true, links: true, collapsed: {} };

  BW.views.schedule = (el, pid) => {
    const p = BW.project(pid);
    const st = BW.schedStats(pid);
    if (!st) {
      el.innerHTML = `${pageHead(p, 'Schedule')}<div class="empty big">${BW.icon('gantt')}<h3>No schedule yet</h3>
        <p>Start from a template (activities, durations and logic already linked), then adjust it to this job. Or build it one activity at a time.</p>
        <div class="row center">${Object.keys(BW.SCHEDULE_TEMPLATES).map(k => `<button class="btn primary" data-tpl="${esc(k)}">Use ${esc(k.toLowerCase())} template</button>`).join('')}<button class="btn" data-add>${BW.icon('plus')} Add activity</button></div></div>`;
      el.querySelectorAll('[data-tpl]').forEach(b => b.onclick = () => { BW.applyScheduleTemplate(pid, b.dataset.tpl); BW.toast('Schedule created from template'); BW.app.render(); });
      el.querySelector('[data-add]').onclick = () => editActivity(pid, null);
      return;
    }
    const v = st.variance;
    el.innerHTML = `${pageHead(p, 'Schedule', `<button class="btn" data-baseline title="Save current dates as the baseline to measure slippage against">${BW.icon('flag')} Set baseline</button><button class="btn" data-csv>${BW.icon('download')} Export</button><button class="btn primary" data-add>${BW.icon('plus')} Activity</button>`)}
      ${BW.kpiStrip([
        ['Complete', BW.pct(st.pct)],
        ['Start', BW.fmtDate(st.start, true)],
        ['Forecast finish', BW.fmtDate(st.finish, true)],
        ['Baseline finish', st.baseline ? BW.fmtDate(st.baseline, true) : 'Not set'],
        ['Variance', v == null ? '—' : v > 0 ? `<span class="neg">${v} workdays late</span>` : v < 0 ? `<span class="pos">${-v} workdays early</span>` : '<span class="pos">On baseline</span>'],
        ['Behind plan', st.behind.length ? `<span class="neg">${st.behind.length} activities</span>` : '0'],
      ])}
      ${st.s.loop.length ? `<div class="note bad">${BW.icon('alert')} Circular logic between ${st.s.loop.length} activities, starting with ${st.s.loop.slice(0, 4).map(a => esc(a.n + ' ' + a.name)).join(', ')}. Fix the predecessors so dates calculate correctly.</div>` : ''}
      <div class="toolbar">
        <div class="seg" role="tablist" aria-label="Schedule view">${[['gantt', 'Gantt'], ['look', '3-week lookahead'], ['res', 'Resources']].map(([k, l]) => `<button role="tab" aria-selected="${VS.view === k}" class="${VS.view === k ? 'on' : ''}" data-view="${k}">${l}</button>`).join('')}</div>
        ${VS.view === 'gantt' ? `<div class="seg" aria-label="Zoom">${['day', 'week', 'month'].map(z => `<button class="${VS.zoom === z ? 'on' : ''}" data-zoom="${z}">${z[0].toUpperCase() + z.slice(1)}</button>`).join('')}</div>
        <label class="chk"><input type="checkbox" data-t="crit" ${VS.crit ? 'checked' : ''}> Critical path</label>
        <label class="chk"><input type="checkbox" data-t="base" ${VS.base ? 'checked' : ''}> Baseline</label>
        <label class="chk"><input type="checkbox" data-t="links" ${VS.links ? 'checked' : ''}> Links</label>` : ''}
      </div>
      <div id="schedBody"></div>`;
    const body = el.querySelector('#schedBody');
    if (VS.view === 'gantt') gantt(body, pid, st);
    else if (VS.view === 'look') lookahead(body, pid, st);
    else resources(body, pid, st);

    el.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { VS.view = b.dataset.view; BW.app.render(); });
    el.querySelectorAll('[data-zoom]').forEach(b => b.onclick = () => { VS.zoom = b.dataset.zoom; BW.app.render(); });
    el.querySelectorAll('[data-t]').forEach(c => c.onchange = () => { VS[c.dataset.t] = c.checked; BW.app.render(); });
    el.querySelector('[data-add]').onclick = () => editActivity(pid, null);
    el.querySelector('[data-baseline]').onclick = async () => {
      if (st.baseline && !(await BW.confirmBox('Replace the baseline?', 'The current baseline will be overwritten with today\'s forecast dates. Variance will reset to zero.', 'Set baseline'))) return;
      BW.setBaseline(pid); BW.toast('Baseline saved'); BW.app.render();
    };
    el.querySelector('[data-csv]').onclick = () => BW.downloadCSV(`${p.number}-schedule`, ['ID', 'Phase', 'Activity', 'Duration', 'Start', 'Finish', 'Predecessors', '% complete', 'Total float', 'Critical', 'Resource', 'Baseline start', 'Baseline finish'],
      st.s.acts.map(a => { const r = st.s.R.get(a.id); return [a.n, a.phase, a.name, r.dur, r.start, r.finish, a.preds, a.pct || 0, r.tf, r.crit ? 'Yes' : 'No', BW.ccompany(a.res), a.bs, a.bf]; }));
  };

  function pageHead(p, title, actions = '') {
    return `<div class="ph"><div><h1>${esc(title)}</h1><p class="sub">${esc(p.number)} · ${esc(p.name)}</p></div><div class="row">${actions}</div></div>`;
  }
  BW.pageHead = pageHead;

  function phases(acts) {
    const out = [], map = {};
    for (const a of acts) { const k = a.phase || 'General'; if (!map[k]) { map[k] = { name: k, acts: [] }; out.push(map[k]); } map[k].acts.push(a); }
    return out;
  }

  function gantt(el, pid, st) {
    const { s } = st;
    const ppd = ZOOM[VS.zoom];
    const dates = s.acts.flatMap(a => { const r = s.R.get(a.id); return [r.start, r.finish, a.bs, a.bf]; }).filter(Boolean).sort();
    let from = BW.addDays(dates[0], -7), to = BW.addDays(dates[dates.length - 1], 21);
    from = VS.zoom === 'month' ? BW.iso(new Date(BW.parse(from).getFullYear(), BW.parse(from).getMonth(), 1)) : BW.startOfWeek(from);
    const days = BW.diffDays(from, to) + 1;
    const W = Math.round(days * ppd);
    const x = d => BW.diffDays(from, d) * ppd;
    const RH = 34;

    // header tiers
    let top = '', bot = '';
    for (let d = from; d <= to;) {
      const dt = BW.parse(d);
      const next = BW.iso(new Date(dt.getFullYear(), dt.getMonth() + 1, 1));
      const end = next > to ? BW.addDays(to, 1) : next;
      top += `<div class="gm" style="left:${x(d)}px;width:${BW.diffDays(d, end) * ppd}px">${BW.MONTHS[dt.getMonth()]} ${VS.zoom === 'month' && dt.getMonth() ? '' : dt.getFullYear()}</div>`;
      d = next;
    }
    if (VS.zoom === 'day') for (let i = 0; i < days; i++) { const d = BW.addDays(from, i); const w = BW.dow(d); bot += `<div class="gd ${w === 0 || w === 6 ? 'we' : ''}" style="left:${i * ppd}px;width:${ppd}px">${BW.parse(d).getDate()}</div>`; }
    else if (VS.zoom === 'week') for (let d = BW.startOfWeek(from); d <= to; d = BW.addDays(d, 7)) bot += `<div class="gd" style="left:${x(d)}px;width:${7 * ppd}px">${BW.parse(d).getDate()}</div>`;

    // rows
    const rows = [];
    for (const ph of phases(s.acts)) {
      const rs = ph.acts.map(a => s.R.get(a.id));
      const ps = rs.map(r => r.start).sort()[0], pf = rs.map(r => r.finish).sort().pop();
      const pdur = BW.sum(rs, 'dur');
      const ppct = pdur ? BW.sum(ph.acts, a => (+a.pct || 0) * s.R.get(a.id).dur) / pdur : 0;
      rows.push({ kind: 'phase', ph, ps, pf, ppct, crit: rs.some(r => r.crit) });
      if (!VS.collapsed[pid + ph.name]) for (const a of ph.acts) rows.push({ kind: 'act', a, r: s.R.get(a.id) });
    }
    const yOf = {};
    rows.forEach((row, i) => { if (row.kind === 'act') yOf[row.a.n] = i * RH + RH / 2; });
    const tx = x(BW.today());

    let links = '';
    if (VS.links) for (const row of rows) {
      if (row.kind !== 'act') continue;
      for (const pr of s.preds.get(row.a.id)) {
        const pa = s.byN.get(pr.n); if (yOf[pa.n] === undefined) continue;
        const q = s.R.get(pa.id), r = row.r;
        const y1 = yOf[pa.n], y2 = yOf[row.a.n];
        const crit = VS.crit && q.crit && r.crit;
        const sx = pr.type === 'SS' ? x(q.start) : x(q.finish) + (q.dur ? ppd : 0);
        const ex = pr.type === 'FF' ? x(r.finish) + (r.dur ? ppd : 0) : x(r.start);
        const dir = y2 > y1 ? 1 : -1;
        const d = pr.type === 'SS' ? `M${sx},${y1} h-6 V${y2} H${ex - 1}` : pr.type === 'FF' ? `M${sx},${y1} h8 V${y2} H${ex + 2}`
          : ex - sx >= 10 ? `M${sx},${y1} H${ex - 5} V${y2 - dir * 9}` : `M${sx},${y1} h5 V${y1 + dir * RH / 2} H${ex - 8} V${y2} H${ex - 1}`;
        links += `<path d="${d}" class="${crit ? 'crit' : ''}" marker-end="url(#${crit ? 'ahc' : 'ah'})"/>`;
      }
    }

    const bar = row => {
      if (row.kind === 'phase') {
        const l = x(row.ps), w = BW.diffDays(row.ps, row.pf) * ppd + ppd;
        return `<div class="gph" style="left:${l}px;width:${w}px"><i style="width:${row.ppct}%"></i></div>`;
      }
      const { a, r } = row;
      const crit = VS.crit && r.crit && (+a.pct || 0) < 100;
      const base = VS.base && a.bs ? `<div class="gbase" style="left:${x(a.bs)}px;width:${Math.max(ppd, (BW.diffDays(a.bs, a.bf) + 1) * ppd)}px" title="Baseline ${esc(BW.fmtDate(a.bs))} – ${esc(BW.fmtDate(a.bf))}"></div>` : '';
      const tip = `${a.n} ${a.name}\n${BW.fmtDate(r.start, true)} – ${BW.fmtDate(r.finish, true)} · ${r.dur} workdays\nTotal float ${r.tf} days${r.crit ? ' (critical)' : ''}\n${a.pct || 0}% complete${a.res ? '\n' + BW.ccompany(a.res) : ''}`;
      if (!r.dur) return `${base}<div class="gms ${crit ? 'crit' : ''} ${(+a.pct || 0) >= 100 ? 'done' : ''}" style="left:${x(r.start) - 7}px" title="${esc(tip)}"></div><span class="glab" style="left:${x(r.start) + 12}px">${esc(BW.fmtDate(r.start))}</span>`;
      const l = x(r.start), w = Math.max(ppd, (BW.diffDays(r.start, r.finish) + 1) * ppd);
      return `${base}<div class="gbar ${crit ? 'crit' : ''} ${(+a.pct || 0) >= 100 ? 'done' : ''}" style="left:${l}px;width:${w}px" title="${esc(tip)}"><i style="width:${+a.pct || 0}%"></i></div><span class="glab" style="left:${l + w + 6}px">${esc(BW.ccompany(a.res))}</span>`;
    };

    const weekend = VS.zoom === 'day' ? `background-image:repeating-linear-gradient(90deg,transparent 0 ${5 * ppd}px,var(--we) ${5 * ppd}px ${7 * ppd}px);background-position:${x(BW.startOfWeek(from))}px 0;` : '';
    el.innerHTML = `<div class="gwrap" style="--rh:${RH}px">
      <div class="gscroll">
        <div class="ghead"><div class="gl gcols"><span>#</span><span>Activity</span><span class="r">Days</span><span>Start</span><span>Finish</span><span class="r">%</span></div>
          <div class="gt" style="width:${W}px"><div class="gtop">${top}</div><div class="gbot">${bot}</div></div></div>
        <div class="gbody">
          ${rows.map(row => row.kind === 'phase'
            ? `<div class="grw gphase"><div class="gl gcols"><button class="gtog" data-ph="${esc(row.ph.name)}" aria-expanded="${!VS.collapsed[pid + row.ph.name]}">${BW.icon('chevron', VS.collapsed[pid + row.ph.name] ? '' : 'rot')}</button><b>${esc(row.ph.name)}</b><span class="r">${wd(row.pf) - wd(row.ps) + 1}</span><span>${esc(BW.fmtDate(row.ps))}</span><span>${esc(BW.fmtDate(row.pf))}</span><span class="r">${Math.round(row.ppct)}</span></div><div class="gt" style="width:${W}px;${weekend}">${bar(row)}</div></div>`
            : `<div class="grw ${row.r.crit && VS.crit && (+row.a.pct || 0) < 100 ? 'iscrit' : ''}"><div class="gl gcols"><span class="mute">${row.a.n}</span><button class="gname" data-act="${esc(row.a.id)}">${row.a.milestone ? '◆ ' : ''}${esc(row.a.name)}</button><span class="r">${row.r.dur}</span><span>${esc(BW.fmtDate(row.r.start))}</span><span>${esc(BW.fmtDate(row.r.finish))}</span><span class="r">${+row.a.pct || 0}</span></div><div class="gt" style="width:${W}px;${weekend}">${bar(row)}</div></div>`).join('')}
          <svg class="glinks" width="${W}" height="${rows.length * RH}" style="width:${W}px;height:${rows.length * RH}px" aria-hidden="true">
            <defs><marker id="ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 8 4 0 8z" class="ahp"/></marker><marker id="ahc" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 8 4 0 8z" class="ahp crit"/></marker></defs>${links}</svg>
          ${tx >= 0 && tx <= W ? `<div class="gtoday" style="left:calc(var(--lw) + ${tx}px)"><span>Today</span></div>` : ''}
        </div>
      </div></div>
      <p class="foot mute">Click an activity to edit duration, logic or progress. Predecessors use activity numbers, like MS Project: <code>4</code>, <code>7SS+2</code>, <code>9FF</code>. Red bars are on the critical path; grey ghost bars are the baseline.</p>`;
    el.querySelectorAll('[data-act]').forEach(b => b.onclick = () => editActivity(pid, db.get('activities', b.dataset.act)));
    el.querySelectorAll('[data-ph]').forEach(b => b.onclick = () => { const k = pid + b.dataset.ph; VS.collapsed[k] = !VS.collapsed[k]; BW.app.render(); });
    const sc = el.querySelector('.gscroll');
    if (tx > 0) sc.scrollLeft = Math.max(0, tx - 260);
  }

  function lookahead(el, pid, st) {
    const { s } = st;
    const t0 = BW.startOfWeek(BW.today());
    const days = Array.from({ length: 15 }, (_, i) => BW.addWorkdays(t0, i));
    const end = days[14];
    const acts = s.acts.filter(a => { const r = s.R.get(a.id); return r.start <= end && r.finish >= t0 && ((+a.pct || 0) < 100 || r.finish >= BW.today()); })
      .sort((a, b) => s.R.get(a.id).start.localeCompare(s.R.get(b.id).start));
    const td = BW.today();
    el.innerHTML = acts.length ? `<div class="tbl-wrap"><table class="t look">
      <thead><tr><th>Activity</th><th>Responsible</th><th class="num">Float</th><th class="num">% done</th>${days.map((d, i) => `<th class="dcol ${d === td ? 'today' : ''} ${i % 5 === 0 ? 'wk' : ''}"><span>${BW.DAYS[BW.dow(d)][0]}</span>${BW.parse(d).getDate()}</th>`).join('')}</tr></thead>
      <tbody>${acts.map(a => { const r = s.R.get(a.id); return `<tr><td class="main"><button class="linkish" data-act="${esc(a.id)}">${esc(a.name)}</button><div class="mute sm">${esc(a.phase || '')} · ${esc(BW.fmtDate(r.start))} – ${esc(BW.fmtDate(r.finish))}</div></td>
        <td>${esc(BW.ccompany(a.res))}</td><td class="num ${r.tf <= 0 ? 'neg' : ''}">${r.tf}</td>
        <td class="num"><input type="number" class="pctin" min="0" max="100" step="5" value="${+a.pct || 0}" data-pct="${esc(a.id)}" aria-label="Percent complete for ${esc(a.name)}"></td>
        ${days.map((d, i) => `<td class="dcol ${d >= r.start && d <= r.finish ? (r.crit ? 'on crit' : 'on') : ''} ${d === td ? 'today' : ''} ${i % 5 === 0 ? 'wk' : ''}"></td>`).join('')}</tr>`; }).join('')}</tbody></table></div>
      <p class="foot mute">Three weeks starting ${esc(BW.fmtDate(t0))}. Update percent complete here during the weekly sub meeting; the schedule recalculates. Print this page for the field.</p>`
      : `<div class="empty">${BW.icon('calendar')}<h3>Nothing scheduled in the next three weeks</h3></div>`;
    el.querySelectorAll('[data-act]').forEach(b => b.onclick = () => editActivity(pid, db.get('activities', b.dataset.act)));
    el.querySelectorAll('[data-pct]').forEach(i => i.onchange = () => { const a = db.get('activities', i.dataset.pct); a.pct = BW.clamp(+i.value || 0, 0, 100); db.put('activities', a); BW.toast(`${a.name}: ${a.pct}%`); });
  }

  function resources(el, pid, st) {
    const { s } = st;
    const resIds = [...new Set(s.acts.map(a => a.res).filter(Boolean))];
    if (!resIds.length) { el.innerHTML = `<div class="empty">${BW.icon('users')}<h3>No resources assigned</h3><p>Assign a crew or trade partner to activities to see loading and conflicts.</p></div>`; return; }
    const first = BW.startOfWeek(st.start), last = st.finish;
    const weeks = []; for (let d = first; d <= last; d = BW.addDays(d, 7)) weeks.push(d);
    const conflicts = [];
    const rows = resIds.map(id => {
      const mine = s.acts.filter(a => a.res === id).map(a => ({ a, r: s.R.get(a.id) })).filter(x => x.r.dur);
      const load = {};
      for (const { r } of mine) for (let i = r.es; i < r.ef; i++) load[i] = (load[i] || 0) + 1;
      for (let i = 0; i < mine.length; i++) for (let j = i + 1; j < mine.length; j++) {
        const A = mine[i], B = mine[j];
        const o1 = Math.max(A.r.es, B.r.es), o2 = Math.min(A.r.ef, B.r.ef);
        if (o2 > o1) conflicts.push({ id, A, B, days: o2 - o1, from: fromWd(o1) });
      }
      const cells = weeks.map(w => { const i0 = wd(w); let busy = 0, peak = 0; for (let i = i0; i < i0 + 5; i++) { if (load[i]) busy++; peak = Math.max(peak, load[i] || 0); } return { busy, peak }; });
      return { id, cells, total: mine.reduce((t, x) => t + x.r.dur, 0) };
    });
    el.innerHTML = `<div class="tbl-wrap"><table class="t heat">
      <thead><tr><th>Resource</th><th class="num">Workdays</th>${weeks.map(w => `<th class="hw">${esc(BW.fmtDate(w))}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr><td class="main">${esc(BW.ccompany(r.id))}</td><td class="num">${r.total}</td>${r.cells.map(c => `<td class="hc ${c.peak > 1 ? 'over' : c.busy ? 'b' + c.busy : ''}" title="${c.busy} days busy${c.peak > 1 ? `, ${c.peak} activities at once` : ''}">${c.peak > 1 ? c.peak + '×' : ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <div class="legend mute"><span><i class="hc b5"></i> Busy</span><span><i class="hc over"></i> Over-allocated (overlapping activities)</span></div>
      <h3 class="h3">Conflicts to resolve <span class="mute">${conflicts.length}</span></h3>
      ${conflicts.length ? `<ul class="list">${conflicts.sort((a, b) => b.days - a.days).map(c => `<li><b>${esc(BW.ccompany(c.id))}</b> is on <button class="linkish" data-act="${esc(c.A.a.id)}">${esc(c.A.a.name)}</button> and <button class="linkish" data-act="${esc(c.B.a.id)}">${esc(c.B.a.name)}</button> at the same time for ${c.days} workdays from ${esc(BW.fmtDate(c.from))}. Confirm they can man both, or add a lag to level it.</li>`).join('')}</ul>` : '<p class="mute">No overlapping assignments. Every crew has one activity at a time.</p>'}`;
    el.querySelectorAll('[data-act]').forEach(b => b.onclick = () => editActivity(pid, db.get('activities', b.dataset.act)));
  }

  /* ---------- activity editor ---------- */
  function editActivity(pid, a) {
    const isNew = !a;
    const acts = db.list('activities', pid);
    const nextN = Math.max(0, ...acts.map(x => x.n)) + 1;
    const rec = a || { n: nextN, dur: 5, pct: 0, phase: (acts[acts.length - 1] || {}).phase || '', preds: acts.length ? String(Math.max(...acts.map(x => x.n))) : '' };
    const s = !isNew && BW.cpm(pid);
    const r = s && s.R.get(a.id);
    const F = BW.F;
    const fields = [F('name', 'Activity name', 'text', { req: 1 }), F('phase', 'Phase', 'text', { half: 1, list: [...new Set(acts.map(x => x.phase).filter(Boolean))] }), F('n', 'ID', 'number', { half: 1, req: 1 }),
      F('dur', 'Duration (workdays)', 'number', { half: 1 }), F('pct', '% complete', 'number', { half: 1 }),
      F('preds', 'Predecessors', 'text', { half: 1, ph: 'e.g. 4, 7SS+2', help: 'IDs, with FS (default), SS or FF and an optional lag in days.' }), F('snet', 'Start no earlier than', 'date', { half: 1 }),
      F('res', 'Resource / crew', 'contact', { half: 1, types: ['Subcontractor', 'Employee', 'Vendor'] }), F('milestone', 'Milestone (zero duration)', 'check', { half: 1 }), F('notes', 'Notes', 'textarea', { rows: 2 })];
    const info = r ? `<div class="infobox">${BW.kpiStrip([['Start', BW.fmtDate(r.start, true)], ['Finish', BW.fmtDate(r.finish, true)], ['Total float', `${r.tf} days${r.crit ? ' · critical' : ''}`], ['Baseline', a.bs ? `${BW.fmtDate(a.bs)} – ${BW.fmtDate(a.bf)}` : 'None']])}
      ${(() => { const su = s.acts.filter(x => BW.parsePreds(x.preds).some(q => q.n === a.n)); return su.length ? `<p class="mute sm">Successors: ${su.map(x => esc(x.n + ' ' + x.name)).join(', ')}</p>` : ''; })()}</div>` : '';
    BW.drawer.open({
      title: isNew ? 'New activity' : `${a.n} ${a.name}`,
      sub: `${esc(BW.project(pid).number)} · Schedule`,
      body: `${info}<div class="grid-f">${fields.map(f => BW.fieldHtml(f, rec[f.k])).join('')}</div>`,
      saveLabel: isNew ? 'Add activity' : 'Save changes',
      onSave: form => {
        const v = BW.readForm(fields, form);
        if (acts.some(x => x.n === v.n && x !== a)) { BW.toast(`ID ${v.n} is already used`); return false; }
        const out = Object.assign(a || { projectId: pid }, v);
        out.pct = BW.clamp(+out.pct || 0, 0, 100);
        out.dur = out.milestone ? 0 : Math.max(0, +out.dur || 0);
        db.put('activities', out);
        BW.toast(isNew ? 'Activity added' : 'Schedule recalculated');
        BW.app.render();
      },
      onDelete: isNew ? null : () => { const undo = db.del('activities', a.id); BW.toast('Activity deleted', undo); BW.app.render(); },
    });
  }
  BW.editActivity = editActivity;
})(window.BW);
