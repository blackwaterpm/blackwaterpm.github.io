/* Blackwater PM — data store (shared database via sync.js, or localStorage), record schemas and roll-up calculations */
(function (BW) {
  const KEY = 'blackwater-pm-v1';
  const COLLECTIONS = ['projects', 'contacts', 'activities', 'budget', 'commitments', 'changeOrders', 'invoices', 'rfis', 'submittals', 'dailyLogs', 'punch', 'safety', 'meetings', 'documents', 'selections', 'warranty', 'timeEntries', 'todos', 'equipment', 'plans', 'subPayments', 'sov', 'payApps', 'expenses', 'payDocs'];

  const db = {
    d: null,
    _t: null,
    load() {
      try { this.d = JSON.parse(BW.lock ? BW.lock.readData() : localStorage.getItem(KEY)); } catch (e) { this.d = null; }
      if (!this.d || !this.d.projects) { this.fresh = !BW.seedReal; this.d = BW.seedReal ? BW.seedReal() : BW.blankData(); this.save(true); }
      for (const c of COLLECTIONS) this.d[c] = this.d[c] || [];
      this.d.costCodes = this.d.costCodes || BW.COST_CODES.slice();
      this.d.settings = this.d.settings || { company: 'Blackwater Construction Group' };
    },
    save(now) {
      if (BW.sync && BW.sync.shared) { if (BW.sync.ready) BW.sync.schedule(); return; }
      clearTimeout(this._t);
      const write = () => {
        try { if (BW.lock) BW.lock.writeData(JSON.stringify(this.d)); else localStorage.setItem(KEY, JSON.stringify(this.d)); }
        catch (e) { BW.toast('Could not save: browser storage is full or blocked. Export a backup in Settings.'); }
      };
      if (now) write(); else this._t = setTimeout(write, 120);
    },
    replace(data) {
      this.d = data;
      for (const c of COLLECTIONS) this.d[c] = this.d[c] || [];
      this.d.costCodes = this.d.costCodes || BW.COST_CODES.slice();
      this.d.settings = this.d.settings || { company: 'Blackwater Construction Group' };
      this.save(true);
    },
    reset(make = BW.seed) {
      make();
      this.save(true);
    },
    list(col, pid) { const a = this.d[col] || []; return pid ? a.filter(r => r.projectId === pid) : a; },
    get(col, id) { return (this.d[col] || []).find(r => r.id === id); },
    put(col, rec) {
      const a = this.d[col];
      rec.updated = new Date().toISOString();
      if (BW.sync && BW.sync.uid) rec.updatedBy = BW.sync.uid;
      if (!rec.id) { rec.id = BW.uid(); rec.created = rec.created || BW.today(); a.push(rec); }
      else { const i = a.findIndex(r => r.id === rec.id); if (i >= 0) a[i] = rec; else a.push(rec); }
      this.save();
      return rec;
    },
    del(col, id) {
      const a = this.d[col];
      const i = a.findIndex(r => r.id === id);
      if (i < 0) return () => {};
      const [rec] = a.splice(i, 1);
      this.save();
      return () => { const cur = this.d[col]; if (!cur.some(r => r.id === rec.id)) cur.splice(Math.min(i, cur.length), 0, rec); this.save(); BW.app && BW.app.render(); };
    },
  };
  BW.db = db;
  BW.COLLECTIONS = COLLECTIONS;

  /* ---------- lookups ---------- */
  BW.contact = id => db.get('contacts', id);
  BW.cname = id => { const c = BW.contact(id); return c ? c.name : ''; };
  BW.ccompany = id => { const c = BW.contact(id); return c ? (c.company || c.name) : ''; };
  BW.project = id => db.get('projects', id);
  BW.pname = id => { const p = BW.project(id); return p ? p.name : ''; };
  BW.codeName = code => { const c = db.d.costCodes.find(x => x.code === code); return c ? c.name : ''; };
  BW.codeLabel = code => code ? `${code} ${BW.codeName(code)}` : '';

  /* ---------- field schema helpers ---------- */
  const F = (k, l, t = 'text', o = {}) => Object.assign({ k, l, t }, o);
  BW.F = F;

  const PRIORITY = ['Low', 'Medium', 'High'];
  const CONTACT_TYPES = ['Employee', 'Subcontractor', 'Vendor', 'Client', 'Design team', 'Agency / inspector'];
  BW.PROJECT_STATUSES = ['Bid', 'Pre-construction', 'Active', 'On hold', 'Closeout', 'Complete'];
  BW.PROJECT_TYPES = ['Commercial', 'Residential', 'Industrial', 'Municipal', 'Education', 'Renovation'];

  const due = r => r.due;
  const isOpen = (reg, r) => !reg.statuses || !reg.closed || !reg.closed.includes(r[reg.statusKey || 'status']);
  BW.isOpen = isOpen;
  BW.isOverdue = (reg, r) => reg.due && r[reg.due] && r[reg.due] < BW.today() && isOpen(reg, r);

  /* ---------- registers: generic record types rendered by one list/form engine ---------- */
  const R = {};
  R.rfis = {
    label: 'RFIs', singular: 'RFI', icon: 'rfi', prefix: 'RFI-', due: 'due',
    blurb: 'Requests for information to the design team. Track who has the ball and what is late.',
    statuses: ['Draft', 'Open', 'Answered', 'Closed'], closed: ['Answered', 'Closed'],
    fields: [F('number', 'Number', 'text', { half: 1 }), F('status', 'Status', 'select', { half: 1, opts: 'statuses' }),
      F('subject', 'Subject', 'text', { req: 1 }), F('question', 'Question', 'textarea'),
      F('assignee', 'Ball in court', 'contact', { half: 1, types: ['Design team', 'Employee', 'Subcontractor', 'Client'] }), F('due', 'Response due', 'date', { half: 1 }),
      F('drawing', 'Drawing / spec reference', 'text', { half: 1 }), F('created', 'Date initiated', 'date', { half: 1 }),
      F('costImpact', 'Cost impact', 'select', { half: 1, opts: ['None', 'TBD', 'Yes'] }), F('schedImpact', 'Schedule impact', 'select', { half: 1, opts: ['None', 'TBD', 'Yes'] }),
      F('answer', 'Official response', 'textarea')],
    cols: [{ k: 'number', l: '#', w: 'n' }, { k: 'subject', l: 'Subject', main: 1 }, { k: 'assignee', l: 'Ball in court' }, { k: 'due', l: 'Due' }, { k: 'age', l: 'Days open', f: r => isOpen(R.rfis, r) && r.status !== 'Draft' ? BW.diffDays(r.created, BW.today()) : '—', s: r => isOpen(R.rfis, r) ? BW.diffDays(r.created, BW.today()) : -1, cls: 'num' }, { k: 'status', l: 'Status' }],
  };
  R.submittals = {
    label: 'Submittals', singular: 'Submittal', icon: 'submittal', prefix: 'SUB-', due: 'due',
    blurb: 'Shop drawings, product data and samples moving through review.',
    statuses: ['Pending', 'Submitted', 'Approved', 'Approved as noted', 'Revise & resubmit', 'Rejected'], closed: ['Approved', 'Approved as noted'],
    fields: [F('number', 'Number', 'text', { half: 1 }), F('rev', 'Revision', 'number', { half: 1 }),
      F('title', 'Title', 'text', { req: 1 }), F('spec', 'Spec section', 'text', { half: 1 }),
      F('type', 'Type', 'select', { half: 1, opts: ['Shop drawings', 'Product data', 'Samples', 'Mix design', 'O&M manual', 'Warranty'] }),
      F('sub', 'Responsible contractor', 'contact', { half: 1, types: ['Subcontractor', 'Vendor', 'Employee'] }), F('approver', 'Approver', 'contact', { half: 1, types: ['Design team', 'Client', 'Employee'] }),
      F('submitted', 'Submitted', 'date', { half: 1 }), F('due', 'Required on site by', 'date', { half: 1 }),
      F('status', 'Status', 'select', { half: 1, opts: 'statuses' }), F('leadTime', 'Lead time (weeks)', 'number', { half: 1 }),
      F('notes', 'Review comments', 'textarea')],
    cols: [{ k: 'number', l: '#', w: 'n' }, { k: 'spec', l: 'Spec' }, { k: 'title', l: 'Title', main: 1 }, { k: 'sub', l: 'Contractor', f: r => BW.esc(BW.ccompany(r.sub)) }, { k: 'due', l: 'Needed by' }, { k: 'status', l: 'Status' }],
  };
  R.changeOrders = {
    label: 'Change orders', singular: 'Change order', icon: 'swap', prefix: 'CO-', due: null,
    blurb: 'Owner change orders. Approved ones flow into the contract value and the cost budget.',
    statuses: ['Pending', 'Approved', 'Rejected', 'Void'], closed: ['Approved', 'Rejected', 'Void'],
    fields: [F('number', 'Number', 'text', { half: 1 }), F('status', 'Status', 'select', { half: 1, opts: 'statuses' }),
      F('title', 'Title', 'text', { req: 1 }), F('reason', 'Reason', 'select', { half: 1, opts: ['Owner request', 'Unforeseen condition', 'Design change', 'Allowance overage', 'Code requirement'] }),
      F('code', 'Cost code', 'code', { half: 1 }), F('amount', 'Price to owner', 'money', { half: 1 }), F('cost', 'Cost to budget', 'money', { half: 1 }),
      F('days', 'Schedule impact (workdays)', 'number', { half: 1 }), F('date', 'Date', 'date', { half: 1 }),
      F('description', 'Description', 'textarea')],
    cols: [{ k: 'number', l: '#', w: 'n' }, { k: 'title', l: 'Title', main: 1 }, { k: 'reason', l: 'Reason' }, { k: 'amount', l: 'Price', cls: 'num' }, { k: 'markup', l: 'Margin', cls: 'num', f: r => BW.money((+r.amount || 0) - (+r.cost || 0)), s: r => (+r.amount || 0) - (+r.cost || 0) }, { k: 'days', l: 'Days', cls: 'num' }, { k: 'status', l: 'Status' }],
    summary: rows => kpiStrip([['Approved', BW.money(BW.sum(rows.filter(r => r.status === 'Approved'), 'amount'))], ['Pending with owner', BW.money(BW.sum(rows.filter(r => r.status === 'Pending'), 'amount'))], ['Schedule days added', BW.sum(rows.filter(r => r.status === 'Approved'), 'days')]]),
  };
  R.commitments = {
    label: 'Subcontracts', singular: 'Subcontract', icon: 'contract', prefix: 'SC-', due: null,
    blurb: 'Subcontracts and purchase orders, with every payment, retainage and lien waiver. Feeds the budget.',
    statuses: ['Draft', 'Out for signature', 'Executed', 'Complete', 'Void'], closed: ['Complete', 'Void'],
    fields: [F('number', 'Number', 'text', { half: 1 }), F('type', 'Type', 'select', { half: 1, opts: ['Subcontract', 'Purchase order'] }),
      F('vendor', 'Company', 'contact', { types: ['Subcontractor', 'Vendor'] }), F('title', 'Scope', 'text', { req: 1 }),
      F('code', 'Cost code', 'code', { half: 1 }), F('status', 'Status', 'select', { half: 1, opts: 'statuses' }),
      F('amount', 'Original contract amount', 'money', { half: 1 }), F('coAmount', 'Approved change orders', 'money', { half: 1 }),
      F('retainage', 'Retainage %', 'number', { half: 1 }), F('date', 'Executed', 'date', { half: 1 }), F('notes', 'Notes', 'textarea')],
    cols: [{ k: 'number', l: '#', w: 'n' }, { k: 'vendor', l: 'Company', f: r => BW.esc(BW.ccompany(r.vendor)) }, { k: 'title', l: 'Scope', main: 1 }, { k: 'code', l: 'Code', f: r => BW.esc(r.code) },
      { k: 'rev', l: 'Contract', cls: 'num', f: r => BW.money(BW.subStats(r).revised), s: r => BW.subStats(r).revised }, { k: 'paid', l: 'Paid', cls: 'num', f: r => BW.money(BW.subStats(r).paid), s: r => BW.subStats(r).paid }, { k: 'status', l: 'Status' }],
    summary: rows => { const s = BW.subTotals(rows); return kpiStrip([['Committed', BW.money(s.revised)], ['Billed to date', BW.money(s.billed)], ['Paid to date', BW.money(s.paid)], ['Retainage held', BW.money(s.retainage)], ['Left to pay', BW.money(s.revised - s.paid)]]); },
  };
  R.subPayments = {
    label: 'Subcontract payments', singular: 'Payment', icon: 'pay', due: null,
    statuses: ['Progress payment', 'Retainage release', 'Final payment'], statusKey: 'kind',
    fields: [F('kind', 'Payment type', 'select', { half: 1, opts: 'statuses' }), F('date', 'Date paid', 'date', { half: 1 }),
      F('payApp', "Sub's pay app #", 'text', { half: 1 }), F('period', 'Billing period ending', 'date', { half: 1 }),
      F('gross', 'Work billed this period', 'money', { half: 1 }), F('retainage', 'Retainage held (release as negative)', 'money', { half: 1 }),
      F('paid', 'Amount paid', 'money', { half: 1, req: 1 }), F('method', 'Paid by', 'select', { half: 1, opts: ['Check', 'ACH', 'Wire', 'Card', 'Joint check'] }),
      F('checkNo', 'Check or reference #', 'text', { half: 1 }), F('waiver', 'Lien waiver', 'select', { half: 1, opts: ['Not received', 'Conditional received', 'Unconditional received'] }),
      F('notes', 'Notes', 'textarea')],
    cols: [],
  };
  R.invoices = {
    label: 'Owner billing', singular: 'Pay application', icon: 'receipt', prefix: 'PA-', due: 'due',
    blurb: 'Pay applications to the owner. Track what has been billed and paid.',
    statuses: ['Draft', 'Submitted', 'In review', 'Approved', 'Paid'], closed: ['Paid', 'Draft'],
    fields: [F('number', 'Number', 'text', { half: 1 }), F('status', 'Status', 'select', { half: 1, opts: 'statuses' }),
      F('period', 'Period ending', 'date', { half: 1 }), F('due', 'Payment due', 'date', { half: 1 }),
      F('amount', 'Amount requested', 'money', { half: 1 }), F('lender', 'Bank or lender', 'text', { half: 1 }), F('submittedOn', 'Submitted on', 'date', { half: 1 }), F('paidAmount', 'Amount paid', 'money', { half: 1 }), F('paidOn', 'Paid on', 'date', { half: 1 }), F('notes', 'Notes', 'textarea')],
    cols: [{ k: 'number', l: '#', w: 'n' }, { k: 'period', l: 'Period ending' }, { k: 'amount', l: 'Amount', cls: 'num' }, { k: 'due', l: 'Due' }, { k: 'paidOn', l: 'Paid' }, { k: 'status', l: 'Status' }],
    summary: rows => kpiStrip([['Billed to date', BW.money(BW.sum(rows.filter(r => r.status !== 'Draft'), 'amount'))], ['Paid', BW.money(BW.sum(rows.filter(r => r.status === 'Paid'), r => BW.invPaid(r)))], ['Waiting on payment', BW.money(BW.sum(rows.filter(r => BW.PAY_WAITING.includes(BW.normPay(r.status))), 'amount'))]]),
  };
  R.dailyLogs = {
    label: 'Daily logs', singular: 'Daily log', icon: 'book', due: null, sortKey: 'date', sortDir: -1,
    blurb: 'What happened on site each day: weather, manpower, work, delays and visitors. New logs copy the crew from the last one.',
    fields: [F('date', 'Date', 'date', { half: 1, req: 1 }), F('author', 'Logged by', 'contact', { half: 1, types: ['Employee'] }),
      F('weather', 'Weather', 'select', { half: 1, opts: ['Clear', 'Partly cloudy', 'Overcast', 'Rain', 'Storms', 'Fog', 'Windy'] }), F('high', 'High °F', 'number', { q: 1 }), F('low', 'Low °F', 'number', { q: 1 }),
      F('crew', 'Workers on site', 'number', { half: 1 }), F('delay', 'Weather or delay day', 'check', { half: 1 }),
      F('manpower', 'Manpower by company', 'textarea', { rows: 3 }), F('work', 'Work performed', 'textarea', { req: 1 }),
      F('delays', 'Delays and issues', 'textarea', { rows: 2 }), F('deliveries', 'Deliveries', 'textarea', { rows: 2 }),
      F('visitors', 'Visitors and inspections', 'textarea', { rows: 2 }), F('safetyNotes', 'Safety notes', 'textarea', { rows: 2 })],
    cols: [{ k: 'date', l: 'Date', f: r => BW.esc(BW.fmtDay(r.date)) }, { k: 'weather', l: 'Weather', f: r => `${BW.esc(r.weather)} ${r.high ? `<span class="mute">${BW.esc(r.high)}°/${BW.esc(r.low)}°</span>` : ''}` }, { k: 'crew', l: 'Crew', cls: 'num' }, { k: 'work', l: 'Work performed', main: 1, f: r => `<span class="clip">${BW.esc(r.work)}</span>` }, { k: 'delay', l: 'Delay', f: r => r.delay ? BW.pill('Delay', 'bad') : '' }],
    defaults: pid => {
      const last = db.list('dailyLogs', pid).sort((a, b) => b.date.localeCompare(a.date))[0];
      return Object.assign({ date: BW.today(), weather: 'Clear' }, last ? { crew: last.crew, manpower: last.manpower, author: last.author } : {});
    },
  };
  R.punch = {
    label: 'Punch list', singular: 'Punch item', icon: 'punch', prefix: 'P-', due: 'due',
    blurb: 'Deficiencies to close before turnover, assigned to the trade that owns them.',
    statuses: ['Open', 'Ready for review', 'Closed'], closed: ['Closed'],
    fields: [F('number', 'Number', 'text', { half: 1 }), F('status', 'Status', 'select', { half: 1, opts: 'statuses' }),
      F('title', 'Item', 'text', { req: 1 }), F('location', 'Location', 'text', { half: 1 }), F('priority', 'Priority', 'select', { half: 1, opts: PRIORITY }),
      F('assignee', 'Assigned to', 'contact', { half: 1, types: ['Subcontractor', 'Employee', 'Vendor'] }), F('due', 'Due', 'date', { half: 1 }), F('notes', 'Notes', 'textarea')],
    cols: [{ k: 'number', l: '#', w: 'n' }, { k: 'title', l: 'Item', main: 1 }, { k: 'location', l: 'Location' }, { k: 'assignee', l: 'Assigned to', f: r => BW.esc(BW.ccompany(r.assignee)) }, { k: 'priority', l: 'Priority' }, { k: 'due', l: 'Due' }, { k: 'status', l: 'Status' }],
  };
  R.safety = {
    label: 'Safety & inspections', singular: 'Safety record', icon: 'shield', due: null, sortKey: 'date', sortDir: -1,
    blurb: 'Toolbox talks, inspections, observations and incidents.',
    statuses: ['Pass', 'Fail', 'Corrective action', 'N/A'], statusKey: 'result', closed: ['Pass', 'N/A'],
    fields: [F('date', 'Date', 'date', { half: 1, req: 1 }), F('kind', 'Type', 'select', { half: 1, opts: ['Toolbox talk', 'Inspection', 'Observation', 'Incident'] }),
      F('title', 'Title', 'text', { req: 1 }), F('result', 'Result', 'select', { half: 1, opts: 'statuses' }), F('by', 'Conducted by', 'contact', { half: 1, types: ['Employee', 'Design team', 'Client'] }),
      F('attendees', 'Attendees', 'number', { half: 1 }), F('notes', 'Notes', 'textarea')],
    cols: [{ k: 'date', l: 'Date' }, { k: 'kind', l: 'Type', f: r => BW.pill(r.kind) }, { k: 'title', l: 'Title', main: 1 }, { k: 'by', l: 'By' }, { k: 'attendees', l: 'People', cls: 'num' }, { k: 'result', l: 'Result' }],
  };
  R.meetings = {
    label: 'Meetings', singular: 'Meeting', icon: 'meeting', due: null, sortKey: 'date', sortDir: -1,
    blurb: 'Meeting minutes and action items.',
    fields: [F('date', 'Date', 'date', { half: 1, req: 1 }), F('type', 'Type', 'select', { half: 1, opts: ['OAC', 'Subcontractor coordination', 'Preconstruction', 'Safety', 'Internal'] }),
      F('title', 'Title', 'text', { req: 1 }), F('attendees', 'Attendees', 'text'), F('notes', 'Minutes', 'textarea', { rows: 6 }), F('actions', 'Action items', 'textarea', { rows: 4 })],
    cols: [{ k: 'date', l: 'Date' }, { k: 'type', l: 'Type' }, { k: 'title', l: 'Title', main: 1 }, { k: 'actions', l: 'Action items', f: r => `<span class="clip">${BW.esc(r.actions)}</span>` }],
  };
  R.documents = {
    label: 'Documents', singular: 'Document', icon: 'doc', due: null,
    blurb: 'Drawings, specs, contracts and permits with their current revision. Link each to where the file lives (SharePoint, Drive, server).',
    fields: [F('name', 'Name', 'text', { req: 1 }), F('category', 'Category', 'select', { half: 1, opts: ['Drawings', 'Specifications', 'Contracts', 'Permits', 'Reports', 'Photos', 'Closeout', 'Other'] }),
      F('rev', 'Revision', 'text', { half: 1 }), F('date', 'Revision date', 'date', { half: 1 }), F('link', 'Link to file', 'url', { half: 1 }), F('notes', 'Notes', 'textarea')],
    cols: [{ k: 'name', l: 'Name', main: 1 }, { k: 'category', l: 'Category' }, { k: 'rev', l: 'Rev' }, { k: 'date', l: 'Date' }, { k: 'link', l: 'File', f: r => r.link ? `<a href="${BW.esc(r.link)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Open</a>` : '<span class="mute">No link</span>' }],
  };
  R.selections = {
    label: 'Selections', singular: 'Selection', icon: 'swatch', due: 'due',
    blurb: 'Client finish selections against their allowances. Overages become change orders.',
    statuses: ['Awaiting client', 'Selected', 'Ordered', 'Installed'], closed: ['Selected', 'Ordered', 'Installed'],
    fields: [F('item', 'Item', 'text', { req: 1 }), F('location', 'Location', 'text', { half: 1 }), F('status', 'Status', 'select', { half: 1, opts: 'statuses' }),
      F('allowance', 'Allowance', 'money', { half: 1 }), F('cost', 'Selected cost', 'money', { half: 1 }),
      F('choice', 'Selected option', 'text'), F('due', 'Decision due', 'date', { half: 1 }), F('notes', 'Notes', 'textarea')],
    cols: [{ k: 'item', l: 'Item', main: 1 }, { k: 'choice', l: 'Selection', f: r => r.choice ? BW.esc(r.choice) : '<span class="mute">Not chosen</span>' }, { k: 'allowance', l: 'Allowance', cls: 'num' }, { k: 'cost', l: 'Selected', cls: 'num' }, { k: 'over', l: 'Over / under', cls: 'num', f: r => r.cost ? varCell((r.allowance || 0) - (r.cost || 0)) : '', s: r => (r.allowance || 0) - (r.cost || 0) }, { k: 'due', l: 'Due' }, { k: 'status', l: 'Status' }],
    summary: rows => { const a = BW.sum(rows, 'allowance'), c = BW.sum(rows.filter(r => r.cost), 'cost'), ac = BW.sum(rows.filter(r => r.cost), 'allowance'); return kpiStrip([['Allowances', BW.money(a)], ['Selected so far', BW.money(c)], ['Net vs allowance', varCell(ac - c)]]); },
  };
  R.warranty = {
    label: 'Warranty', singular: 'Warranty claim', icon: 'wrench', due: 'due',
    blurb: 'Post-turnover warranty claims and who is fixing them.',
    statuses: ['Open', 'Scheduled', 'Resolved'], closed: ['Resolved'],
    fields: [F('title', 'Issue', 'text', { req: 1 }), F('reported', 'Reported', 'date', { half: 1 }), F('status', 'Status', 'select', { half: 1, opts: 'statuses' }),
      F('assignee', 'Assigned to', 'contact', { half: 1, types: ['Subcontractor', 'Employee', 'Vendor'] }), F('due', 'Fix by', 'date', { half: 1 }), F('notes', 'Description', 'textarea')],
    cols: [{ k: 'title', l: 'Issue', main: 1 }, { k: 'reported', l: 'Reported' }, { k: 'assignee', l: 'Assigned to', f: r => BW.esc(BW.ccompany(r.assignee)) }, { k: 'due', l: 'Fix by' }, { k: 'status', l: 'Status' }],
  };
  R.todos = {
    label: 'To-dos', singular: 'To-do', icon: 'check', due: 'due', scope: 'company',
    blurb: 'Action items across every job, assigned to people on the team.',
    statuses: ['To do', 'In progress', 'Done'], closed: ['Done'],
    fields: [F('title', 'To-do', 'text', { req: 1 }), F('projectId', 'Project', 'project', { half: 1 }), F('assignee', 'Assigned to', 'contact', { half: 1, types: ['Employee'] }),
      F('due', 'Due', 'date', { half: 1 }), F('priority', 'Priority', 'select', { half: 1, opts: PRIORITY }), F('status', 'Status', 'select', { half: 1, opts: 'statuses' }), F('notes', 'Notes', 'textarea')],
    cols: [{ k: 'done', l: '', w: 'n', f: r => `<input type="checkbox" class="tick" data-tick="${BW.esc(r.id)}" ${r.status === 'Done' ? 'checked' : ''} aria-label="Mark done">`, s: r => r.status === 'Done' ? 1 : 0 }, { k: 'title', l: 'To-do', main: 1 }, { k: 'projectId', l: 'Project' }, { k: 'assignee', l: 'Assigned to' }, { k: 'priority', l: 'Priority' }, { k: 'due', l: 'Due' }, { k: 'status', l: 'Status' }],
  };
  R.contacts = {
    label: 'Directory', singular: 'Contact', icon: 'users', due: null, scope: 'company', statusKey: 'type', statuses: CONTACT_TYPES, sortKey: 'name',
    blurb: 'Everyone you work with: staff, trade partners, vendors, clients and designers.',
    fields: [F('name', 'Name', 'text', { req: 1 }), F('company', 'Company', 'text', { half: 1 }), F('type', 'Type', 'select', { half: 1, opts: CONTACT_TYPES }),
      F('role', 'Role or trade', 'text', { half: 1 }), F('rate', 'Labor cost per hour (staff)', 'money', { half: 1 }),
      F('phone', 'Phone', 'tel', { half: 1 }), F('email', 'Email', 'email', { half: 1 }), F('notes', 'Notes', 'textarea')],
    cols: [{ k: 'name', l: 'Name', main: 1 }, { k: 'company', l: 'Company' }, { k: 'role', l: 'Role or trade' }, { k: 'phone', l: 'Phone', f: r => r.phone ? `<a href="tel:${BW.esc(r.phone)}" onclick="event.stopPropagation()">${BW.esc(r.phone)}</a>` : '' }, { k: 'email', l: 'Email', f: r => r.email ? `<a href="mailto:${BW.esc(r.email)}" onclick="event.stopPropagation()">${BW.esc(r.email)}</a>` : '' }, { k: 'type', l: 'Type' }],
  };
  R.equipment = {
    label: 'Equipment', singular: 'Equipment', icon: 'truck', due: 'nextService', scope: 'company', sortKey: 'name',
    blurb: 'Owned and rented equipment: where it is, who has it and when it is due for service.',
    statuses: ['Available', 'In use', 'Maintenance'], closed: [],
    fields: [F('name', 'Name', 'text', { req: 1 }), F('tag', 'Asset tag', 'text', { half: 1 }), F('kind', 'Type', 'select', { half: 1, opts: ['Heavy equipment', 'Aerial lift', 'Vehicle', 'Tools', 'Site facility'] }),
      F('status', 'Status', 'select', { half: 1, opts: 'statuses' }), F('projectId', 'Assigned project', 'project', { half: 1 }),
      F('operator', 'Assigned to', 'contact', { half: 1, types: ['Employee'] }), F('nextService', 'Next service', 'date', { half: 1 }),
      F('rate', 'Daily job cost rate', 'money', { half: 1 }), F('notes', 'Notes', 'textarea')],
    cols: [{ k: 'tag', l: 'Tag', w: 'n' }, { k: 'name', l: 'Equipment', main: 1 }, { k: 'kind', l: 'Type' }, { k: 'projectId', l: 'Project' }, { k: 'operator', l: 'Assigned to' }, { k: 'nextService', l: 'Next service' }, { k: 'status', l: 'Status' }],
  };
  R.timeEntries = {
    label: 'Time entries', singular: 'Time entry', icon: 'clock', due: null, scope: 'company', sortKey: 'date', sortDir: -1,
    fields: [F('date', 'Date', 'date', { half: 1, req: 1 }), F('contactId', 'Employee', 'contact', { half: 1, types: ['Employee'], req: 1 }),
      F('projectId', 'Project', 'project', { half: 1, req: 1 }), F('code', 'Cost code', 'code', { half: 1 }),
      F('hours', 'Hours', 'number', { half: 1, req: 1, step: 0.25 }), F('notes', 'Notes', 'text', { half: 1 })],
    cols: [{ k: 'date', l: 'Date' }, { k: 'contactId', l: 'Employee' }, { k: 'projectId', l: 'Project' }, { k: 'code', l: 'Cost code', f: r => BW.esc(BW.codeLabel(r.code)) }, { k: 'hours', l: 'Hours', cls: 'num' }],
  };
  R.projects = {
    label: 'Projects', singular: 'Project', icon: 'folder', scope: 'company',
    statuses: BW.PROJECT_STATUSES,
    fields: [F('number', 'Job number', 'text', { half: 1, req: 1 }), F('status', 'Status', 'select', { half: 1, opts: BW.PROJECT_STATUSES }),
      F('name', 'Project name', 'text', { req: 1 }), F('client', 'Client', 'contact', { half: 1, types: ['Client'] }), F('type', 'Type', 'select', { half: 1, opts: BW.PROJECT_TYPES }),
      F('address', 'Street address', 'text', { half: 1 }), F('city', 'City, state', 'text', { half: 1 }),
      F('contract', 'Contract value', 'money', { half: 1 }), F('start', 'Start date', 'date', { half: 1 }),
      F('pm', 'Project manager', 'contact', { half: 1, types: ['Employee'] }), F('super', 'Superintendent', 'contact', { half: 1, types: ['Employee'] }),
      F('architect', 'Architect / engineer', 'contact', { half: 1, types: ['Design team'] }), F('color', 'Color', 'color', { half: 1 }),
      F('description', 'Scope summary', 'textarea')],
  };
  BW.REG = R;

  /* register display helpers */
  function kpiStrip(items) { return `<div class="strip">${items.map(([l, v]) => `<div><span>${BW.esc(l)}</span><b>${v}</b></div>`).join('')}</div>`; }
  function varCell(v) { return `<span class="${v < 0 ? 'neg' : 'pos'}">${v < 0 ? '' : '+'}${BW.money(v)}</span>`; }
  BW.kpiStrip = kpiStrip;
  BW.varCell = varCell;

  /* next sequential number for a register in a project */
  BW.nextNumber = (col, pid) => {
    const reg = R[col];
    const n = Math.max(0, ...db.list(col, pid).map(r => parseInt(String(r.number || '').replace(/\D+/g, ''), 10) || 0)) + 1;
    return (reg.prefix || '') + String(n).padStart(3, '0');
  };

  /* ---------- financial roll-up for a project ---------- */
  /* ---------- subcontract ledger ---------- */
  // Payments drive billed / retainage / paid. A subcontract with no payment rows falls back to its old "billed" figure.
  BW.blankData = () => { const d = { settings: { company: 'Blackwater Construction Group', sample: false }, costCodes: BW.COST_CODES.slice() }; for (const c of COLLECTIONS) d[c] = []; return d; };

  BW.subStats = c => {
    const pays = (db.d.subPayments || []).filter(p => p.commitmentId === c.id).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    const original = +c.amount || 0, co = +c.coAmount || 0, revised = original + co;
    const has = pays.length > 0;
    const billed = has ? BW.sum(pays, 'gross') : (+c.billed || 0);
    const retainage = has ? BW.sum(pays, 'retainage') : billed * (+c.retainage || 0) / 100;
    const paid = has ? BW.sum(pays, 'paid') : 0;
    const last = pays[pays.length - 1];
    const waiversOut = pays.filter(p => (+p.paid || 0) > 0 && p.waiver !== 'Unconditional received').length;
    return { pays, original, co, revised, billed, retainage, paid, balance: revised - billed, left: revised - paid, pctPaid: revised ? paid / revised * 100 : 0, pctBilled: revised ? billed / revised * 100 : 0, last, waiversOut };
  };
  BW.subTotals = rows => {
    const s = rows.filter(r => r.status !== 'Void').map(BW.subStats);
    return { revised: BW.sum(s, 'revised'), billed: BW.sum(s, 'billed'), paid: BW.sum(s, 'paid'), retainage: BW.sum(s, 'retainage'), waiversOut: BW.sum(s, 'waiversOut') };
  };

  /* ---------- AIA G702 / G703 schedule of values ---------- */
  // Columns follow the G703 (1992): C scheduled value, D from previous applications, E this period,
  // F materials presently stored, G completed and stored to date (D+E+F), H balance to finish (C-G), I retainage.
  // "Paid" spreads each paid certificate back over the lines it covered, pro rata if the owner short-paid.
  BW.sovLines = pid => db.list('sov', pid).slice().sort((a, b) => (+a.order || 0) - (+b.order || 0) || String(a.item).localeCompare(String(b.item), undefined, { numeric: true }));
  BW.sovCalc = (pid, sel) => {
    const lines = BW.sovLines(pid);
    const apps = db.list('payApps', pid).slice().sort((a, b) => (+a.number || 0) - (+b.number || 0));
    const cum = {};
    lines.forEach(l => { cum[l.id] = { done: 0, earnedPrev: 0, paid: 0 }; });
    const tot = rows => ({ C: BW.sum(rows, 'C'), D: BW.sum(rows, 'D'), E: BW.sum(rows, 'E'), F: BW.sum(rows, 'F'), G: BW.sum(rows, 'G'), H: BW.sum(rows, 'H'), I: BW.sum(rows, 'I'), earned: BW.sum(rows, 'earned'), paid: BW.sum(rows, 'paid') });
    let prevCert = 0;
    const perApp = apps.map(a => {
      const rw = (a.retWork === '' || a.retWork == null ? 10 : +a.retWork) / 100;
      const rs = (a.retStored === '' || a.retStored == null ? rw * 100 : +a.retStored) / 100;
      const rows = lines.map(l => {
        const v = (a.lines || {})[l.id] || {};
        const C = +l.scheduled || 0, D = cum[l.id].done, E = +v.e || 0, F = +v.f || 0, G = D + E + F, I = (D + E) * rw + F * rs;
        return { l, C, D, E, F, G, pct: C ? G / C * 100 : 0, H: C - G, I, earned: G - I };
      });
      const T0 = tot(rows);
      const due = T0.earned - prevCert;
      const factor = a.status === 'Paid' ? (due > 0.005 ? (+a.paidAmount || 0) / due : 1) : 0;
      rows.forEach(r => {
        const c = cum[r.l.id];
        if (a.status === 'Paid') c.paid += (r.earned - c.earnedPrev) * factor;
        r.paid = c.paid; r.left = r.C - r.paid;
        c.earnedPrev = r.earned; c.done = r.D + r.E;
      });
      const out = { a, rows, T: tot(rows), line7: prevCert, due, rw, rs };
      prevCert = T0.earned;
      return out;
    });
    const k = sel == null || sel < 0 || sel >= perApp.length ? perApp.length - 1 : sel;
    const blank = lines.map(l => { const C = +l.scheduled || 0; return { l, C, D: 0, E: 0, F: 0, G: 0, pct: 0, H: C, I: 0, earned: 0, paid: 0, left: C }; });
    const cur = perApp[k] || { a: null, rows: blank, T: tot(blank), line7: 0, due: 0, rw: .1, rs: .1 };
    const issued = perApp.filter(x => x.a.status !== 'Draft');
    const original = BW.sum(lines.filter(l => !l.coId), l => +l.scheduled || 0), coSum = BW.sum(lines.filter(l => l.coId), l => +l.scheduled || 0);
    return { lines, apps, perApp, cur, k, original, coSum, contractToDate: original + coSum,
      certified: issued.length ? issued[issued.length - 1].T.earned : 0,
      ownerPaid: BW.sum(apps.filter(a => a.status === 'Paid'), a => +a.paidAmount || 0) };
  };

  /* ---------- pay applications to the owner or bank, in one list ---------- */
  // A job that bills from the schedule of values uses `payApps` (amount = G702 line 8). A job that bills from its own
  // G703 (made in Excel) uses `invoices` with the amount typed in. Both share these statuses, and the packet page
  // (payapps.js) attaches documents (`payDocs`) and expenses (`expenses`) to either one by its id.
  BW.PAY_STATUSES = ['Draft', 'Submitted', 'In review', 'Approved', 'Paid'];
  BW.PAY_WAITING = ['Submitted', 'In review', 'Approved'];
  BW.PAY_TONE = { Draft: 'mute', Submitted: 'info', 'In review': 'warn', Approved: 'warn', Paid: 'ok', 'Not billed': 'mute' };
  BW.normPay = s => s === 'Sent' ? 'Submitted' : (s || 'Draft');
  BW.invPaid = r => BW.normPay(r.status) === 'Paid' ? (r.paidAmount === '' || r.paidAmount == null ? +r.amount || 0 : +r.paidAmount || 0) : 0;
  BW.payList = (pid, sv) => {
    sv = sv || BW.sovCalc(pid);
    const out = sv.perApp.map(x => ({ col: 'payApps', id: x.a.id, rec: x.a, pid, sov: true, label: `App ${x.a.number}`, num: +x.a.number || 0, period: x.a.periodTo || '',
      requested: x.due, status: BW.normPay(x.a.status), paid: x.a.status === 'Paid' ? +x.a.paidAmount || 0 : 0, paidOn: x.a.paidDate || '', submittedOn: x.a.submittedOn || '', lender: x.a.lender || '', due: '' }));
    db.list('invoices', pid).forEach(r => out.push({ col: 'invoices', id: r.id, rec: r, pid, sov: false, label: r.number || 'Pay app', num: parseInt(String(r.number || '').replace(/\D+/g, ''), 10) || 0, period: r.period || '',
      requested: +r.amount || 0, status: BW.normPay(r.status), paid: BW.invPaid(r), paidOn: r.paidOn || '', submittedOn: r.submittedOn || '', lender: r.lender || '', due: r.due || '' }));
    return out.sort((a, b) => String(a.period).localeCompare(String(b.period)) || a.num - b.num);
  };
  BW.payApp = id => { for (const col of ['payApps', 'invoices']) { const r = db.get(col, id); if (r) return BW.payList(r.projectId).find(x => x.id === id); } return null; };
  /** Change a pay application's status and stamp the date it happened. */
  BW.setPayStatus = (app, st) => {
    const r = JSON.parse(JSON.stringify(db.get(app.col, app.id)));
    const T = BW.today();
    r.status = st;
    if (st !== 'Draft' && !r.submittedOn) r.submittedOn = T;
    if (st === 'In review' && !r.reviewOn) r.reviewOn = T;
    if (st === 'Approved' && !r.approvedOn) r.approvedOn = T;
    if (st === 'Paid') {
      if (r.paidAmount === '' || r.paidAmount == null) r.paidAmount = Math.round(app.requested * 100) / 100;
      if (app.col === 'payApps') { if (!r.paidDate) r.paidDate = T; } else if (!r.paidOn) r.paidOn = T;
    }
    db.put(app.col, r);
    return r;
  };
  /** An expense's billing status is the status of the pay application it is in. */
  BW.expStatus = e => { const a = e.appId && (db.get('payApps', e.appId) || db.get('invoices', e.appId)); return a ? BW.normPay(a.status) : 'Not billed'; };
  BW.expCode = e => e.code || '01-000';

  BW.fin = pid => {
    const p = BW.project(pid) || {};
    const lines = db.list('budget', pid), cos = db.list('changeOrders', pid), cms = db.list('commitments', pid).filter(c => c.status !== 'Void');
    const times = db.d.timeEntries.filter(t => t.projectId === pid);
    // Expenses tied to a subcontract already count through its payments; the rest are direct costs.
    const exps = db.list('expenses', pid).filter(e => !e.commitmentId);
    const codes = [...new Set([...lines.map(l => l.code), ...cos.map(c => c.code), ...cms.map(c => c.code), ...times.map(t => t.code), ...exps.map(BW.expCode)].filter(Boolean))].sort();
    const rows = codes.map(code => {
      const original = BW.sum(lines.filter(l => l.code === code), 'original');
      const coApproved = BW.sum(cos.filter(c => c.code === code && c.status === 'Approved'), 'cost');
      const coPending = BW.sum(cos.filter(c => c.code === code && c.status === 'Pending'), 'cost');
      const revised = original + coApproved;
      const ccm = cms.filter(c => c.code === code);
      const committed = BW.sum(ccm, c => BW.subStats(c).revised);
      const labor = BW.sum(times.filter(t => t.code === code), t => (t.hours || 0) * ((BW.contact(t.contactId) || {}).rate || 0));
      const direct = BW.sum(exps.filter(e => BW.expCode(e) === code), e => +e.amount || 0);
      const actual = BW.sum(ccm, c => BW.subStats(c).billed) + labor + direct;
      const line = lines.find(l => l.code === code);
      // Fully subcontracted codes forecast from commitments; self-performed or uncommitted codes never forecast below budget.
      const projected = ccm.length && !(line && line.selfPerform) ? Math.max(committed + labor, actual) : Math.max(revised, committed + labor, actual);
      return { code, id: line && line.id, name: BW.codeName(code), original, coApproved, coPending, revised, committed, labor, direct, actual, projected, variance: revised - projected };
    });
    const t = k => BW.sum(rows, k);
    const tot = { original: t('original'), coApproved: t('coApproved'), coPending: t('coPending'), revised: t('revised'), committed: t('committed'), labor: t('labor'), direct: t('direct'), actual: t('actual'), projected: t('projected'), variance: t('variance') };
    const coRevenue = BW.sum(cos.filter(c => c.status === 'Approved'), 'amount');
    const pendingRevenue = BW.sum(cos.filter(c => c.status === 'Pending'), 'amount');
    const contract = +p.contract || 0;
    const revisedContract = contract + coRevenue;
    // Owner billing: pay applications from the schedule of values plus any typed-in ones (a job's own G703).
    // Billed counts everything past Draft; paid counts Paid; "waiting" is submitted, in review or approved but not paid.
    const sv = BW.sovCalc(pid);
    const apps = BW.payList(pid, sv);
    const inv = apps.filter(a => !a.sov);
    const billed = sv.certified + BW.sum(inv.filter(a => a.status !== 'Draft'), 'requested');
    const paid = sv.ownerPaid + BW.sum(inv, 'paid');
    const waitingApps = apps.filter(a => BW.PAY_WAITING.includes(a.status));
    const waiting = BW.sum(waitingApps, 'requested');
    const draft = BW.sum(apps.filter(a => a.status === 'Draft'), 'requested');
    const allExp = db.list('expenses', pid);
    const expBy = st => BW.sum(allExp.filter(e => (BW.PAY_WAITING.includes(st) ? BW.PAY_WAITING.includes(BW.expStatus(e)) : BW.expStatus(e) === st)), e => +e.amount || 0);
    const expenses = { total: BW.sum(allExp, e => +e.amount || 0), unbilled: expBy('Not billed'), draft: expBy('Draft'), waiting: expBy('Submitted'), paid: expBy('Paid') };
    const margin = revisedContract - tot.projected;
    return { rows, tot, contract, coRevenue, pendingRevenue, revisedContract, billed, paid, waiting, waitingApps, draft, apps, expenses, margin, marginPct: revisedContract ? margin / revisedContract * 100 : 0, overLines: rows.filter(r => r.variance < 0) };
  };

  /* open / overdue counts for a register within a project (or all) */
  BW.openItems = (col, pid) => db.list(col, pid).filter(r => BW.isOpen(R[col], r) && r[R[col].statusKey || 'status'] !== 'Draft');
  BW.overdueItems = (col, pid) => db.list(col, pid).filter(r => BW.isOverdue(R[col], r));
})(window.BW);
