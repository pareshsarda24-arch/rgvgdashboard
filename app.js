/* Owner reports dashboard: pick a report, pick dates and sections, see only that. */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var M = API.money, E = API.esc;

  /* ------------------------------------------------------------------ */
  /* State                                                               */
  /* ------------------------------------------------------------------ */
  var S = { rows: [], openings: [], openDate: {}, typeCount: {}, people: [], projects: [], sheetUrl: '' };
  var view = 'home';
  var picked = { person: [], project: [] };          // empty = all
  var splits = {};                                     // section key -> split dimension
  var tables = {};                                     // section key -> {title, head, body} for CSV

  var DIMS = { month: 'Month', project: 'Project', person: 'Person', type: 'Nature of expense', mode: 'Payment mode' };

  var SECTIONS = {
    person: [
      { id: 'summary', label: 'Balance summary', on: true },
      { id: 'ledger', label: 'Ledger', on: true },
      { id: 'by:project', label: 'Expenses by project', on: true },
      { id: 'by:type', label: 'Expenses by nature' },
      { id: 'by:month', label: 'Expenses by month' },
      { id: 'entries', label: 'List of entries' }
    ],
    project: [
      { id: 'projSummary', label: 'Total spend', on: true },
      { id: 'by:person', label: 'Expenses by person', on: true },
      { id: 'by:type', label: 'Expenses by nature', on: true },
      { id: 'by:month', label: 'Expenses by month' },
      { id: 'entries', label: 'Entries with bills' }
    ],
    period: [
      { id: 'inout', label: 'Money in and out', on: true },
      { id: 'balances', label: 'Balances of all persons', on: true },
      { id: 'by:project', label: 'Spend by project', on: true },
      { id: 'by:type', label: 'Spend by nature' },
      { id: 'compare', label: 'Compared with previous period' },
      { id: 'checks', label: 'Entries to check' }
    ]
  };
  var ticked = {};
  Object.keys(SECTIONS).forEach(function (v) {
    ticked[v] = {};
    SECTIONS[v].forEach(function (s) { ticked[v][s.id] = !!s.on; });
  });

  document.title = API.cfg.TITLE + ' · Reports';
  $('title').textContent = API.cfg.TITLE;

  /* ------------------------------------------------------------------ */
  /* Login and loading                                                   */
  /* ------------------------------------------------------------------ */
  $('loginForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var btn = ev.target.querySelector('button'); btn.disabled = true;
    API.login($('pw').value).then(start).catch(function (e) {
      $('loginMsg').textContent = e.message; $('loginMsg').className = 'msg show err';
    }).finally(function () { btn.disabled = false; });
  });
  $('logoutBtn').addEventListener('click', API.logout);
  $('refreshBtn').addEventListener('click', load);
  $('printBtn').addEventListener('click', function () { window.print(); });

  function start() {
    $('loginView').classList.add('hidden');
    $('appView').classList.remove('hidden');
    ['logoutBtn', 'refreshBtn', 'printBtn'].forEach(function (id) { $(id).classList.remove('hidden'); });
    applyPreset();
    load();
  }

  function load() {
    $('updated').textContent = 'Loading data from the Google Sheet…';
    API.call('report').then(function (res) {
      S.rows = res.rows;
      S.openings = (res.openings || []).map(function (o) { o.person = o.name; return o; });
      S.openDate = {};
      S.openings.forEach(function (o) { if (o.date) S.openDate[o.email] = o.date; });
      S.typeCount = {};
      S.rows.forEach(function (r) { S.typeCount[r.type] = (S.typeCount[r.type] || 0) + 1; });
      S.people = uniq(S.rows.map(f('person')).concat(S.openings.map(f('person'))));
      S.projects = uniq(S.rows.map(f('project')));
      S.sheetUrl = res.sheetUrl;
      $('updated').innerHTML = E(S.rows.length.toLocaleString() + ' form responses, loaded ' +
        new Date(res.generatedAt).toLocaleString()) + ' · <a href="' + E(res.sheetUrl) +
        '" target="_blank" rel="noopener">Open the Google Sheet</a>';
      render();
    }).catch(function (e) {
      $('updated').textContent = e.message;
      if (/password/i.test(e.message)) API.logout();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */
  function f(k) { return function (x) { return x[k]; }; }
  function uniq(a) { return a.filter(function (v, i) { return v && a.indexOf(v) === i; }).sort(); }
  function sum(a, k) { return a.reduce(function (s, x) { return s + (x[k] || 0); }, 0); }
  function iso(d) { return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function today() { return iso(new Date()); }
  function monthName(ym) {
    var d = new Date(ym + '-01T00:00:00');
    return isNaN(d) ? ym : d.toLocaleDateString(API.cfg.LOCALE, { month: 'short', year: 'numeric' });
  }
  function fmtDate(d) {
    if (!d) return '';
    var x = new Date(d + 'T00:00:00');
    return isNaN(x) ? d : x.toLocaleDateString(API.cfg.LOCALE, { day: '2-digit', month: 'short', year: 'numeric' });
  }
  function dimVal(x, d) { return d === 'month' ? x.date.slice(0, 7) : (x[d] || '(blank)'); }
  function dimLabel(d, v) { return d === 'month' ? monthName(v) : v; }
  function cls(v) { return 'num' + (v < 0 ? ' neg' : ''); }
  function slug(s) { return String(s).replace(/[^a-z0-9]+/gi, '-'); }

  // An entry counts toward a balance unless it is dated before its person's starting balance date.
  function counted(x) { var d = S.openDate[x.email]; return !d || x.date >= d; }

  function range() { return { from: $('fFrom').value, to: $('fTo').value }; }
  function inRange(x, r) { return (!r.from || x.date >= r.from) && (!r.to || x.date <= r.to); }
  function rangeText(r) {
    if (!r.from && !r.to) return 'All dates';
    return (r.from ? fmtDate(r.from) : 'first entry') + ' to ' + (r.to ? fmtDate(r.to) : 'today');
  }

  /* ------------------------------------------------------------------ */
  /* Date presets (financial year April to March)                       */
  /* ------------------------------------------------------------------ */
  function applyPreset() {
    var p = $('preset').value, now = new Date(), y = now.getFullYear(), m = now.getMonth();
    var fy = m >= 3 ? y : y - 1, from = '', to = '';
    var d = function (yy, mm, dd) { return iso(new Date(yy, mm, dd)); };
    if (p === 'thisMonth') { from = d(y, m, 1); to = d(y, m + 1, 0); }
    if (p === 'lastMonth') { from = d(y, m - 1, 1); to = d(y, m, 0); }
    if (p === 'thisQuarter') { var q = Math.floor(m / 3) * 3; from = d(y, q, 1); to = d(y, q + 3, 0); }
    if (p === 'thisFY') { from = d(fy, 3, 1); to = d(fy + 1, 2, 31); }
    if (p === 'lastFY') { from = d(fy - 1, 3, 1); to = d(fy, 2, 31); }
    if (p === 'custom') return;
    $('fFrom').value = from; $('fTo').value = to;
  }
  $('preset').addEventListener('change', function () { applyPreset(); render(); });
  ['fFrom', 'fTo'].forEach(function (id) {
    $(id).addEventListener('change', function () { $('preset').value = 'custom'; render(); });
  });

  /* ------------------------------------------------------------------ */
  /* Navigation, pickers and section checkboxes                          */
  /* ------------------------------------------------------------------ */
  document.querySelectorAll('[data-view]').forEach(function (b) {
    b.addEventListener('click', function () {
      view = b.dataset.view;
      document.querySelectorAll('[data-view]').forEach(function (x) { x.setAttribute('aria-selected', String(x === b)); });
      render();
    });
  });

  function drawControls() {
    $('controls').classList.toggle('hidden', view === 'home');
    if (view === 'home') return;
    var kind = view === 'person' ? 'person' : view === 'project' ? 'project' : null;
    if (kind) {
      var all = kind === 'person' ? S.people : S.projects;
      var sel = picked[kind];
      var label = !sel.length ? (kind === 'person' ? 'All people' : 'All projects')
        : sel.length === 1 ? sel[0] : sel.length + ' selected';
      $('pickerWrap').innerHTML = '<label>' + (kind === 'person' ? 'People' : 'Projects') + '</label>' +
        '<details class="picker"><summary>' + E(label) + '</summary><div class="opts">' +
        '<label><input type="checkbox" data-pick-all ' + (!sel.length ? 'checked' : '') + '> <strong>All</strong></label>' +
        all.map(function (v) {
          return '<label><input type="checkbox" data-pick="' + E(v) + '" ' + (sel.indexOf(v) !== -1 ? 'checked' : '') +
            '> ' + E(v) + '</label>';
        }).join('') + '</div></details>';
    } else {
      $('pickerWrap').innerHTML = '';
    }
    $('sectionBoxes').innerHTML = '<span class="muted">Show:</span> ' + SECTIONS[view].map(function (s) {
      return '<label class="chk"><input type="checkbox" data-sec="' + s.id + '" ' + (ticked[view][s.id] ? 'checked' : '') +
        '> ' + E(s.label) + '</label>';
    }).join('');
  }

  $('controls').addEventListener('change', function (ev) {
    var t = ev.target;
    if (t.dataset.sec) { ticked[view][t.dataset.sec] = t.checked; renderOutput(); return; }
    var kind = view === 'person' ? 'person' : 'project';
    if (t.hasAttribute('data-pick-all')) {
      picked[kind] = [];
    } else if (t.dataset.pick !== undefined) {
      var v = t.dataset.pick, a = picked[kind].slice(), i = a.indexOf(v);
      if (t.checked && i === -1) a.push(v);
      if (!t.checked && i !== -1) a.splice(i, 1);
      picked[kind] = a;
    } else return;
    var open = $('pickerWrap').querySelector('details').open;
    drawControls();
    $('pickerWrap').querySelector('details').open = open;
    renderOutput();
  });

  /* ------------------------------------------------------------------ */
  /* Rendering                                                           */
  /* ------------------------------------------------------------------ */
  function render() {
    if (!S.rows.length && !S.openings.length) return;
    drawControls();
    renderOutput();
  }

  function renderOutput() {
    tables = {};
    var r = range(), html = '';
    if (view === 'home') html = homeView();
    else {
      var secs = SECTIONS[view].filter(function (s) { return ticked[view][s.id]; });
      if (!secs.length) html = '<div class="card empty">Tick at least one section above.</div>';
      else html = secs.map(function (s) { return section(view, s, r); }).join('');
    }
    var who = view === 'person' ? (picked.person.length ? picked.person.join(', ') : 'All people')
      : view === 'project' ? (picked.project.length ? picked.project.join(', ') : 'All projects') : '';
    $('printHeading').textContent = { home: 'Home', person: 'Person report', project: 'Project report',
      period: 'Period report' }[view] + (who ? ' · ' + who : '') + (view !== 'home' ? ' · ' + rangeText(r) : '');
    $('output').innerHTML = html;
  }

  function card(key, title, body, opts) {
    opts = opts || {};
    var tools = '';
    if (opts.split) {
      tools += '<label class="inline">' + E(opts.splitLabel || 'Split by') + ' <select data-split="' + E(key) + '">' +
        '<option value="">' + (opts.noneLabel || 'None') + '</option>' +
        opts.split.map(function (d) {
          return '<option value="' + d + '"' + (splits[key] === d ? ' selected' : '') + '>' + DIMS[d] + '</option>';
        }).join('') + '</select></label>';
    }
    if (tables[key]) tools += '<button type="button" class="secondary small" data-csv="' + E(key) + '">Download CSV</button>';
    return '<section class="card report"><div class="card-head"><h2>' + E(title) + '</h2>' +
      '<div class="card-tools no-print">' + tools + '</div></div>' +
      (opts.hint ? '<p class="hint">' + opts.hint + '</p>' : '') + body + '</section>';
  }

  $('output').addEventListener('change', function (ev) {
    var k = ev.target.dataset.split;
    if (k !== undefined) { splits[k] = ev.target.value; renderOutput(); }
  });
  $('output').addEventListener('click', function (ev) {
    var k = ev.target.dataset.csv;
    if (k) downloadCsv(tables[k]);
    var go = ev.target.dataset.go;
    if (go) {
      ev.preventDefault();
      view = go; ticked.period.checks = true;
      document.querySelectorAll('[data-view]').forEach(function (x) { x.setAttribute('aria-selected', String(x.dataset.view === go)); });
      $('preset').value = 'all'; applyPreset();
      render();
    }
  });

  /* ---------- section dispatcher ---------- */
  function section(v, s, r) {
    var key = v + ':' + s.id;
    var base = S.rows.filter(function (x) { return inRange(x, r); });
    if (v === 'person' && picked.person.length) base = base.filter(function (x) { return picked.person.indexOf(x.person) !== -1; });
    if (v === 'project' && picked.project.length) base = base.filter(function (x) { return picked.project.indexOf(x.project) !== -1; });

    if (s.id.indexOf('by:') === 0) {
      var dim = s.id.slice(3);
      var opts = Object.keys(DIMS).filter(function (d) { return d !== dim; });
      var body = breakdown(key, s.label, base, dim, splits[key]);
      return card(key, s.label, body, { split: opts });
    }
    if (s.id === 'summary') {
      var ppl = picked.person.length ? picked.person : S.people;
      return card(key, 'Balance summary', statementTable(key, ppl, r), { hint: STATEMENT_HINT });
    }
    if (s.id === 'balances') return card(key, 'Balances of all persons', statementTable(key, S.people, r), { hint: STATEMENT_HINT });
    if (s.id === 'ledger') {
      var who = picked.person.length ? picked.person : S.people;
      var note = who.length > 3 ? '<p class="hint">Showing ' + who.length + ' ledgers. Pick fewer people above for a shorter page.</p>' : '';
      return note + who.map(function (p) { return card(key + ':' + slug(p), 'Ledger: ' + p, ledger(key + ':' + p, p, r)); }).join('');
    }
    if (s.id === 'entries') return card(key, s.label, entriesTable(key, base));
    if (s.id === 'projSummary') return card(key, 'Total spend', projectSummary(key, base));
    if (s.id === 'inout') return card(key, 'Money in and out', inOut(key, base, r));
    if (s.id === 'compare') {
      return card(key, 'Compared with previous period', compare(key, r, splits[key] || 'project'),
        { split: ['project', 'type', 'person', 'mode'], splitLabel: 'Compare by', noneLabel: 'Project' });
    }
    if (s.id === 'checks') return card(key, 'Entries to check', checksTable(key, base));
    return '';
  }

  /* ---------- breakdown table (with optional Split by) ---------- */
  function orderKeys(list, d) {
    var tot = {};
    list.forEach(function (x) { var k = dimVal(x, d); tot[k] = (tot[k] || 0) + x.expense; });
    var keys = Object.keys(tot);
    if (d === 'month') keys.sort();
    else keys.sort(function (a, b) { return tot[b] - tot[a]; });
    return { keys: keys, tot: tot };
  }

  function breakdown(key, title, list, dim, split) {
    var ex = list.filter(function (x) { return x.expense; });
    if (!ex.length) return '<div class="empty">No expenses in this selection.</div>';
    var R = orderKeys(ex, dim), total = sum(ex, 'expense');
    if (!split) {
      var max = Math.max.apply(null, R.keys.map(function (k) { return R.tot[k]; })) || 1;
      tables[key] = { title: title, head: [DIMS[dim], 'Expense', '% of total'],
        body: R.keys.map(function (k) { return [dimLabel(dim, k), R.tot[k], (R.tot[k] / total * 100).toFixed(1)]; }) };
      return '<div class="table-wrap"><table><thead><tr><th>' + DIMS[dim] + '</th><th class="barcol"></th><th class="num">Expense</th>' +
        '<th class="num">%</th></tr></thead><tbody>' +
        R.keys.map(function (k) {
          return '<tr><td>' + E(dimLabel(dim, k)) + '</td><td class="barcol"><span class="cellbar" style="width:' +
            Math.max(0, R.tot[k] / max * 100) + '%"></span></td><td class="num">' + M(R.tot[k]) + '</td><td class="num">' +
            (R.tot[k] / total * 100).toFixed(1) + '%</td></tr>';
        }).join('') +
        '<tr class="total"><td>Total</td><td></td><td class="num">' + M(total) + '</td><td class="num">100%</td></tr>' +
        '</tbody></table></div>';
    }
    var C = orderKeys(ex, split), cols = C.keys, other = false;
    if (split !== 'month' && cols.length > 12) { cols = cols.slice(0, 11); other = true; }
    var cell = {};
    ex.forEach(function (x) {
      var rk = dimVal(x, dim), ck = dimVal(x, split);
      if (cols.indexOf(ck) === -1) ck = '__other';
      cell[rk + '|' + ck] = (cell[rk + '|' + ck] || 0) + x.expense;
    });
    var colKeys = cols.concat(other ? ['__other'] : []);
    var colName = function (c) { return c === '__other' ? 'Other' : dimLabel(split, c); };
    var colTot = function (c) { return R.keys.reduce(function (s, rk) { return s + (cell[rk + '|' + c] || 0); }, 0); };
    tables[key] = { title: title + ' split by ' + DIMS[split], head: [DIMS[dim]].concat(colKeys.map(colName), ['Total']),
      body: R.keys.map(function (rk) {
        return [dimLabel(dim, rk)].concat(colKeys.map(function (c) { return cell[rk + '|' + c] || 0; }), [R.tot[rk]]);
      }) };
    return '<div class="table-wrap"><table class="matrix"><thead><tr><th>' + DIMS[dim] + '</th>' +
      colKeys.map(function (c) { return '<th class="num">' + E(colName(c)) + '</th>'; }).join('') +
      '<th class="num">Total</th></tr></thead><tbody>' +
      R.keys.map(function (rk) {
        return '<tr><td>' + E(dimLabel(dim, rk)) + '</td>' + colKeys.map(function (c) {
          var v = cell[rk + '|' + c]; return '<td class="num">' + (v ? M(v) : '-') + '</td>';
        }).join('') + '<td class="num"><strong>' + M(R.tot[rk]) + '</strong></td></tr>';
      }).join('') +
      '<tr class="total"><td>Total</td>' + colKeys.map(function (c) { return '<td class="num">' + M(colTot(c)) + '</td>'; }).join('') +
      '<td class="num">' + M(total) + '</td></tr></tbody></table></div>';
  }

  /* ---------- person-wise statement (automatic opening balance) ---------- */
  var STATEMENT_HINT = 'Opening balance on the From date is worked out from every earlier entry plus the starting ' +
    'balance in the "Dash People" tab. Covers all projects.';

  function statement(people, r) {
    var before = function (d) { return r.from && d < r.from; };
    var within = function (d) { return !before(d) && (!r.to || d <= r.to); };
    return people.map(function (n) {
      var open = 0, start = 0, c = 0, sp = 0, startDates = [];
      S.openings.forEach(function (o) {
        if (o.person !== n) return;
        if (!r.from ? !o.date : before(o.date)) open += o.amount;
        else if (within(o.date)) { start += o.amount; startDates.push(o.date); }
      });
      S.rows.forEach(function (x) {
        if (x.person !== n || !counted(x)) return;
        if (before(x.date)) open += x.credit - x.expense;
        else if (within(x.date)) { c += x.credit; sp += x.expense; }
      });
      return { name: n, opening: open, start: start, startDates: startDates, credit: c, spent: sp, closing: open + start + c - sp };
    });
  }

  function statementTable(key, people, r) {
    var bal = statement(people, r).sort(function (a, b) { return b.closing - a.closing; });
    var hasStart = bal.some(function (b) { return b.start; });
    var oh = 'Opening on ' + (r.from ? fmtDate(r.from) : 'first entry'), ch = 'Closing on ' + (r.to ? fmtDate(r.to) : 'today');
    tables[key] = { title: 'Balance statement ' + rangeText(r),
      head: ['Person', oh].concat(hasStart ? ['Starting balance added'] : [], ['Credit received', 'Spent', ch]),
      body: bal.map(function (b) {
        return [b.name, b.opening].concat(hasStart ? [b.start] : [], [b.credit, b.spent, b.closing]);
      }) };
    var T = function (k) { return sum(bal, k); };
    return '<div class="table-wrap"><table><thead><tr><th>Person</th><th class="num">' + E(oh) + '</th>' +
      (hasStart ? '<th class="num">Starting balance added</th>' : '') +
      '<th class="num">Credit received</th><th class="num">Spent</th><th class="num">' + E(ch) + '</th></tr></thead><tbody>' +
      bal.map(function (b) {
        return '<tr><td>' + E(b.name) + '</td><td class="' + cls(b.opening) + '">' + M(b.opening) + '</td>' +
          (hasStart ? '<td class="' + cls(b.start) + '">' + (b.start ? M(b.start) + '<div class="hint">on ' +
            E(b.startDates.map(fmtDate).join(', ')) + '</div>' : '-') + '</td>' : '') +
          '<td class="num">' + M(b.credit) + '</td><td class="num">' + M(b.spent) + '</td><td class="' + cls(b.closing) +
          '"><strong>' + M(b.closing) + '</strong></td></tr>';
      }).join('') +
      (bal.length > 1 ? '<tr class="total"><td>Total</td><td class="' + cls(T('opening')) + '">' + M(T('opening')) + '</td>' +
        (hasStart ? '<td class="num">' + M(T('start')) + '</td>' : '') + '<td class="num">' + M(T('credit')) +
        '</td><td class="num">' + M(T('spent')) + '</td><td class="' + cls(T('closing')) + '">' + M(T('closing')) + '</td></tr>' : '') +
      '</tbody></table></div>';
  }

  /* ---------- ledger for one person ---------- */
  function fileLinks(x) {
    return (x.files || []).map(function (u, i) {
      return ' <a href="' + E(u) + '" target="_blank" rel="noopener">bill' + (x.files.length > 1 ? ' ' + (i + 1) : '') + '</a>';
    }).join('');
  }

  function ledger(key, who, r) {
    var events = S.openings.filter(function (o) { return o.person === who; }).map(function (o) {
      return { opening: true, date: o.date, time: (o.date || '0000-00-00') + ' 00:00', amount: o.amount };
    }).concat(S.rows.filter(function (x) { return x.person === who; }))
      .sort(function (a, b) {
        if (a.time !== b.time) return a.time < b.time ? -1 : 1;
        return (b.opening ? 1 : 0) - (a.opening ? 1 : 0);
      });
    var bal = 0, carried = null, html = [], csv = [];
    events.forEach(function (x) {
      if (r.to && x.date && x.date > r.to) return;
      var show = x.opening ? (x.date ? inRange(x, r) : !r.from) : inRange(x, r);
      var before = bal;
      if (x.opening) {
        bal += x.amount;
        if (!show) return;
        if (carried === null) carried = before;
        html.push('<tr class="total"><td>' + E(fmtDate(x.date)) + '</td><td colspan="6">Starting balance</td><td class="' +
          cls(bal) + '">' + M(bal) + '</td></tr>');
        csv.push([x.date, 'Starting balance', '', '', '', '', '', bal]);
        return;
      }
      var c = counted(x);
      if (c) bal += x.credit - x.expense;
      if (!show) return;
      if (carried === null) carried = before;
      html.push('<tr' + (c ? '' : ' class="muted"') + '><td>' + E(fmtDate(x.date)) + '</td><td>' + E(x.project) + '</td><td>' +
        E(x.type) + '</td><td>' + E(x.party) + (x.purpose ? ' · ' + E(x.purpose) : '') + fileLinks(x) + '</td><td>' + E(x.mode) +
        '</td><td class="num">' + (x.credit ? M(x.credit) : '') + '</td><td class="num">' + (x.expense ? M(x.expense) : '') +
        '</td><td class="' + (c ? cls(bal) : 'num') + '">' + (c ? M(bal) : '<span class="hint">before starting balance date</span>') + '</td></tr>');
      csv.push([x.date, x.project, x.type, x.party + (x.purpose ? ' - ' + x.purpose : ''), x.mode, x.credit, x.expense, c ? bal : 'not counted']);
    });
    if (carried === null) carried = bal;
    var open = '<tr class="total"><td>' + E(r.from ? fmtDate(r.from) : '') + '</td><td colspan="6">Opening balance' +
      (r.from ? ' on ' + E(fmtDate(r.from)) + ' <span class="hint">(from all earlier entries)</span>' : '') +
      '</td><td class="' + cls(carried) + '">' + M(carried) + '</td></tr>';
    tables[key] = { title: 'Ledger ' + who + ' ' + rangeText(r),
      head: ['Date', 'Project', 'Type', 'Paid to / for', 'Mode', 'Credit', 'Expense', 'Balance'],
      body: [[r.from, 'Opening balance', '', '', '', '', '', carried]].concat(csv, [[r.to || today(), 'Closing balance', '', '', '', '', '', bal]]) };
    return '<div class="card-tools no-print" style="justify-content:flex-end;margin-top:-8px"><button type="button" class="secondary small" data-csv="' +
      E(key) + '">Download CSV</button></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Project</th><th>Type</th>' +
      '<th>Paid to / for</th><th>Mode</th><th class="num">Credit</th><th class="num">Expense</th><th class="num">Balance</th></tr></thead><tbody>' +
      open + (html.length ? html.join('') : '<tr><td colspan="8" class="empty">No entries in these dates.</td></tr>') +
      '<tr class="total"><td>' + E(r.to ? fmtDate(r.to) : '') + '</td><td colspan="6">Closing balance' + (r.to ? ' on ' + E(fmtDate(r.to)) : '') +
      '</td><td class="' + cls(bal) + '">' + M(bal) + '</td></tr></tbody></table></div>';
  }

  /* ---------- entries list ---------- */
  function entriesTable(key, list) {
    var sorted = list.slice().sort(function (a, b) { return a.time < b.time ? 1 : -1; });
    tables[key] = { title: 'Entries', head: ['Row', 'Date & time', 'Person', 'Project', 'Type', 'Paid to', 'Purpose', 'Mode', 'Credit', 'Expense', 'Bills'],
      body: sorted.map(function (x) { return [x.row, x.time, x.person, x.project, x.type, x.party, x.purpose, x.mode, x.credit, x.expense, (x.files || []).join(' ')]; }) };
    if (!sorted.length) return '<div class="empty">No entries in this selection.</div>';
    var shown = sorted.slice(0, 300);
    return '<div class="table-wrap"><table><thead><tr><th>Date</th><th>Person</th><th>Project</th><th>Type</th><th>Paid to / for</th>' +
      '<th>Mode</th><th class="num">Credit</th><th class="num">Expense</th></tr></thead><tbody>' +
      shown.map(function (x) {
        return '<tr><td>' + E(fmtDate(x.date)) + '</td><td>' + E(x.person) + '</td><td>' + E(x.project) + '</td><td>' + E(x.type) +
          '</td><td>' + E(x.party) + (x.purpose ? ' · ' + E(x.purpose) : '') + fileLinks(x) + '</td><td>' + E(x.mode) +
          '</td><td class="num">' + (x.credit ? M(x.credit) : '') + '</td><td class="num">' + (x.expense ? M(x.expense) : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      (sorted.length > shown.length ? '<p class="hint">Showing the latest 300 of ' + sorted.length.toLocaleString() +
        '. Download CSV for all of them.</p>' : '');
  }

  /* ---------- project summary ---------- */
  function projectSummary(key, list) {
    var projs = picked.project.length ? picked.project : orderKeys(list.filter(function (x) { return x.expense; }), 'project').keys;
    var rows = projs.map(function (p) {
      var mine = list.filter(function (x) { return x.project === p; });
      var dates = mine.map(f('date')).sort();
      return { p: p, spent: sum(mine, 'expense'), credit: sum(mine, 'credit'), n: mine.length,
               people: uniq(mine.map(f('person'))).length, first: dates[0] || '', last: dates[dates.length - 1] || '' };
    });
    tables[key] = { title: 'Project total spend', head: ['Project', 'Spent', 'Credit tagged to project', 'Entries', 'People', 'First entry', 'Last entry'],
      body: rows.map(function (x) { return [x.p, x.spent, x.credit, x.n, x.people, x.first, x.last]; }) };
    if (!rows.length) return '<div class="empty">No entries in this selection.</div>';
    return '<div class="table-wrap"><table><thead><tr><th>Project</th><th class="num">Spent</th><th class="num">Credit tagged to project</th>' +
      '<th class="num">Entries</th><th class="num">People</th><th>First entry</th><th>Last entry</th></tr></thead><tbody>' +
      rows.map(function (x) {
        return '<tr><td>' + E(x.p) + '</td><td class="num"><strong>' + M(x.spent) + '</strong></td><td class="num">' + M(x.credit) +
          '</td><td class="num">' + x.n + '</td><td class="num">' + x.people + '</td><td>' + E(fmtDate(x.first)) + '</td><td>' +
          E(fmtDate(x.last)) + '</td></tr>';
      }).join('') +
      (rows.length > 1 ? '<tr class="total"><td>Total</td><td class="num">' + M(sum(rows, 'spent')) + '</td><td class="num">' +
        M(sum(rows, 'credit')) + '</td><td class="num">' + sum(rows, 'n') + '</td><td></td><td></td><td></td></tr>' : '') +
      '</tbody></table></div><p class="hint">"Credit tagged to project" is credit entries where the form named this project. ' +
      'Money given for general use is often tagged "ALL".</p>';
  }

  /* ---------- period: money in and out ---------- */
  function inOut(key, list, r) {
    var bal = statement(S.people, r);
    var modes = uniq(list.map(f('mode')));
    var lines = [
      ['Money with people at the start (' + (r.from ? fmtDate(r.from) : 'first entry') + ')', sum(bal, 'opening')]
    ].concat(sum(bal, 'start') ? [['Starting balances entered within these dates', sum(bal, 'start')]] : [], [
      ['Credit given to people', sum(list, 'credit')],
      ['Expenses', -sum(list, 'expense')],
      ['Money with people at the end (' + (r.to ? fmtDate(r.to) : 'today') + ')', sum(bal, 'closing')]
    ]);
    var byMode = modes.map(function (m) {
      var mine = list.filter(function (x) { return x.mode === m; });
      return [m, sum(mine, 'credit'), sum(mine, 'expense'), mine.length];
    });
    tables[key] = { title: 'Money in and out ' + rangeText(r), head: ['Item', 'Amount'], body: lines.concat([['', ''], ['Payment mode', 'Credit / Expense / Entries']],
      byMode.map(function (b) { return [b[0], b[1] + ' / ' + b[2] + ' / ' + b[3]]; })) };
    var active = uniq(list.map(f('person'))).length, projs = uniq(list.filter(function (x) { return x.expense; }).map(f('project'))).length;
    return '<div class="tiles">' +
      tile('Credit given', M(sum(list, 'credit'))) + tile('Expenses', M(sum(list, 'expense'))) +
      tile('Net change in money with people', M(sum(list, 'credit') - sum(list, 'expense'))) +
      tile('Entries', list.length.toLocaleString(), active + ' people · ' + projs + ' projects') + '</div>' +
      '<div class="grid-2"><div class="table-wrap"><table><tbody>' +
      lines.map(function (l, i) {
        return '<tr' + (i === 0 || i === lines.length - 1 ? ' class="total"' : '') + '><td>' + E(l[0]) + '</td><td class="' + cls(l[1]) + '">' + M(l[1]) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<div class="table-wrap"><table><thead><tr><th>Payment mode</th><th class="num">Credit</th><th class="num">Expense</th><th class="num">Entries</th></tr></thead><tbody>' +
      byMode.map(function (b) {
        return '<tr><td>' + E(b[0]) + '</td><td class="num">' + M(b[1]) + '</td><td class="num">' + M(b[2]) + '</td><td class="num">' + b[3] + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';
  }

  function tile(label, value, sub) {
    return '<div class="tile"><div class="label">' + E(label) + '</div><div class="value">' + value + '</div>' +
      (sub ? '<div class="hint">' + E(sub) + '</div>' : '') + '</div>';
  }

  /* ---------- period: compared with previous period ---------- */
  function compare(key, r, dim) {
    if (!r.from || !r.to) return '<div class="empty">Pick a From and To date (for example "This month") to compare with the period before it.</div>';
    var a = new Date(r.from + 'T00:00:00'), b = new Date(r.to + 'T00:00:00');
    var days = Math.round((b - a) / 864e5) + 1;
    var isMonth = a.getDate() === 1 && new Date(b.getTime() + 864e5).getDate() === 1;
    var pFrom, pTo;
    if (isMonth) {                                     // whole months: compare with the same number of months before
      var months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() + 1;
      pFrom = iso(new Date(a.getFullYear(), a.getMonth() - months, 1));
      pTo = iso(new Date(a.getFullYear(), a.getMonth(), 0));
    } else {
      pFrom = iso(new Date(a.getTime() - days * 864e5)); pTo = iso(new Date(a.getTime() - 864e5));
    }
    var P = { from: pFrom, to: pTo };
    var cur = S.rows.filter(function (x) { return inRange(x, r) && x.expense; });
    var prev = S.rows.filter(function (x) { return inRange(x, P) && x.expense; });
    var tot = function (list) { var m = {}; list.forEach(function (x) { var k = dimVal(x, dim); m[k] = (m[k] || 0) + x.expense; }); return m; };
    var tc = tot(cur), tp = tot(prev);
    var keys = uniq(Object.keys(tc).concat(Object.keys(tp))).sort(function (x, y) { return (tc[y] || 0) - (tc[x] || 0); });
    var rows = keys.map(function (k) { var c = tc[k] || 0, p = tp[k] || 0; return [dimLabel(dim, k), c, p, c - p, p ? (c - p) / p * 100 : null]; });
    var C = sum(cur, 'expense'), Pv = sum(prev, 'expense');
    tables[key] = { title: 'Spend ' + rangeText(r) + ' vs ' + rangeText(P), head: [DIMS[dim], 'This period', 'Previous period', 'Change', 'Change %'],
      body: rows.map(function (x) { return [x[0], x[1], x[2], x[3], x[4] === null ? '' : x[4].toFixed(1)]; }) };
    var pct = function (v) { return v === null ? 'new' : (v > 0 ? '+' : '') + v.toFixed(0) + '%'; };
    return '<p class="hint">This period: ' + E(rangeText(r)) + '. Previous period: ' + E(rangeText(P)) + '.</p>' +
      '<div class="table-wrap"><table><thead><tr><th>' + DIMS[dim] + '</th><th class="num">This period</th><th class="num">Previous</th>' +
      '<th class="num">Change</th><th class="num">%</th></tr></thead><tbody>' +
      rows.map(function (x) {
        return '<tr><td>' + E(x[0]) + '</td><td class="num">' + M(x[1]) + '</td><td class="num">' + M(x[2]) + '</td><td class="num">' +
          (x[3] > 0 ? '+' : '') + M(x[3]) + '</td><td class="num">' + pct(x[4]) + '</td></tr>';
      }).join('') +
      '<tr class="total"><td>Total</td><td class="num">' + M(C) + '</td><td class="num">' + M(Pv) + '</td><td class="num">' +
      (C - Pv > 0 ? '+' : '') + M(C - Pv) + '</td><td class="num">' + pct(Pv ? (C - Pv) / Pv * 100 : null) + '</td></tr></tbody></table></div>';
  }

  /* ---------- data checks ---------- */
  function problems(r) {
    var p = [], isCreditType = /credit/i.test(r.type);
    if (r.expense < 0) p.push('Negative expense amount');
    if (Math.abs(r.expense * 100 - Math.round(r.expense * 100)) > 1e-6) p.push('Expense has many decimals (cells may have been dragged)');
    if (r.credit > 0 && r.expense > 0) p.push('Both credit and expense filled');
    if (!r.credit && !r.expense) p.push('No amount');
    if (isCreditType && !r.credit) p.push('Credit type but no credit amount');
    if (!isCreditType && r.credit > 0) p.push('Credit amount on a non-credit type');
    if (S.typeCount[r.type] < 3) p.push('Unusual type: "' + r.type + '"');
    if (r.mode === '(blank)') p.push('No payment mode');
    return p;
  }
  function badList(list) {
    return S.openings.filter(function (o) { return o.problem; }).map(function (o) {
      return { x: { row: 'Dash People', date: '', person: o.person, project: '', type: 'Starting balance', credit: 0, expense: 0 }, p: [o.problem] };
    }).concat(list.map(function (x) { return { x: x, p: problems(x) }; }).filter(function (b) { return b.p.length; }));
  }
  function checksTable(key, list, limit) {
    var bad = badList(list);
    tables[key] = { title: 'Entries to check', head: ['Row', 'Date', 'Person', 'Project', 'Type', 'Credit', 'Expense', 'Problem'],
      body: bad.map(function (b) { var x = b.x; return [x.row, x.date, x.person, x.project, x.type, x.credit, x.expense, b.p.join('; ')]; }) };
    if (!bad.length) return '<div class="empty">Nothing to check in this selection.</div>';
    var shown = limit ? bad.slice(0, limit) : bad;
    return '<p class="hint">Row numbers are rows in the "Form Responses 1" tab. Fix them in the Google Sheet, then click Refresh.</p>' +
      '<div class="table-wrap"><table><thead><tr><th>Row</th><th>Date</th><th>Person</th><th>Project</th><th>Type</th>' +
      '<th class="num">Credit</th><th class="num">Expense</th><th>Problem</th></tr></thead><tbody>' +
      shown.map(function (b) {
        var x = b.x;
        return '<tr><td>' + x.row + '</td><td>' + E(fmtDate(x.date)) + '</td><td>' + E(x.person) + '</td><td>' + E(x.project) +
          '</td><td>' + E(x.type) + '</td><td class="num">' + (x.credit ? M(x.credit) : '') + '</td><td class="num">' +
          (x.expense ? E(x.expense.toLocaleString(API.cfg.LOCALE, { maximumFractionDigits: 4 })) : '') + '</td><td>' +
          b.p.map(function (t) { return '<span class="flag">' + E(t) + '</span>'; }).join(' ') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      (shown.length < bad.length ? '<p><a href="#" data-go="period">See all ' + bad.length.toLocaleString() + ' entries to check</a></p>' : '');
  }

  /* ---------- home ---------- */
  function homeView() {
    var t = today(), now = new Date();
    var m = { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: t };
    var thisMonth = S.rows.filter(function (x) { return inRange(x, m); });
    var bal = statement(S.people, { from: '', to: t }).sort(function (a, b) { return b.closing - a.closing; });
    var bad = badList(S.rows);
    var html = '<div class="tiles">' +
      tile('Money with people today', M(sum(bal, 'closing')), bal.filter(function (b) { return b.closing < 0; }).length + ' people have spent more than they received') +
      tile('Spent this month', M(sum(thisMonth, 'expense')), monthName(t.slice(0, 7))) +
      tile('Credit given this month', M(sum(thisMonth, 'credit'))) +
      tile('Entries to check', bad.length.toLocaleString(), bad.length ? 'see the list below' : 'all clear') + '</div>';
    var top = orderKeys(thisMonth.filter(function (x) { return x.expense; }), 'project');
    var max = top.keys.length ? top.tot[top.keys[0]] : 1;
    html += '<div class="grid-2">' + card('home:top', 'Top projects this month',
      top.keys.length ? '<div class="bars">' + top.keys.slice(0, 6).map(function (k) {
        return '<div class="bar-row" title="' + E(k) + ': ' + M(top.tot[k]) + '"><span class="name">' + E(k) + '</span>' +
          '<span class="bar-track"><span class="bar-fill" style="display:block;width:' + Math.max(0, top.tot[k] / max * 100) + '%"></span></span>' +
          '<span class="val">' + M(top.tot[k]) + '</span></div>';
      }).join('') + '</div>' : '<div class="empty">No expenses yet this month.</div>');
    html += card('home:bal', 'Money with each person today', '<div class="table-wrap"><table><tbody>' +
      bal.map(function (b) {
        return '<tr><td>' + E(b.name) + '</td><td class="' + cls(b.closing) + '"><strong>' + M(b.closing) + '</strong></td></tr>';
      }).join('') + '</tbody></table></div>') + '</div>';
    html += card('period:checks', 'Entries to check', checksTable('period:checks', S.rows, 10));
    return html;
  }

  /* ---------- CSV ---------- */
  function downloadCsv(t) {
    if (!t) return;
    var q = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    var lines = [t.head.map(q).join(',')].concat(t.body.map(function (r) { return r.map(q).join(','); }));
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = slug(t.title).toLowerCase().replace(/^-|-$/g, '') + '.csv';
    a.click();
  }

  if (API.loggedIn()) start();
})();
