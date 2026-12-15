/* Blackwater PM — forms, drawer, and the generic register (list) engine */
(function (BW) {
  const { esc, db } = BW;
  BW.ui = { state: {} };
  BW.views = BW.views || {};

  /* ---------- form fields ---------- */
  function optionList(f, reg) { return f.opts === 'statuses' ? reg.statuses : (f.opts || []); }

  function contactOptions(types, v) {
    const groups = {};
    for (const c of db.d.contacts) {
      if (types && !types.includes(c.type)) continue;
      (groups[c.type] = groups[c.type] || []).push(c);
    }
    return Object.keys(groups).map(g => `<optgroup label="${esc(g)}">${groups[g].sort((a, b) => a.name.localeCompare(b.name)).map(c =>
      `<option value="${esc(c.id)}" ${c.id === v ? 'selected' : ''}>${esc(c.name)}${c.company && c.company !== c.name ? ' — ' + esc(c.company) : ''}</option>`).join('')}</optgroup>`).join('');
  }

  BW.fieldHtml = (f, v, reg = {}) => {
    const id = 'f_' + f.k;
    const req = f.req ? 'required' : '';
    v = v ?? '';
    let ctl;
    switch (f.t) {
      case 'textarea': ctl = `<textarea id="${id}" name="${f.k}" rows="${f.rows || 4}" ${req}>${esc(v)}</textarea>`; break;
      case 'select': ctl = `<select id="${id}" name="${f.k}" ${req}><option value="">—</option>${optionList(f, reg).map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`; break;
      case 'contact': ctl = `<select id="${id}" name="${f.k}" ${req}><option value="">—</option>${contactOptions(f.types, v)}</select>`; break;
      case 'project': ctl = `<select id="${id}" name="${f.k}" ${req}><option value="">—</option>${db.d.projects.map(p => `<option value="${esc(p.id)}" ${p.id === v ? 'selected' : ''}>${esc(p.number)} ${esc(p.name)}</option>`).join('')}</select>`; break;
      case 'code': ctl = `<select id="${id}" name="${f.k}" ${req}><option value="">—</option>${db.d.costCodes.map(c => `<option value="${esc(c.code)}" ${c.code === v ? 'selected' : ''}>${esc(c.code)} ${esc(c.name)}</option>`).join('')}</select>`; break;
      case 'check': return `<div class="fld ${f.half ? 'half' : ''} chkfld"><label class="chk" for="${id}"><input type="checkbox" id="${id}" name="${f.k}" ${v ? 'checked' : ''}> ${esc(f.l)}</label></div>`;
      case 'money': ctl = `<div class="money-in"><span>$</span><input type="number" id="${id}" name="${f.k}" step="0.01" inputmode="decimal" value="${esc(v)}" ${req}></div>`; break;
      case 'number': ctl = `<input type="number" id="${id}" name="${f.k}" step="${f.step || 'any'}" inputmode="decimal" value="${esc(v)}" ${req}>`; break;
      case 'date': ctl = `<input type="date" id="${id}" name="${f.k}" value="${esc(v)}" ${req}>`; break;
      case 'color': ctl = `<input type="color" id="${id}" name="${f.k}" value="${esc(v || '#1b8ebf')}">`; break;
      default: {
        const list = f.list ? `<datalist id="${id}_l">${f.list.map(o => `<option value="${esc(o)}">`).join('')}</datalist>` : '';
        ctl = `<input type="${['tel', 'email', 'url'].includes(f.t) ? f.t : 'text'}" id="${id}" name="${f.k}" value="${esc(v)}" ${f.list ? `list="${id}_l"` : ''} ${f.ph ? `placeholder="${esc(f.ph)}"` : ''} ${req} autocomplete="off">${list}`;
      }
    }
    return `<div class="fld ${f.half ? 'half' : ''} ${f.q ? 'q' : ''}"><label for="${id}">${esc(f.l)}${f.req ? ' <i>*</i>' : ''}</label>${ctl}${f.help ? `<small>${esc(f.help)}</small>` : ''}</div>`;
  };

  BW.readForm = (fields, root) => {
    const out = {};
    for (const f of fields) {
      const el = root.querySelector(`[name="${f.k}"]`);
      if (!el) continue;
      if (f.t === 'check') out[f.k] = el.checked;
      else if (f.t === 'number' || f.t === 'money') out[f.k] = el.value === '' ? '' : Number(el.value);
      else out[f.k] = el.value.trim();
    }
    return out;
  };

  /* ---------- side drawer ---------- */
  const drawer = {
    open({ title, sub = '', body, onSave, onDelete, saveLabel = 'Save', extra = '' }) {
      if (BW.sync && BW.sync.readOnly) { onSave = null; onDelete = null; }
      const el = BW.$('#drawer');
      el.innerHTML = `<form class="dr-in" novalidate>
        <header class="dr-h"><div><h2 id="drTitle">${esc(title)}</h2>${sub ? `<p class="mute">${sub}</p>` : ''}</div>
          <button type="button" class="icon-btn" data-close aria-label="Close">${BW.icon('x')}</button></header>
        <div class="dr-b">${body}${extra}</div>
        <footer class="dr-f">${onDelete ? `<button type="button" class="btn ghost danger-t" data-del>${BW.icon('trash')} Delete</button>` : ''}<span class="grow"></span>
          <button type="button" class="btn" data-close>Cancel</button>${onSave ? `<button type="submit" class="btn primary">${esc(saveLabel)}</button>` : ''}</footer></form>`;
      el.classList.add('open');
      el.setAttribute('aria-hidden', 'false');
      BW.$('#drScrim').classList.add('show');
      const form = el.querySelector('form');
      form.addEventListener('submit', e => {
        e.preventDefault();
        const bad = [...form.querySelectorAll('[required]')].find(i => !String(i.value).trim());
        if (bad) { bad.focus(); bad.classList.add('err'); BW.toast(`${bad.closest('.fld').querySelector('label').textContent.replace('*', '').trim()} is required`); return; }
        if (onSave && onSave(form) !== false) this.close();
      });
      form.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) form.requestSubmit(); });
      el.querySelectorAll('[data-close]').forEach(b => b.onclick = () => this.close());
      const del = el.querySelector('[data-del]');
      if (del) del.onclick = () => { this.close(); onDelete(); };
      this._prev = document.activeElement;
      setTimeout(() => { const f = form.querySelector('.dr-b input:not([type=checkbox]):not([readonly]), .dr-b select, .dr-b textarea'); (f || el.querySelector('.icon-btn')).focus(); }, 60);
      return form;
    },
    close() {
      const el = BW.$('#drawer');
      if (!el.classList.contains('open')) return;
      el.classList.remove('open');
      el.setAttribute('aria-hidden', 'true');
      BW.$('#drScrim').classList.remove('show');
      if (this._prev && this._prev.focus) this._prev.focus();
    },
    isOpen() { return BW.$('#drawer').classList.contains('open'); },
  };
  BW.drawer = drawer;

  /* ---------- edit any register record ---------- */
  BW.editRecord = (col, rec, opts = {}) => {
    const reg = BW.REG[col];
    const isNew = !rec;
    const pid = opts.pid || (rec && rec.projectId) || null;
    const base = isNew ? Object.assign({}, reg.defaults ? reg.defaults(pid) : {}, opts.defaults || {}) : rec;
    if (isNew) {
      if (reg.prefix && pid) base.number = base.number || BW.nextNumber(col, pid);
      if (reg.statuses && !base[reg.statusKey || 'status'] && reg.statusKey !== 'type') base[reg.statusKey || 'status'] = reg.statuses[0];
      if (reg.fields.some(f => f.k === 'date') && !base.date) base.date = BW.today();
      if (reg.fields.some(f => f.k === 'created') && !base.created) base.created = BW.today();
      if (pid && reg.fields.some(f => f.k === 'projectId') && !base.projectId) base.projectId = pid;
    }
    const fields = reg.fields;
    const p = pid && BW.project(pid);
    const when = !isNew && rec.updated ? `Last changed ${esc(BW.fmtDate(rec.updated.slice(0, 10), true))}<span id="drWho"></span>` : '';
    const sub = [p ? `${esc(p.number)} · ${esc(p.name)}` : '', when].filter(Boolean).join(' · ');
    if (!isNew && rec.updatedBy && BW.sync.shared) BW.sync.nameOf(rec.updatedBy).then(n => { const s = document.getElementById('drWho'); if (s && n) s.textContent = ` by ${n}`; });
    const title = isNew ? `New ${BW.lc(reg.singular)}` : (base.number ? `${base.number} ${base.title || base.subject || ''}` : (base.title || base.name || base.item || reg.singular));
    drawer.open({
      title, sub,
      body: `<div class="grid-f">${fields.map(f => BW.fieldHtml(f, base[f.k], reg)).join('')}</div>${opts.extra || ''}`,
      saveLabel: isNew ? `Create ${BW.lc(reg.singular)}` : 'Save changes',
      onSave: form => {
        const vals = BW.readForm(fields, form);
        const out = Object.assign({}, rec || {}, base, vals);
        if (pid && reg.scope !== 'company') out.projectId = pid;
        db.put(col, out);
        BW.toast(isNew ? `${reg.singular} created` : `${reg.singular} saved`);
        if (opts.onSaved) opts.onSaved(out);
        BW.app.render();
      },
      onDelete: isNew ? null : () => {
        const undo = db.del(col, rec.id);
        BW.toast(`${reg.singular} deleted`, undo);
        BW.app.render();
      },
    });
  };

  /* ---------- cell display ---------- */
  BW.cell = (reg, c, r) => {
    if (c.f) return c.f(r);
    const f = reg.fields.find(x => x.k === c.k) || { t: 'text' };
    const v = r[c.k];
    const sk = reg.statusKey || 'status';
    if (c.k === sk || c.k === 'priority' || (c.k === 'type' && reg === BW.REG.contacts)) return BW.pill(v);
    if (v === '' || v == null) return '';
    switch (f.t) {
      case 'date': {
        const od = c.k === reg.due && BW.isOverdue(reg, r);
        return `<span class="${od ? 'od' : ''}" title="${esc(BW.rel(v))}">${esc(BW.fmtDate(v))}${od ? ' · late' : ''}</span>`;
      }
      case 'money': return esc(BW.money(v));
      case 'contact': return esc(BW.cname(v));
      case 'project': { const p = BW.project(v); return p ? `<span class="dot" style="--c:${esc(p.color)}"></span>${esc(p.name)}` : ''; }
      case 'check': return v ? 'Yes' : '';
      default: return esc(v);
    }
  };
  BW.sortVal = (reg, c, r) => {
    if (c.s) return c.s(r);
    const f = reg.fields.find(x => x.k === c.k) || {};
    const v = r[c.k];
    if (f.t === 'contact') return BW.cname(v).toLowerCase();
    if (f.t === 'project') return BW.pname(v).toLowerCase();
    if (f.t === 'number' || f.t === 'money') return Number(v) || 0;
    return String(v ?? '').toLowerCase();
  };
  const searchText = (reg, r) => reg.fields.map(f => f.t === 'contact' ? BW.cname(r[f.k]) + ' ' + BW.ccompany(r[f.k]) : f.t === 'project' ? BW.pname(r[f.k]) : r[f.k]).join(' ').toLowerCase();

  /* ---------- register list view ---------- */
  BW.registerView = (el, col, opts = {}) => {
    const reg = BW.REG[col];
    const pid = opts.pid || null;
    const key = col + (pid || '');
    const st = BW.ui.state[key] = BW.ui.state[key] || { q: '', f: opts.filter || '', sort: reg.sortKey || (reg.prefix ? 'number' : null), dir: reg.sortDir || 1 };
    let all = pid ? db.list(col).filter(r => r.projectId === pid) : db.list(col);
    if (opts.rows) all = opts.rows;
    const sk = reg.statusKey || 'status';
    const cols = reg.cols.filter(c => !(pid && c.k === 'projectId'));

    const chips = [['', 'All', all.length]];
    if (reg.statuses) {
      if (reg.closed && reg.closed.length) chips.push(['@open', reg.statuses.includes('Open') ? 'Not closed' : 'Open', all.filter(r => BW.isOpen(reg, r)).length]);
      for (const s of reg.statuses) { const n = all.filter(r => r[sk] === s).length; if (n) chips.push([s, s, n]); }
    }
    if (reg.due) { const n = all.filter(r => BW.isOverdue(reg, r)).length; if (n) chips.push(['@late', 'Overdue', n]); }

    let rows = all;
    if (st.f === '@open') rows = rows.filter(r => BW.isOpen(reg, r));
    else if (st.f === '@late') rows = rows.filter(r => BW.isOverdue(reg, r));
    else if (st.f) rows = rows.filter(r => r[sk] === st.f);
    if (st.q) { const q = st.q.toLowerCase(); rows = rows.filter(r => searchText(reg, r).includes(q)); }
    if (st.sort) {
      const c = cols.find(x => x.k === st.sort) || { k: st.sort };
      rows = rows.slice().sort((a, b) => { const x = BW.sortVal(reg, c, a), y = BW.sortVal(reg, c, b); return (x > y ? 1 : x < y ? -1 : 0) * st.dir; });
    }

    const head = opts.noHeader ? '' : `<div class="ph"><div><h1>${esc(opts.title || reg.label)}</h1>${reg.blurb ? `<p class="sub">${esc(reg.blurb)}</p>` : ''}</div>
      <div class="row"><button class="btn" data-csv>${BW.icon('download')} Export</button><button class="btn primary" data-new>${BW.icon('plus')} New ${esc(BW.lc(reg.singular))}</button></div></div>`;

    el.innerHTML = `${head}${reg.summary && all.length ? reg.summary(all) : ''}${opts.before || ''}
      <div class="toolbar">
        <label class="srch">${BW.icon('search')}<input type="search" id="q_${col}" placeholder="Search ${esc(BW.lc(reg.label))}" value="${esc(st.q)}" aria-label="Search ${esc(reg.label)}"></label>
        <div class="chips" role="tablist">${chips.map(([v, l, n]) => `<button class="chip ${st.f === v ? 'on' : ''} ${v === '@late' ? 'late' : ''}" data-f="${esc(v)}">${esc(l)} <b>${n}</b></button>`).join('')}</div>
      </div>
      ${rows.length ? `<div class="tbl-wrap"><table class="t stack">
        <thead><tr>${cols.map(c => `<th class="${c.cls || ''} ${c.w || ''}"><button data-sort="${esc(c.k)}" class="${st.sort === c.k ? 'on' : ''}">${esc(c.l)}${st.sort === c.k ? (st.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`).join('')}</tr></thead>
        <tbody>${rows.map(r => `<tr data-id="${esc(r.id)}" tabindex="0" class="${BW.isOverdue(reg, r) ? 'late' : ''} ${reg.closed && !BW.isOpen(reg, r) ? 'done' : ''}">${cols.map(c => `<td class="${c.cls || ''} ${c.main ? 'main' : ''} ${c.w || ''}">${BW.cell(reg, c, r)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div><p class="foot mute">${rows.length} of ${all.length} ${esc(BW.lc(reg.label))}</p>`
        : `<div class="empty">${BW.icon(reg.icon)}<h3>${all.length ? 'Nothing matches' : `No ${esc(BW.lc(reg.label))} yet`}</h3><p>${all.length ? 'Try a different search or filter.' : esc(reg.blurb || '')}</p>${all.length ? '<button class="btn" data-clear>Clear filters</button>' : `<button class="btn primary" data-new>${BW.icon('plus')} New ${esc(BW.lc(reg.singular))}</button>`}</div>`}`;

    const rerender = () => BW.registerView(el, col, opts);
    const q = el.querySelector(`#q_${col}`);
    q.addEventListener('input', () => { st.q = q.value; const pos = q.selectionStart; rerender(); const n = el.querySelector(`#q_${col}`); n.focus(); n.setSelectionRange(pos, pos); });
    el.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { st.f = b.dataset.f; rerender(); });
    el.querySelectorAll('[data-sort]').forEach(b => b.onclick = () => { if (st.sort === b.dataset.sort) st.dir *= -1; else { st.sort = b.dataset.sort; st.dir = 1; } rerender(); });
    el.querySelectorAll('[data-new]').forEach(b => b.onclick = () => BW.editRecord(col, null, { pid, defaults: opts.defaults }));
    const clr = el.querySelector('[data-clear]'); if (clr) clr.onclick = () => { st.q = ''; st.f = ''; rerender(); };
    el.querySelectorAll('tbody tr').forEach(tr => {
      const open = () => BW.editRecord(col, db.get(col, tr.dataset.id), { pid });
      tr.addEventListener('click', e => { if (e.target.closest('input,a,button')) return; open(); });
      tr.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
    });
    el.querySelectorAll('[data-tick]').forEach(cb => cb.onchange = () => {
      const r = db.get(col, cb.dataset.tick);
      const prev = r.status;
      r.status = cb.checked ? 'Done' : 'To do';
      db.put(col, r);
      BW.toast(cb.checked ? 'Marked done' : 'Reopened', () => { r.status = prev; db.put(col, r); BW.app.render(); });
      rerender();
    });
    const csv = el.querySelector('[data-csv]');
    if (csv) csv.onclick = () => {
      const fs = reg.fields.filter(f => f.t !== 'textarea' || ['question', 'answer', 'work', 'notes'].includes(f.k));
      const disp = (f, r) => f.t === 'contact' ? BW.cname(r[f.k]) : f.t === 'project' ? BW.pname(r[f.k]) : r[f.k];
      const hdr = (reg.scope !== 'company' ? ['Project'] : []).concat(fs.map(f => f.l));
      BW.downloadCSV(`${reg.label}${pid ? '-' + (BW.project(pid) || {}).number : ''}`, hdr, rows.map(r => (reg.scope !== 'company' ? [BW.pname(r.projectId)] : []).concat(fs.map(f => disp(f, r)))));
    };
  };
})(window.BW);
