/* Blackwater PM — cost codes, templates, and the sample data set (all names and figures are fictional samples) */
(function (BW) {
  BW.COST_CODES = [
    ['01-000', 'General conditions'], ['02-000', 'Demolition & existing conditions'], ['03-000', 'Concrete'], ['04-000', 'Masonry'],
    ['05-000', 'Metals & structural steel'], ['06-000', 'Carpentry & framing'], ['07-000', 'Roofing & waterproofing'], ['08-000', 'Doors, windows & glazing'],
    ['09-000', 'Finishes'], ['10-000', 'Specialties'], ['12-000', 'Cabinets & casework'], ['21-000', 'Fire protection'],
    ['22-000', 'Plumbing'], ['23-000', 'HVAC'], ['26-000', 'Electrical'], ['31-000', 'Earthwork & sitework'], ['32-000', 'Paving & landscape'],
  ].map(([code, name]) => ({ code, name }));

  // [phase, name, duration, predecessors (template row numbers), trade, milestone]
  BW.SCHEDULE_TEMPLATES = {
    Commercial: [
      ['Preconstruction', 'Notice to proceed', 0, '', '', 1],
      ['Preconstruction', 'Permits & early submittals', 15, '1', ''],
      ['Preconstruction', 'Mobilization & site setup', 5, '2', ''],
      ['Sitework', 'Clearing & erosion control', 8, '3', 'Sitework'],
      ['Sitework', 'Mass grading & building pad', 15, '4', 'Sitework'],
      ['Sitework', 'Underground utilities', 18, '5SS+5', 'Sitework'],
      ['Foundations', 'Footings & foundations', 15, '5', 'Concrete'],
      ['Foundations', 'Underslab plumbing & electrical', 8, '7SS+5', 'Plumbing'],
      ['Foundations', 'Slab on grade', 10, '7, 8, 6', 'Concrete'],
      ['Structure', 'Structural steel erection', 25, '9', 'Steel'],
      ['Structure', 'Metal deck & roof framing', 12, '10SS+15', 'Steel'],
      ['Envelope', 'Roofing', 15, '11', 'Roofing'],
      ['Envelope', 'Exterior framing & sheathing', 20, '10SS+10', 'Carpentry'],
      ['Envelope', 'Windows & storefront', 15, '13SS+8', 'Glazing'],
      ['Envelope', 'Masonry veneer & exterior finishes', 25, '13SS+10', 'Masonry'],
      ['Envelope', 'Building dried in', 0, '12, 14', '', 1],
      ['Interiors', 'MEP rough-in', 30, '16', 'Mechanical'],
      ['Interiors', 'Interior framing', 20, '16', 'Carpentry'],
      ['Interiors', 'Above-ceiling & in-wall inspections', 5, '17, 18', ''],
      ['Interiors', 'Drywall, tape & finish', 25, '19', 'Drywall'],
      ['Interiors', 'Ceilings', 15, '20SS+10', 'Drywall'],
      ['Interiors', 'Paint & wall finishes', 25, '20SS+12', 'Drywall'],
      ['Interiors', 'MEP trim-out', 15, '21', 'Electrical'],
      ['Interiors', 'Flooring', 12, '22SS+8', 'Flooring'],
      ['Closeout', 'Site paving & landscape', 20, '15', 'Paving'],
      ['Closeout', 'Final inspections & certificate of occupancy', 10, '23, 24, 25', ''],
      ['Closeout', 'Punch list & closeout documents', 10, '26SS+3', ''],
      ['Closeout', 'Substantial completion', 0, '26, 27', '', 1],
    ],
    Residential: [
      ['Preconstruction', 'Contract signed', 0, '', '', 1],
      ['Preconstruction', 'Design finalization & selections', 20, '1', ''],
      ['Preconstruction', 'Building permit', 15, '2SS+10', ''],
      ['Foundation', 'Clearing & excavation', 10, '3', 'Sitework'],
      ['Foundation', 'Footings & foundation walls', 12, '4', 'Concrete'],
      ['Foundation', 'Waterproofing & backfill', 6, '5', 'Sitework'],
      ['Framing', 'Floor & wall framing', 25, '6', 'Carpentry'],
      ['Framing', 'Roof framing & sheathing', 12, '7', 'Carpentry'],
      ['Framing', 'Windows & exterior doors', 6, '8', 'Carpentry'],
      ['Framing', 'Roofing', 10, '8', 'Roofing'],
      ['Framing', 'Dried in', 0, '9, 10', '', 1],
      ['Rough-ins', 'Plumbing rough-in', 10, '11', 'Plumbing'],
      ['Rough-ins', 'HVAC rough-in', 10, '11', 'Mechanical'],
      ['Rough-ins', 'Electrical & low-voltage rough-in', 12, '11', 'Electrical'],
      ['Rough-ins', 'Rough inspections', 3, '12, 13, 14', ''],
      ['Interior', 'Insulation', 5, '15', 'Drywall'],
      ['Interior', 'Drywall', 18, '16', 'Drywall'],
      ['Interior', 'Cabinets & millwork', 15, '17', 'Cabinets'],
      ['Interior', 'Countertops', 8, '18', 'Cabinets'],
      ['Interior', 'Tile', 15, '17', 'Flooring'],
      ['Interior', 'Interior trim & doors', 15, '17', 'Carpentry'],
      ['Interior', 'Paint', 15, '21SS+5', 'Drywall'],
      ['Interior', 'Hardwood flooring', 12, '22', 'Flooring'],
      ['Exterior', 'Siding & stone veneer', 25, '11', 'Masonry'],
      ['Exterior', 'Dock & boathouse', 30, '11', 'Carpentry'],
      ['Exterior', 'Landscape & hardscape', 20, '24', 'Paving'],
      ['Finish', 'Fixture & equipment trim-out', 8, '19, 23', 'Electrical'],
      ['Finish', 'Final clean', 4, '27', ''],
      ['Finish', 'Final inspection & certificate of occupancy', 5, '28, 26', ''],
      ['Finish', 'Homeowner walkthrough', 0, '29', '', 1],
    ],
  };

  const WEIGHTS = {
    Commercial: { '01-000': 8, '02-000': 2, '31-000': 5, '03-000': 11, '04-000': 5, '05-000': 10, '06-000': 3, '07-000': 7, '08-000': 6, '09-000': 12, '10-000': 2, '21-000': 3, '22-000': 6, '23-000': 11, '26-000': 9, '32-000': 4 },
    Residential: { '01-000': 9, '31-000': 5, '03-000': 7, '04-000': 6, '06-000': 18, '07-000': 6, '08-000': 7, '09-000': 13, '12-000': 9, '22-000': 6, '23-000': 5, '26-000': 6, '32-000': 6 },
  };
  BW.BUDGET_TEMPLATES = Object.keys(WEIGHTS);

  const findTrade = trade => trade ? BW.db.d.contacts.find(c => c.trade === trade || (c.type === 'Subcontractor' && c.role === trade)) : null;

  BW.applyScheduleTemplate = (pid, kind, scale = 1) => {
    const tpl = BW.SCHEDULE_TEMPLATES[kind];
    const base = Math.max(0, ...BW.db.list('activities', pid).map(a => a.n));
    tpl.forEach(([phase, name, dur, preds, trade, ms], i) => {
      const res = findTrade(trade);
      BW.db.put('activities', {
        projectId: pid, n: base + i + 1, phase, name, dur: ms ? 0 : Math.max(1, Math.round(dur * scale)), milestone: !!ms, pct: 0,
        preds: preds.split(',').map(s => s.trim()).filter(Boolean).map(s => s.replace(/^(\d+)/, m => String(+m + base))).join(', '),
        res: res ? res.id : '',
      });
    });
  };

  BW.applyBudgetTemplate = (pid, kind) => {
    const p = BW.project(pid);
    const w = WEIGHTS[kind] || WEIGHTS.Commercial;
    const total = Object.values(w).reduce((a, b) => a + b, 0);
    const cost = (+p.contract || 0) * 0.885;
    for (const code in w) BW.db.put('budget', { projectId: pid, code, original: Math.round(cost * w[code] / total / 100) * 100, selfPerform: code === '01-000' || code === '06-000' });
  };

  /* ================= sample data ================= */
  BW.seed = () => {
    const d = { settings: { company: 'Blackwater Construction Group', sample: true }, costCodes: BW.COST_CODES.slice() };
    for (const c of BW.COLLECTIONS) d[c] = [];
    BW.db.d = d;
    const put = (col, r) => BW.db.put(col, r);
    const R = BW.rng(20261214);
    const pick = a => a[Math.floor(R() * a.length)];
    const T = BW.today();
    const SH = Math.round(BW.diffDays('2026-12-14', T) / 7) * 7; // keep sample dates current
    const D = s => BW.addDays(s, SH);

    /* --- people --- */
    const people = {};
    const person = (key, name, company, type, role, extra = {}) => {
      const n = String(100 + Object.keys(people).length).slice(1);
      people[key] = put('contacts', Object.assign({ name, company, type, role, phone: `478-555-01${n}`, email: name.toLowerCase().replace(/[^a-z ]/g, '').trim().replace(/\s+/g, '.') + '@example.com' }, extra)).id;
    };
    const BWC = 'Blackwater Construction Group';
    person('marcus', 'Marcus Hill', BWC, 'Employee', 'Project manager', { rate: 62 });
    person('dana', 'Dana Whitfield', BWC, 'Employee', 'Project manager', { rate: 60 });
    person('luis', 'Luis Ortega', BWC, 'Employee', 'Superintendent', { rate: 54 });
    person('tyrone', 'Tyrone Bell', BWC, 'Employee', 'Superintendent', { rate: 52 });
    person('kayla', 'Kayla Brooks', BWC, 'Employee', 'Project engineer', { rate: 40 });
    person('sam', 'Sam Patel', BWC, 'Employee', 'Estimator', { rate: 48 });
    person('jordan', 'Jordan Reese', BWC, 'Employee', 'Assistant superintendent', { rate: 42 });
    person('carlos', 'Carlos Mendez', BWC, 'Employee', 'Carpentry crew lead', { rate: 38, trade: 'Carpentry' });
    person('eli', 'Eli Turner', BWC, 'Employee', 'Laborer', { rate: 26 });
    person('wes', 'Wes Cooper', BWC, 'Employee', 'Equipment operator', { rate: 34 });
    const subs = [['site', 'Dale Rivers', 'Rivers Edge Sitework', 'Sitework'], ['conc', 'Angela Price', 'Middle Georgia Concrete', 'Concrete'], ['steel', 'Ray Dunn', 'Central Steel Erectors', 'Steel'],
      ['roof', 'Kevin Shaw', 'Summit Roofing', 'Roofing'], ['glass', 'Nina Lowe', 'Brightline Glass & Glazing', 'Glazing'], ['mason', 'Paul Greer', 'Heritage Masonry', 'Masonry'],
      ['mech', 'Victor Hale', 'Peach State Mechanical', 'Mechanical'], ['elec', 'Tasha Grant', 'Ocmulgee Electric', 'Electrical'], ['plumb', 'Gary Moss', 'Twin Oaks Plumbing', 'Plumbing'],
      ['dry', 'Rob Chen', 'Southern Drywall & Acoustics', 'Drywall'], ['floor', 'Mia Torres', 'Classic Floors', 'Flooring'], ['fire', 'Hank Wells', 'Firestop Sprinkler', 'Fire protection'],
      ['pave', 'Lena Ford', 'Pinecrest Paving & Landscape', 'Paving'], ['cab', 'Owen Park', 'Lakeside Cabinetry', 'Cabinets']];
    for (const [k, n, c, t] of subs) person(k, n, c, 'Subcontractor', t);
    person('rent', 'Tom Baxter', 'Ridgeway Equipment Rental', 'Vendor', 'Equipment rental');
    person('lumber', 'Shay Collins', 'Macon Lumber Supply', 'Vendor', 'Lumber & materials');
    person('c1', 'Grace Whitley', 'Riverside Health Partners', 'Client', 'Owner representative');
    person('c2', 'Darnell Moore', 'Ridgecrest Fire District', 'Client', 'Fire chief');
    person('c3', 'Beth Hamilton', 'Hamilton Residence', 'Client', 'Homeowner');
    person('c4', 'Scott Keller', 'Perry Logistics', 'Client', 'Facilities director');
    person('c5', 'Maria Delgado', 'Forsyth Street Holdings', 'Client', 'Asset manager');
    person('c6', 'Lisa Warren', 'Oakmont County Schools', 'Client', 'Facilities planner');
    person('c7', 'Ben Okafor', 'Lakeview Community Credit Union', 'Client', 'COO');
    person('a1', 'Julia Brannen', 'Brannen & Cole Architects', 'Design team', 'Architect');
    person('a2', 'Mark Kessler', 'Kessler Structural', 'Design team', 'Structural engineer');
    person('a3', 'Claire Fulton', 'Fulton Residential Design', 'Design team', 'Residential designer');
    const P = people;

    /* --- projects --- */
    const proj = (o) => put('projects', o);
    const mob = proj({ number: '2401', name: 'Riverside Medical Office Building', client: P.c1, type: 'Commercial', status: 'Active', address: '2200 Riverside Dr', city: 'Macon, GA', contract: 6850000, start: D('2026-03-02'), pm: P.marcus, super: P.luis, architect: P.a1, color: '#2e6f8e', description: 'Two-story, 32,000 sq ft medical office building: steel frame, brick and storefront envelope, exam suites, imaging and a 140-space parking lot.' });
    const fire = proj({ number: '2403', name: 'Ridgecrest Fire Station No. 4', client: P.c2, type: 'Municipal', status: 'Active', address: '415 Ridgecrest Pkwy', city: 'Warner Robins, GA', contract: 4120000, start: D('2026-05-04'), pm: P.dana, super: P.tyrone, architect: P.a1, color: '#8a5a2b', description: 'Three-bay fire station with living quarters, apparatus bay, decon room, and emergency generator.' });
    const home = proj({ number: '2405', name: 'Hamilton Lakefront Residence', client: P.c3, type: 'Residential', status: 'Active', address: '88 Heron Point', city: 'Greensboro, GA', contract: 2380000, start: D('2026-06-01'), pm: P.dana, super: P.jordan, architect: P.a3, color: '#2c7a5b', description: '5,400 sq ft custom lake home with walkout basement, screened porch, dock and boathouse.' });
    const perry = proj({ number: '2406', name: 'Perry Logistics Center Expansion', client: P.c4, type: 'Industrial', status: 'Pre-construction', address: '1 Commerce Way', city: 'Perry, GA', contract: 9400000, start: D('2027-02-01'), pm: P.marcus, super: P.tyrone, architect: P.a2, color: '#5b5f97', description: '120,000 sq ft tilt-wall warehouse expansion with 24 dock doors and truck court.' });
    const retail = proj({ number: '2311', name: 'Forsyth Street Retail Shell', client: P.c5, type: 'Commercial', status: 'Closeout', address: '640 Forsyth St', city: 'Macon, GA', contract: 1960000, start: D('2025-09-08'), pm: P.dana, super: P.luis, architect: P.a1, color: '#9a7b2f', description: 'Single-story 14,000 sq ft retail shell with storefront and four tenant bays.' });
    const school = proj({ number: '2407', name: 'Oakmont Middle School HVAC Renovation', client: P.c6, type: 'Education', status: 'Bid', address: '300 Oakmont Rd', city: 'Macon, GA', contract: 3250000, start: D('2027-06-01'), pm: P.marcus, super: '', architect: P.a2, color: '#6b7f3a', description: 'Summer replacement of rooftop units, ductwork and controls across three classroom wings. Bid due in January.' });
    const cu = proj({ number: '2408', name: 'Lakeview Credit Union Branch', client: P.c7, type: 'Commercial', status: 'Bid', address: '1210 N Columbia St', city: 'Milledgeville, GA', contract: 1450000, start: D('2027-04-05'), pm: P.dana, super: '', architect: P.a1, color: '#7a4f86', description: 'New 3,800 sq ft branch with two drive-through lanes.' });

    /* --- schedules with progress, baseline, and some slippage --- */
    const build = (p, kind, scale, slips) => {
      BW.applyScheduleTemplate(p.id, kind, scale);
      const s = BW.cpm(p.id);
      const t = BW.wd(T);
      for (const a of s.acts) {
        const r = s.R.get(a.id);
        let pc = r.dur ? BW.clamp((t - r.es) / r.dur * 100, 0, 100) : (t >= r.es ? 100 : 0);
        if (pc > 0 && pc < 100) pc = Math.max(5, pc - R() * 25);
        a.pct = Math.round(pc / 5) * 5;
      }
      BW.setBaseline(p.id);
      for (const [n, add] of slips || []) { const a = s.acts.find(x => x.n === n); if (a) a.dur += add; }
      // re-status in-progress work against the slipped dates; every other one runs behind plan
      const s2 = BW.cpm(p.id);
      s2.acts.filter(a => { const r = s2.R.get(a.id); return r.dur && t >= r.es && t < r.ef; }).forEach((a, i) => {
        const r = s2.R.get(a.id);
        const exp = (t - r.es) / r.dur * 100;
        a.pct = Math.round(BW.clamp(exp - (i % 2 ? 0 : 22), 0, 95) / 5) * 5;
      });
    };
    build(mob, 'Commercial', 1.25, [[17, 6], [20, 4]]);
    build(fire, 'Commercial', 1.0, [[12, 3]]);
    build(home, 'Residential', 1.0, [[25, 5]]);
    build(retail, 'Commercial', 0.8);
    build(perry, 'Commercial', 1.3);

    /* --- budgets --- */
    for (const [p, k] of [[mob, 'Commercial'], [fire, 'Commercial'], [home, 'Residential'], [retail, 'Commercial'], [perry, 'Commercial'], [school, 'Commercial'], [cu, 'Commercial']]) BW.applyBudgetTemplate(p.id, k);

    /* --- commitments: subcontracts and POs, billed in step with progress --- */
    const TRADE = { '02-000': 'site', '31-000': 'site', '03-000': 'conc', '04-000': 'mason', '05-000': 'steel', '06-000': 'lumber', '07-000': 'roof', '08-000': 'glass', '09-000': 'dry', '12-000': 'cab', '21-000': 'fire', '22-000': 'plumb', '23-000': 'mech', '26-000': 'elec', '32-000': 'pave', '01-000': 'rent' };
    const TIMING = { '01-000': [0, 1], '02-000': [0, .15], '31-000': [.05, .2], '03-000': [.12, .25], '04-000': [.35, .3], '05-000': [.25, .2], '06-000': [.25, .45], '07-000': [.4, .25], '08-000': [.4, .3], '09-000': [.6, .35], '10-000': [.85, .15], '12-000': [.7, .2], '21-000': [.5, .4], '22-000': [.15, .75], '23-000': [.45, .5], '26-000': [.45, .5], '32-000': [.75, .25] };
    const progress = pid => (BW.schedStats(pid) || { pct: 0 }).pct / 100;
    for (const p of [mob, fire, home, retail, perry]) {
      const pp = progress(p.id);
      let n = 1;
      for (const line of BW.db.list('budget', p.id)) {
        const v = TRADE[line.code];
        if (!v || line.code === '10-000') continue;
        if (p === perry && !['31-000', '03-000', '05-000'].includes(line.code)) continue;
        const share = line.code === '01-000' ? 0.18 : line.code === '06-000' && p !== home ? 0.5 : line.code === '06-000' ? 0.42 : 1;
        const factor = line.code === '01-000' || line.code === '06-000' ? share : 0.9 + R() * 0.14;
        const amount = Math.round(line.original * factor / 100) * 100;
        const [s0, sp] = TIMING[line.code];
        const frac = p === retail ? 1 : BW.clamp((pp - s0) / sp, 0, 1);
        const c = BW.contact(P[v]);
        put('commitments', { projectId: p.id, number: (c.type === 'Vendor' ? 'PO-' : 'SC-') + String(n++).padStart(3, '0'), type: c.type === 'Vendor' ? 'Purchase order' : 'Subcontract', vendor: P[v], title: `${BW.codeName(line.code)}${c.type === 'Vendor' ? ' materials' : ''}`, code: line.code, amount, billed: Math.round(amount * frac / 100) * 100, retainage: c.type === 'Vendor' ? 0 : 10, status: p === perry ? 'Out for signature' : frac >= 1 ? 'Complete' : 'Executed', date: BW.addDays(p.start, -10 + Math.round(R() * 20)) });
      }
    }

    /* --- change orders --- */
    const cos = {
      [mob.id]: [['Unsuitable soils at building pad: undercut and replace', 'Unforeseen condition', '31-000', 48600, 42300, 4, 'Approved'], ['Add data drops and AV rough-in to conference rooms', 'Owner request', '26-000', 22800, 19400, 0, 'Approved'], ['Backup generator pad and conduit', 'Owner request', '26-000', 27300, 23600, 2, 'Approved'], ['Upgrade lobby storefront to thermally broken system', 'Owner request', '08-000', 36500, 31200, 0, 'Pending'], ['ASI-07: relocate imaging room shielding walls', 'Design change', '09-000', 18900, 16100, 3, 'Pending']],
      [fire.id]: [['Rock excavation at north footing', 'Unforeseen condition', '31-000', 31200, 27800, 3, 'Approved'], ['Vehicle exhaust extraction rough-in at apparatus bay', 'Code requirement', '23-000', 44100, 38000, 0, 'Approved'], ['Install owner-furnished turnout gear lockers', 'Owner request', '10-000', 6400, 5200, 0, 'Pending'], ['Epoxy floor coating in apparatus bay', 'Owner request', '09-000', 29800, 25500, 2, 'Pending']],
      [home.id]: [['Kitchen cabinet allowance overage', 'Allowance overage', '12-000', 4300, 4300, 0, 'Approved'], ['Additional rock removal at boathouse foundation', 'Unforeseen condition', '31-000', 9800, 8600, 3, 'Approved'], ['Screened porch ceiling fans and wiring', 'Owner request', '26-000', 5900, 4800, 0, 'Approved'], ['Upgrade dock decking to composite', 'Owner request', '06-000', 14200, 12100, 0, 'Pending']],
      [retail.id]: [['Relocate tenant demising wall between bays B and C', 'Owner request', '09-000', 12400, 10600, 0, 'Approved'], ['Add roof hatch and ladder', 'Code requirement', '07-000', 4900, 4100, 0, 'Approved']],
      [perry.id]: [['Value engineering: tilt-wall panel thickness', 'Design change', '03-000', -84000, -79000, 0, 'Pending']],
    };
    for (const pid in cos) cos[pid].forEach(([title, reason, code, amount, cost, days, status], i) => put('changeOrders', { projectId: pid, number: 'CO-' + String(i + 1).padStart(3, '0'), title, reason, code, amount, cost, days, status, date: BW.addDays(T, -100 + i * 21), description: '' }));

    /* --- owner pay applications --- */
    for (const p of [mob, fire, home, retail]) {
      const st = BW.schedStats(p.id);
      const span = BW.diffDays(st.start, st.finish);
      const revised = p.contract + BW.sum(BW.db.list('changeOrders', p.id).filter(c => c.status === 'Approved'), 'amount');
      let prev = 0, k = 1;
      for (let m = new Date(BW.parse(p.start).getFullYear(), BW.parse(p.start).getMonth() + 1, 0); BW.iso(m) < T; m = new Date(m.getFullYear(), m.getMonth() + 2, 0)) {
        const f = BW.clamp(BW.diffDays(st.start, BW.iso(m)) / span, 0, 1);
        const cum = p === retail && BW.iso(m) >= st.finish ? revised : revised * (f * f * (3 - 2 * f)) * 0.97;
        const amt = Math.round((cum - prev) / 100) * 100;
        if (amt <= 0) continue;
        const per = BW.iso(m);
        const last = BW.addDays(per, 40) > T;
        put('invoices', { projectId: p.id, number: 'PA-' + String(k++).padStart(3, '0'), period: per, due: BW.addDays(per, 30), amount: amt, status: last ? 'Submitted' : 'Paid', submittedOn: BW.addDays(per, 2), paidOn: last ? '' : BW.addDays(per, 24 + Math.round(R() * 8)) });
        prev += amt;
      }
    }

    /* --- AIA G703 schedule of values and pay applications (replaces simple invoices on two jobs) --- */
    for (const p of [mob, fire]) {
      const st = BW.schedStats(p.id), span = BW.diffDays(st.start, st.finish);
      const bl = BW.db.list('budget', p.id).filter(l => l.original > 0);
      const tot = BW.sum(bl, 'original');
      let left = p.contract, order = 0;
      const lines = bl.map((l, i) => {
        const v = i === bl.length - 1 ? left : Math.round(l.original / tot * p.contract / 100) * 100;
        left -= v;
        return put('sov', { projectId: p.id, item: String(++order), description: BW.codeName(l.code), code: l.code, scheduled: v, order });
      });
      BW.db.list('changeOrders', p.id).filter(c => c.status === 'Approved').forEach(c => lines.push(put('sov', { projectId: p.id, item: 'CO ' + String(c.number).replace('CO-', ''), description: c.title, code: c.code, scheduled: c.amount, coId: c.id, order: ++order })));
      const invs = BW.db.list('invoices', p.id).slice().sort((a, b) => a.period.localeCompare(b.period));
      const done = {};
      lines.forEach(l => { done[l.id] = 0; });
      invs.forEach((inv, j) => {
        const f = BW.clamp(BW.diffDays(st.start, inv.period) / span, 0, 1);
        const L = {};
        for (const l of lines) {
          const [s0, sp] = l.coId ? [.2, .6] : (TIMING[l.code] || [0, 1]);
          const target = Math.round(l.scheduled * BW.clamp((f - s0) / sp, 0, 1) / 100) * 100;
          if (target > done[l.id]) { L[l.id] = { e: target - done[l.id], f: 0 }; done[l.id] = target; }
        }
        if (j === invs.length - 1) { const sl = lines.find(l => l.code === '08-000' || l.code === '23-000'); if (sl && done[sl.id] < sl.scheduled * .6) L[sl.id] = Object.assign(L[sl.id] || { e: 0 }, { f: Math.round(sl.scheduled * .15 / 100) * 100 }); }
        put('payApps', { projectId: p.id, number: j + 1, periodTo: inv.period, appDate: BW.addDays(inv.period, 2), status: inv.status === 'Paid' ? 'Paid' : 'Submitted', submittedOn: BW.addDays(inv.period, 2), retWork: 10, retStored: 10, lines: L, paidAmount: '', paidDate: inv.paidOn || '', notes: '' });
      });
      for (const x of BW.sovCalc(p.id).perApp) if (x.a.status === 'Paid') put('payApps', Object.assign({}, x.a, { paidAmount: Math.round(x.due * 100) / 100 }));
      invs.forEach(i => BW.db.del('invoices', i.id));
    }

    /* --- sub payments: monthly checks with 10% retainage held and lien waivers --- */
    let chk = 4120;
    for (const c of BW.db.d.commitments.slice()) {
      if (!(+c.billed > 0)) continue;
      const n = Math.max(1, Math.min(5, Math.round(c.billed / c.amount * 5)));
      const rate = +c.retainage || 0;
      let left = c.billed, held = 0;
      const end = BW.addDays(T, -6 - Math.round(R() * 10));
      for (let i = 0; i < n; i++) {
        const gross = i === n - 1 ? left : Math.round(c.billed / n / 100) * 100;
        left -= gross;
        const ret = Math.round(gross * rate) / 100;
        held += ret;
        let date = BW.addDays(end, -30 * (n - 1 - i));
        if (c.date && date < c.date) date = BW.addDays(c.date, 20 + i * 30);
        put('subPayments', { projectId: c.projectId, commitmentId: c.id, kind: 'Progress payment', date, payApp: String(i + 1), period: '', gross, retainage: ret, paid: Math.round((gross - ret) * 100) / 100, method: 'Check', checkNo: String(chk++),
          waiver: i < n - 1 ? 'Unconditional received' : (w => w < .5 ? 'Unconditional received' : w < .8 ? 'Conditional received' : 'Not received')(R()), notes: '' });
      }
      if (c.projectId === retail.id && held > 0 && R() < .6) put('subPayments', { projectId: c.projectId, commitmentId: c.id, kind: 'Retainage release', date: BW.addDays(T, -3), payApp: '', period: '', gross: 0, retainage: -Math.round(held * 100) / 100, paid: Math.round(held * 100) / 100, method: 'Check', checkNo: String(chk++), waiver: 'Conditional received', notes: 'Retainage released at closeout' });
    }

    /* --- RFIs --- */
    const RFI_C = [
      ['Footing depth at grid C/4', 'Geotech report recommends 30 in. minimum bearing depth but S-101 shows 24 in. Confirm footing depth at grid C/4 through C/7.', 'Use 30 in. minimum to match the geotech report. Revised detail 3/S-301 attached.', 'S-101'],
      ['Rebar lap splice length at shear walls', 'S-501 calls for 48 bar-diameter laps; general notes say 60. Which governs?', '60 bar diameters, Class B splice.', 'S-501'],
      ['Slab elevation at loading area', 'Civil shows FFE 352.50 at the loading area; architectural shows 352.00. Please confirm.', 'Use 352.50 per civil. Ramp detail revised.', 'C-200 / A-101'],
      ['Roof drain locations vs. joist layout', 'Roof drains RD-3 and RD-4 land on joist lines. OK to shift 12 in. east?', 'Shift approved. Maintain slope to drain.', 'P-301'],
      ['Storefront mullion finish not specified', 'Spec 08 41 13 lists clear anodized but elevations call for dark bronze. Which governs?', 'Dark bronze anodized, Class I. Spec to be revised by ASI.', 'A-401'],
      ['Door hardware set 4 missing from schedule', 'HW-4 is referenced on doors 112–118 but not included in the hardware schedule.', 'HW-4 issued with ASI-05: passage set, closer, wall stop.', 'A-601'],
      ['Duct and beam conflict at second-floor corridor', 'The 24x14 supply duct on M-201 conflicts with the W16 beam at corridor 2. Can it split into two 18x10 runs?', 'Accepted. Split into two 18x10 ducts and hold the 9 ft 6 in. ceiling.', 'M-201'],
      ['Electrical panel location in Mechanical 104', 'Panel LP-1 conflicts with water heater clearance. Propose relocating it to the north wall.', 'Relocation accepted; maintain 36 in. working clearance.', 'E-101'],
      ['Fire damper access at rated corridor', 'Fire dampers FD-6 through FD-9 sit above hard ceilings with no access panel shown.', '', 'M-202'],
      ['Ceiling height in exam rooms 201–208', 'Rooms show a 9 ft ceiling but the plenum only allows 8 ft 8 in. with ductwork as drawn. Can the ceiling drop?', '', 'A-201'],
      ['Sprinkler heads vs. lobby light fixtures', 'Pendant heads on FP-101 conflict with the linear fixtures in the lobby. Can heads shift 6 in.?', '', 'FP-101'],
      ['Waterproofing termination at window sills', 'Detail 6/A-501 does not show how the WRB laps the sill pan. Please clarify the sequence.', '', 'A-501'],
    ];
    const RFI_R = [
      ['Window rough openings at great room', 'Window schedule sizes differ from the framing plan at the great room. Which governs?', 'Use the window schedule. Revised framing plan attached.', 'A2.1'],
      ['Stone veneer ledge at foundation', 'The foundation plan does not show a brick ledge for the stone veneer on the lake elevation.', 'Add a 5 in. ledge along the lake elevation per sketch SK-3.', 'S1.0'],
      ['Range hood duct routing', 'The 10 in. hood duct cannot route through the floor joists as drawn. OK to run through the side wall?', 'Side-wall termination approved with backdraft damper.', 'M1.1'],
      ['Shower niche locations in primary bath', 'Niche locations are not dimensioned. Please provide heights and widths.', '', 'A4.2'],
      ['Dock pile spacing near boathouse lift', 'Pile spacing at the lift bay is not shown on the dock plan.', '', 'D1.0'],
    ];
    const rfis = (p, list, count, closedShare) => {
      const st = BW.schedStats(p.id);
      for (let i = 0; i < count; i++) {
        const [subject, question, answer, drawing] = list[i % list.length];
        const ageMax = Math.max(10, BW.diffDays(st.start, T));
        const closed = i < count * closedShare && answer;
        const created = closed || p === retail ? BW.addDays(st.start, Math.round(ageMax * (i + 1) / (count + 1) * 0.85)) : BW.addDays(T, -(5 + (count - 1 - i) * 6));
        put('rfis', { projectId: p.id, number: 'RFI-' + String(i + 1).padStart(3, '0'), subject, question, answer: closed ? answer : '', drawing, created, due: BW.addWorkdays(created, 7), status: closed ? (i % 3 ? 'Closed' : 'Answered') : 'Open', assignee: i % 4 === 1 ? P.a2 : p.architect, costImpact: pick(['None', 'None', 'TBD', 'Yes']), schedImpact: pick(['None', 'None', 'TBD']) });
      }
    };
    rfis(mob, RFI_C, 12, 0.66); rfis(fire, RFI_C.slice(0, 9).concat(RFI_C.slice(10)), 9, 0.7); rfis(home, RFI_R, 5, 0.6); rfis(retail, RFI_C, 7, 1); rfis(perry, RFI_C.slice(0, 3), 2, 0);

    /* --- submittals --- */
    const SUB_C = [['03 30 00', 'Concrete mix designs', 'Mix design', 'conc', '03-000'], ['03 20 00', 'Reinforcing steel shop drawings', 'Shop drawings', 'conc', '03-000'], ['05 12 00', 'Structural steel shop drawings', 'Shop drawings', 'steel', '05-000'],
      ['07 54 00', 'TPO roofing system', 'Product data', 'roof', '07-000'], ['08 41 13', 'Aluminum storefront', 'Shop drawings', 'glass', '08-000'], ['04 20 00', 'Face brick samples', 'Samples', 'mason', '04-000'],
      ['23 74 13', 'Rooftop units', 'Product data', 'mech', '23-000'], ['26 24 16', 'Panelboards', 'Product data', 'elec', '26-000'], ['21 13 13', 'Sprinkler shop drawings', 'Shop drawings', 'fire', '21-000'],
      ['22 40 00', 'Plumbing fixtures', 'Product data', 'plumb', '22-000'], ['09 29 00', 'Gypsum board assemblies', 'Product data', 'dry', '09-000'], ['09 51 13', 'Acoustical ceiling tile', 'Samples', 'dry', '09-000'],
      ['26 51 00', 'Interior lighting fixtures', 'Product data', 'elec', '26-000'], ['09 65 19', 'Resilient flooring', 'Samples', 'floor', '09-000'], ['08 71 00', 'Door hardware', 'Shop drawings', 'glass', '08-000'], ['10 28 00', 'Toilet accessories', 'Product data', 'dry', '10-000']];
    const SUB_R = [['08 50 00', 'Windows and exterior doors', 'Shop drawings', 'carlos', '08-000'], ['07 31 00', 'Architectural shingles', 'Product data', 'roof', '07-000'], ['12 35 30', 'Kitchen and bath cabinets', 'Shop drawings', 'cab', '12-000'],
      ['04 43 00', 'Stone veneer sample panel', 'Samples', 'mason', '04-000'], ['22 40 00', 'Plumbing fixture package', 'Product data', 'plumb', '22-000'], ['09 64 00', 'White oak flooring', 'Samples', 'floor', '09-000'], ['06 15 00', 'Dock decking', 'Samples', 'carlos', '06-000']];
    const subsFor = (p, list) => {
      const st = BW.schedStats(p.id);
      const span = BW.diffDays(st.start, st.finish);
      const pp = st.pct / 100;
      list.forEach(([spec, title, type, who, code], i) => {
        const s0 = TIMING[code][0];
        const due = BW.addDays(st.start, Math.round(span * Math.max(0.02, s0 - 0.04)));
        const lead = s0 - pp;
        const status = p === retail ? 'Approved' : lead < -0.05 ? (i % 4 === 0 ? 'Approved as noted' : 'Approved') : lead < 0.08 ? pick(['Submitted', 'Revise & resubmit', 'Submitted']) : 'Pending';
        put('submittals', { projectId: p.id, number: 'SUB-' + String(i + 1).padStart(3, '0'), spec, title, type, sub: P[who], approver: p.architect, due, submitted: status === 'Pending' ? '' : BW.addDays(due, -28), status, rev: status === 'Revise & resubmit' ? 1 : 0, leadTime: pick([2, 4, 6, 8, 12]) });
      });
    };
    subsFor(mob, SUB_C); subsFor(fire, SUB_C.slice(0, 13)); subsFor(home, SUB_R); subsFor(retail, SUB_C.slice(0, 10)); subsFor(perry, SUB_C.slice(0, 3));

    /* --- punch lists --- */
    const PUNCH = [['Touch up paint at corridor 1 east wall', 'Corridor 1', 'dry'], ['Adjust closer at door 112', 'Door 112', 'glass'], ['Missing cover plate in Office 104', 'Office 104', 'elec'], ['Caulk gap at storefront sill', 'Main entry', 'glass'],
      ['Replace cracked ceiling tile', 'Lobby', 'dry'], ['Clean grout haze', 'Restroom 2', 'floor'], ['Install missing base at break room', 'Break room', 'floor'], ['Level threshold at rear exit', 'Rear exit', 'conc'],
      ['Label breakers in panel LP-1', 'Electrical room', 'elec'], ['Seal penetration at rated wall', 'Mechanical 104', 'fire'], ['Adjust diffuser balancing', 'Suite 200', 'mech'], ['Repair scuffed door frame', 'Stair 1', 'dry']];
    const punch = (p, n, closed, start) => { for (let i = 0; i < n; i++) { const [title, location, who] = PUNCH[(i + start) % PUNCH.length]; put('punch', { projectId: p.id, number: 'P-' + String(i + 1).padStart(3, '0'), title, location, assignee: P[who], priority: pick(['Low', 'Medium', 'Medium', 'High']), due: BW.addDays(T, -6 + i * 3), status: i < closed ? 'Closed' : i === closed ? 'Ready for review' : 'Open' }); } };
    punch(retail, 12, 10, 0); punch(mob, 6, 1, 3); punch(fire, 3, 0, 7);

    /* --- daily logs, built from what the schedule says was happening --- */
    const WX = [['Clear', 58, 34], ['Partly cloudy', 61, 39], ['Overcast', 54, 41], ['Rain', 52, 44], ['Clear', 64, 37], ['Windy', 55, 33], ['Fog', 57, 40]];
    for (const [p, author] of [[mob, P.luis], [fire, P.tyrone], [home, P.jordan]]) {
      const s = BW.cpm(p.id);
      for (let i = 12; i >= 1; i--) {
        const day = BW.addWorkdays(BW.nextWorkday(T), -i);
        if (day >= T) continue;
        const live = s.acts.filter(a => { const r = s.R.get(a.id); return r.dur && r.start <= day && r.finish >= day; });
        const w = i === 4 ? WX[3] : pick(WX);
        const rain = w[0] === 'Rain';
        const crews = [...new Set(live.map(a => a.res).filter(Boolean))].map(id => [BW.ccompany(id), 3 + Math.floor(R() * 8)]);
        crews.push([BWC, 2 + Math.floor(R() * 3)]);
        put('dailyLogs', { projectId: p.id, date: day, author, weather: w[0], high: w[1] + Math.round(R() * 6 - 3), low: w[2] + Math.round(R() * 6 - 3), crew: BW.sum(crews, c => c[1]) - (rain ? 6 : 0), delay: rain,
          manpower: crews.map(c => `${c[0]}: ${c[1]}`).join('\n'),
          work: live.length ? live.map(a => `${a.name}${a.res ? ` (${BW.ccompany(a.res)})` : ''}`).join('; ') + '.' : 'Site maintenance and housekeeping.',
          delays: rain ? 'Rain from 10:30. Exterior work stopped; crews moved inside where possible.' : '',
          deliveries: R() < 0.4 ? pick(['Drywall stock delivered to level 2', 'Light fixtures (partial)', 'Storefront glass', 'Lumber package', 'Rooftop unit RTU-2']) : '',
          visitors: R() < 0.25 ? pick(['Owner rep walk-through', 'Building inspector: rough-in', 'Architect site visit', 'Insurance loss-control visit']) : '',
          safetyNotes: R() < 0.2 ? 'Reminded crews about ladder tie-off at level 2.' : '' });
      }
    }

    /* --- safety --- */
    const TALKS = ['Ladder safety', 'Silica exposure', 'Cold stress', 'Fall protection tie-off', 'Trenching & excavation', 'Struck-by hazards', 'Lockout / tagout', 'Housekeeping & fire prevention'];
    for (const [p, by] of [[mob, P.luis], [fire, P.tyrone], [home, P.jordan]]) {
      for (let w = 6; w >= 0; w--) { const date = BW.addDays(BW.startOfWeek(T), -7 * w); if (date > T) continue; put('safety', { projectId: p.id, date, kind: 'Toolbox talk', title: TALKS[(w + p.number.length + +p.number) % TALKS.length], result: 'Pass', by, attendees: 8 + Math.floor(R() * 14) }); }
    }
    put('safety', { projectId: mob.id, date: BW.addDays(T, -3), kind: 'Inspection', title: 'Above-ceiling inspection, level 2', result: 'Corrective action', by: P.luis, attendees: 3, notes: 'Inspector flagged missing firestopping at four penetrations and unsupported flex duct in Suite 210. Re-inspection requested for next week.' });
    put('safety', { projectId: fire.id, date: BW.addDays(T, -9), kind: 'Inspection', title: 'Fire marshal rough-in inspection', result: 'Pass', by: P.tyrone, attendees: 2 });
    put('safety', { projectId: home.id, date: BW.addDays(T, -15), kind: 'Inspection', title: 'Framing inspection', result: 'Pass', by: P.jordan, attendees: 2 });
    put('safety', { projectId: fire.id, date: BW.addDays(T, -12), kind: 'Observation', title: 'Open floor edge at mezzanine without guardrail', result: 'Corrective action', by: P.tyrone, attendees: 0, notes: 'Guardrail reinstalled same day. Follow up with the steel crew on daily checks.' });
    put('safety', { projectId: mob.id, date: BW.addDays(T, -26), kind: 'Incident', title: 'Minor hand laceration: first aid only', result: 'Pass', by: P.luis, attendees: 1, notes: 'Cut-resistant gloves reissued to the drywall crew. No lost time.' });

    /* --- meetings --- */
    for (const p of [mob, fire, home]) {
      for (let w = 3; w >= 1; w--) {
        const date = BW.addDays(BW.startOfWeek(T), -7 * w + 1);
        put('meetings', { projectId: p.id, date, type: 'OAC', title: `OAC meeting #${20 - w}`, attendees: `${BW.cname(p.pm)}, ${BW.cname(p.super)}, ${BW.cname(p.client)}, ${BW.cname(p.architect)}`,
          notes: 'Reviewed three-week lookahead, open RFIs and submittals, pending change orders and the latest pay application. Owner asked for an updated finish forecast.',
          actions: `${BW.cname(p.pm)}: send updated schedule by Friday\n${BW.cname(p.architect)}: answer open RFIs before next meeting\n${BW.cname(p.client)}: decision on pending change orders` });
      }
    }

    /* --- documents --- */
    const DOCS = [['Architectural drawing set', 'Drawings', 'Rev 4'], ['Structural drawings', 'Drawings', 'Rev 2'], ['MEP drawings', 'Drawings', 'Rev 3'], ['Project manual (specifications)', 'Specifications', 'Rev 1'], ['Owner–contractor agreement', 'Contracts', 'Executed'], ['Building permit', 'Permits', ''], ['Geotechnical report', 'Reports', 'Final'], ['Site logistics plan', 'Other', 'Rev 2']];
    for (const p of [mob, fire, home, perry, retail]) DOCS.forEach(([name, category, rev], i) => put('documents', { projectId: p.id, name, category, rev, date: BW.addDays(p.start, -30 + i * 9), link: '' }));

    /* --- selections (residential) --- */
    [['Kitchen cabinets', 'Kitchen', 48000, 52300, 'Shaker, painted alabaster, inset doors', 'Ordered'], ['Kitchen countertops', 'Kitchen', 18000, 21400, 'Taj Mahal quartzite, mitered edge', 'Ordered'], ['Hardwood flooring', 'Main level', 42000, 39800, 'White oak 7 in. plank, natural matte', 'Selected'],
      ['Primary bath tile', 'Primary bath', 14000, 16900, 'Marble mosaic floor, zellige wall', 'Selected'], ['Plumbing fixtures', 'Whole house', 22000, 0, '', 'Awaiting client'], ['Lighting package', 'Whole house', 16000, 0, '', 'Awaiting client'],
      ['Appliance package', 'Kitchen', 35000, 33950, '48 in. range, column refrigerator and freezer', 'Ordered'], ['Exterior stone veneer', 'Exterior', 28000, 28000, 'Tennessee fieldstone, dry-stack look', 'Installed'], ['Fireplace surround', 'Great room', 9000, 0, '', 'Awaiting client'], ['Dock decking', 'Dock', 12000, 0, '', 'Awaiting client']]
      .forEach(([item, location, allowance, cost, choice, status], i) => put('selections', { projectId: home.id, item, location, allowance, cost: cost || '', choice, status, due: BW.addDays(T, status === 'Awaiting client' ? -4 + i * 5 : -60 + i * 6) }));

    /* --- warranty (closeout project) --- */
    [['Roof leak at rear canopy', 'roof', 'Scheduled'], ['RTU-2 short cycling', 'mech', 'Open'], ['Storefront door sticking at Bay A', 'glass', 'Resolved']]
      .forEach(([title, who, status], i) => put('warranty', { projectId: retail.id, title, assignee: P[who], status, reported: BW.addDays(T, -20 + i * 6), due: BW.addDays(T, -4 + i * 7) }));

    /* --- time cards for the last two weeks --- */
    const plan = [[P.marcus, [[mob, 5, '01-000'], [perry, 3, '01-000']]], [P.dana, [[fire, 3, '01-000'], [home, 3, '01-000'], [retail, 2, '01-000']]], [P.luis, [[mob, 9, '01-000']]], [P.tyrone, [[fire, 9, '01-000']]],
      [P.jordan, [[home, 9, '01-000']]], [P.kayla, [[mob, 5, '01-000'], [fire, 3, '01-000']]], [P.sam, [[school, 5, '01-000'], [cu, 3, '01-000']]], [P.carlos, [[home, 9, '06-000']]], [P.eli, [[home, 8, '06-000']]], [P.wes, [[fire, 8, '31-000']]]];
    for (let i = 10; i >= 0; i--) {
      const day = BW.addWorkdays(BW.nextWorkday(T), -i);
      if (day > T) continue;
      for (const [who, split] of plan) for (const [p, h, code] of split) put('timeEntries', { date: day, contactId: who, projectId: p.id, code, hours: Math.max(1, h + (R() < 0.2 ? (R() < 0.5 ? -1 : 1) : 0)) });
    }

    /* --- to-dos --- */
    [['Send updated finish forecast to Riverside Health', mob, P.marcus, -2, 'High', 'In progress'], ['Schedule above-ceiling re-inspection, level 2', mob, P.luis, 2, 'High', 'To do'], ['Collect lien waivers from Ocmulgee Electric', mob, P.kayla, -5, 'Medium', 'To do'],
      ['Order long-lead rooftop units for Perry', perry, P.marcus, 6, 'High', 'To do'], ['Send insurance certificates to Perry Logistics', perry, P.kayla, 3, 'Medium', 'To do'], ['Review pay application with fire district', fire, P.dana, 1, 'Medium', 'To do'],
      ['Confirm epoxy floor decision with Chief Moore', fire, P.dana, -1, 'Medium', 'In progress'], ['Hamiltons: plumbing fixture and lighting selections meeting', home, P.dana, 4, 'High', 'To do'], ['Book dock pile driver', home, P.jordan, 9, 'Medium', 'To do'],
      ['Closeout binder and O&M manuals to Forsyth Street', retail, P.dana, -8, 'Medium', 'In progress'], ['Oakmont HVAC bid: mechanical sub pricing', school, P.sam, 12, 'High', 'In progress'], ['Lakeview Credit Union bid walk', cu, P.sam, 5, 'Low', 'To do'],
      ['Update three-week lookahead', fire, P.tyrone, 0, 'Low', 'Done'], ['Submit monthly safety report', mob, P.luis, -3, 'Low', 'Done']]
      .forEach(([title, p, who, dd, priority, status]) => put('todos', { title, projectId: p.id, assignee: who, due: BW.addDays(T, dd), priority, status }));

    /* --- equipment --- */
    [['CAT 305 mini excavator', 'EQ-101', 'Heavy equipment', 'In use', fire, P.wes, 18, 325], ['Bobcat T66 skid steer', 'EQ-102', 'Heavy equipment', 'In use', home, P.carlos, -3, 260], ['JLG 600S boom lift', 'EQ-201', 'Aerial lift', 'In use', mob, P.luis, 25, 410],
      ['Genie GS-1930 scissor lift', 'EQ-202', 'Aerial lift', 'In use', mob, P.luis, 40, 140], ['Genie GS-1930 scissor lift', 'EQ-203', 'Aerial lift', 'Available', null, '', 60, 140], ['Ford F-250 crew truck', 'TR-01', 'Vehicle', 'In use', mob, P.luis, 11, 95],
      ['Ford F-250 crew truck', 'TR-02', 'Vehicle', 'In use', fire, P.tyrone, -9, 95], ['Ford F-150 pickup', 'TR-03', 'Vehicle', 'In use', home, P.jordan, 33, 80], ['Topcon laser level', 'TL-07', 'Tools', 'Available', null, '', 90, 25],
      ['Light tower', 'EQ-301', 'Site facility', 'Maintenance', null, '', -1, 45], ['Job trailer 8x32', 'EQ-401', 'Site facility', 'In use', fire, '', 120, 35]]
      .forEach(([name, tag, kind, status, p, op, svc, rate]) => put('equipment', { name, tag, kind, status, projectId: p ? p.id : '', operator: op, nextService: BW.addDays(T, svc), rate }));

    return d;
  };
})(window.BW);
