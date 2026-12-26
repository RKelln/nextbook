'use strict';
// The matchmaker screens (D48, D51, D52): the first visit, the home screen, each way of finding a book, the book page,
// and asking your own AI. core/shell.js owns the page, the router and the shelf; it calls `draw` with what it lends.
//
//   #home                 How do you want to find it?
//   #start                name three books you have read
//   #pick  #blind  #pair  #path  #short  #never  #argue  #deep     the matchmakers
//   #ask   #ask/<id>      ask your own AI, about the short list or about one book
//   #book/<id>            one book, and why
//
// Only #book and #ask carry an id, so a blind date never puts its book in the address. What this file remembers is one
// record per shelf in this browser: the AI's notes, the books passed on, and what was last asked. The shelf stays in
// core/store.js. The arithmetic is in core/match.js and core/friend.js, and the two requests are in core/net.js.
(function (window) {
  var Nextbook = window.Nextbook = window.Nextbook || {};
  var ROUTES = ['home', 'start', 'pick', 'blind', 'pair', 'path', 'short', 'never', 'argue', 'deep', 'ask', 'book'];
  var KEY = 'nextbook-finder-v1:';
  var ENOUGH = 3, SIX = 6, ROUNDS = 5;

  var ui = null;                 // what the shell lends: store, render, go...
  var h = null;
  var mem = {};                  // the record, for a browser that would not keep it
  var visit = blank();           // this visit only
  function blank() {
    return { query: '', from: 'home', sets: {}, mine: { q: '', all: {} }, time: 'weekend', place: '', argue: { from: 0, turn: 0 }, deep: { topic: '', ids: [], more: false }, games: 0, turn: 0, open: false, pair: null, goal: '', goalQuery: '', loved: '',
      ask: { question: '', spoil: false, leave: {}, answer: '', dropped: [], error: '', copied: false }, found: null };
  }

  function t(key, vars) { return Nextbook.t(key, vars); }
  function isObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
  function list(v) { return Array.isArray(v) ? v : []; }
  function facets() { return ui.pool().facets || {}; }

  // ---- What is remembered ----------------------------------------------------------------------
  function record() {
    var key = KEY + ui.store().which(), raw = null;
    try { raw = JSON.parse(window.localStorage.getItem(key)); } catch (e) { raw = null; }
    if (!isObj(raw)) raw = isObj(mem[key]) ? mem[key] : {};
    return { notes: isObj(raw.notes) ? raw.notes : {}, picks: list(raw.picks), passed: list(raw.passed),
      asked: isObj(raw.asked) ? raw.asked : null, view: raw.view === 'list' ? 'list' : 'covers' };
  }
  function keep(change) {
    var key = KEY + ui.store().which(), rec = record();
    change(rec);
    mem[key] = rec;
    try { window.localStorage.setItem(key, JSON.stringify(rec)); } catch (e) { /* this visit only */ }
  }
  function noteFor(work) {
    var notes = record().notes;
    var n = work && Object.prototype.hasOwnProperty.call(notes, work.id) ? notes[work.id] : null;
    return isObj(n) && (typeof n.like === 'string' || typeof n.why === 'string') ? n : null;
  }

  // ---- The shelf, as the matchmakers read it -----------------------------------------------------
  // A book from the wider search is not in the list, so the entry carries what came back with it.
  function entries() {
    return ui.store().shelf().map(function (e) {
      e.work = ui.workFor(e) || (isObj(e.book) ? e.book : null);
      return e;
    });
  }
  function known(all) {
    return all.filter(function (e) { return e.rating || e.state === 'read' || e.state === 'reading' || e.state === 'stopped'; });
  }
  // The best matches, from the whole list or from the part of it that `only` lets through.
  function shortlist(all, only, n) {
    var passed = record().passed, pool = ui.pool();
    return Nextbook.friend.shortlist(all, only ? { works: pool.works.filter(only), facets: pool.facets } : pool, { n: n }).filter(function (w) { return passed.indexOf(w.id) === -1; });
  }
  function entryFor(work) {
    return ui.entryOf(work) || entries().filter(function (e) { return e.key === work.id || e.work && e.work.id === work.id; })[0] || null;
  }
  // A book typed by hand has a title and no more. Its key stands in for an id, so it has a page like any other.
  function bare(e) {
    return { id: e.key, groupKey: null, title: e.title, author: e.author || '', authorKey: '', year: null, series: [], formats: [], facets: [], contentType: '', audience: 'ADULT' };
  }

  // "I've read it", in one press: what they thought, or that they would read it again (D53). Gives back the way to undo.
  function tellRead(work, what) {
    var before = ui.store().shelf(), old = entryFor(work);
    var rating = what !== 'again' ? what : old && (old.rating === 'loved' || old.rating === 'liked') ? old.rating : 'loved';
    add(work, 'read', rating);
    ui.store().setAgain(entryFor(work).key, what === 'again', ui.now());
    return function () { ui.store().replace(before); };
  }
  function thanks(work, what, undo) {
    ui.say(t(what === 'again' ? 'fToldAgain' : what === 'loved' ? 'fToldLoved' : what === 'liked' ? 'fToldLiked' : 'fToldNot', { title: work.title }), undo);
  }
  function readRow(test, work, run) {
    return h('div', { class: 'nb-f-read' }, h('span', { class: 'nb-f-by' }, t('fReadAsk')),
      h('div', { class: 'nb-rate nb-rate-small', role: 'group', 'aria-label': t('fReadLabel', { title: work.title }) },
        [['loved', 'fLoved'], ['liked', 'fLiked'], ['not-for-me', 'fNot'], ['again', 'fAgainChip']].map(function (r) {
          return h('button', { type: 'button', class: 'nb-rate-chip', 'data-test': test + '-' + r[0], on: { click: function () { run(r[0]); } } }, t(r[1]));
        })));
  }
  function byId(id) {
    var pool = ui.pool();
    if (pool.byId && pool.byId[id]) return pool.byId[id];
    var hit = entries().filter(function (e) { return e.key === id || e.work && e.work.id === id; })[0];
    return hit ? hit.work || bare(hit) : null;
  }

  function add(work, state, rating) {
    var entry = ui.bookFromWork(work);
    if (!ui.pool().byId[work.id]) {
      entry.key = 't:' + Nextbook.norm(work.title) + '|' + Nextbook.norm(work.author);
      entry.id = null; entry.groupKey = null; entry.book = work;
    }
    var old = ui.entryOf(work) || ui.store().shelf().filter(function (e) { return e.key === entry.key; })[0];
    if (old) {
      if (state) ui.store().setState(old.key, state, ui.now());
      if (rating) ui.store().setRating(old.key, rating, ui.now());
      return;
    }
    entry.state = state; entry.rating = rating || null;
    ui.store().add(entry);
  }

  // ---- Small parts -------------------------------------------------------------------------------
  function p(text, cls, attrs) { return ui.p(text, cls, attrs); }
  function button(test, label, run, cls) { return ui.button(test, label, run, cls); }
  function link(test, label, run) { return button(test, label, run, 'nb-textlink'); }
  function goBook(work) {
    visit.from = here;
    ui.go('book/' + encodeURIComponent(work.id));
  }

  // The cover, or the title set in type. The colour comes from the title, so a book keeps its own.
  function cover(work, cls) {
    var name = String(work.title || ''), sum = 0;
    for (var i = 0; i < name.length; i++) sum = (sum * 31 + name.charCodeAt(i)) % 9973;
    var box = h('span', { class: 'nb-cover ' + (cls || ''), 'data-tone': String(sum % 6), 'aria-hidden': 'true' });
    box.appendChild(h('span', { class: 'nb-cover-title' }, name));
    box.appendChild(h('span', { class: 'nb-cover-author' }, String(work.author || '')));
    // The picture lies over the type, so there is a title to read while it comes, and if it never does.
    var img = Nextbook.net && Nextbook.net.books ? Nextbook.net.books.cover(work.cover, function () { if (img.parentNode) img.parentNode.removeChild(img); }) : null;
    if (img) {
      // A recording's cover is square. It is shown whole, on the book's own colour, instead of with its sides cut off.
      img.addEventListener('load', function () { if (img.naturalWidth > img.naturalHeight * 0.85) box.setAttribute('data-square', 'yes'); });
      box.appendChild(img);
    }
    return box;
  }
  function wrapped(cls) {
    return h('span', { class: 'nb-cover nb-wrapped ' + (cls || ''), 'aria-hidden': 'true' });
  }
  function coverButton(work, test, cls) {
    return h('button', { type: 'button', class: 'nb-cover-button', 'data-test': test, 'aria-label': t('fAbout', { title: work.title }),
      on: { click: function () { goBook(work); } } }, cover(work, cls));
  }

  function ratings(test, current, choose, words, all) {
    var row = h('div', { class: 'nb-rate', role: 'group', 'aria-label': words });
    [['loved', 'fLoved'], ['liked', 'fLiked']].concat(all ? [['ok', 'fOk']] : [], [['not-for-me', 'fNot']]).forEach(function (r) {
      row.appendChild(h('button', { type: 'button', class: 'nb-rate-chip', 'data-test': test + '-' + r[0],
        'aria-pressed': current === undefined ? null : current === r[0] ? 'true' : 'false',
        on: { click: function () { choose(r[0]); } } }, t(r[1])));
    });
    return row;
  }

  function screen(name, title, back) {
    var sec = h('section', { class: 'nb-screen nb-f nb-f-' + name, 'data-screen': name });
    if (back) sec.appendChild(button('f-back', '\u2190 ' + back[0], function () { ui.go(back[1]); }, 'nb-textlink nb-back'));
    if (title) sec.appendChild(h('h2', { class: 'nb-f-title', tabindex: '-1', id: 'nb-f-title' }, title));
    return sec;
  }
  var HOME = function () { return [t('fAll'), 'home']; };

  // Nothing to go on yet: say what is missing, and offer the one thing that helps.
  function needBooks(sec, words) {
    sec.appendChild(p(t(words || 'fNeedBooks'), 'nb-f-lead', { 'data-test': 'f-need' }));
    sec.appendChild(button('f-need-add', t('fAddBooks'), function () { ui.go('start'); }));
    return sec;
  }

  function reasonFor(work, all) {
    var note = noteFor(work);
    if (note && note.why) return { ai: true, title: note.from, text: note.why };
    var plain = Nextbook.match.because(work, all, facets());
    return plain ? { ai: false, title: plain.entry.title, loved: plain.entry.rating === 'loved', liked: plain.entry.rating === 'liked', text: plain.text } : null;
  }
  function becauseHead(why, all) {
    var e = why.title ? all.filter(function (x) { return Nextbook.norm(x.title) === Nextbook.norm(why.title); })[0] : null;
    if (!e) return t('fWhyYou');
    return t(e.rating === 'loved' ? 'fBecauseLoved' : e.rating === 'liked' ? 'fBecauseLiked' :
      e.rating === 'not-for-me' ? 'fBecauseNot' : 'fBecauseRead', { title: e.title });
  }
  function facts(work) {
    var bits = [];
    if (work.pages) bits.push(t('fPages', { n: work.pages }));
    var pace = list(work.facets).filter(function (f) { return String(f).indexOf('pace:') === 0; })[0];
    if (pace) bits.push(t('fPace', { pace: pace.slice(5) }));
    if (work.year) bits.push(String(work.year));
    return bits.join(', ');
  }

  // ---- The first visit ---------------------------------------------------------------------------
  function startView() {
    var all = entries(), have = known(all);
    if (have.length < ENOUGH) visit.starting = true;
    var first = visit.starting;
    var sec = first ? screen('start', t('fStartHead')) : screen('start', t('fAddHead'), [t('fMine'), 'shelf']);
    sec.appendChild(p(t(first ? 'fStartLead' : 'fAddLead'), 'nb-f-lead'));
    var results = h('div', { class: 'nb-f-results', 'data-test': 'start-results' });
    var input = h('input', { id: 'nb-start-q', class: 'nb-input nb-f-input', type: 'search', autocomplete: 'off', 'data-test': 'start-search',
      placeholder: t('fStartHint'), value: visit.query,
      on: { input: function (ev) { visit.query = String(ev.target.value || ''); visit.found = null; drawResults(results); } } });
    sec.appendChild(h('form', { class: 'nb-f-search', role: 'search', on: { submit: function (ev) {
      ev.preventDefault();
      if (visit.query.trim() && booksOn()) wider(results);
    } } }, h('label', { class: 'nb-f-label', 'for': 'nb-start-q' }, t('fStartLabel')), input));
    sec.appendChild(results);
    drawResults(results);

    // On the first visit the books named so far are listed. Later there may be hundreds, and they have their own screen.
    if (first && have.length) {
      var ul = h('ul', { class: 'nb-f-named', 'data-test': 'start-list' });
      have.forEach(function (e, i) {
        ul.appendChild(h('li', { class: 'nb-f-row' }, cover(e.work || e, 'nb-cover-s'),
          h('div', { class: 'nb-f-rowbody' }, h('div', { class: 'nb-f-rowhead' }, h('strong', e.title),
            h('button', { type: 'button', class: 'nb-textlink', 'data-test': 'start-remove-' + (i + 1), 'aria-label': t('fRemoveOne', { title: e.title }),
              on: { click: function () { ui.store().remove(e.key); ui.render(); } } }, t('fRemove'))),
            ratings('start-rate-' + (i + 1), e.rating, function (r) { ui.store().setRating(e.key, r, ui.now()); ui.render(); }, t('fRateLabel', { title: e.title })))));
      });
      sec.appendChild(ul);
    }
    var left = ENOUGH - have.length;
    var foot = h('div', { class: 'nb-f-foot' });
    if (left > 0) foot.appendChild(p(t(left === ENOUGH ? 'fStartNone' : left === 1 ? 'fStartOne' : 'fStartMore', { n: left }), 'nb-f-count', { 'data-test': 'start-count', role: 'status' }));
    else if (first) foot.appendChild(button('start-go', t('fStartGo'), function () { visit.query = ''; visit.found = null; visit.starting = false; visit.sets = {}; ui.go('home'); ui.top(); ui.focusId('nb-f-title'); }, 'nb-button nb-button-big'));
    if (Nextbook.net.books.available()) {
      foot.appendChild(h('p', { class: 'nb-hint', 'data-test': 'start-notice' }, t(booksOn() ? 'fNoticeOn' : 'fNoticeOff') + ' ',
        link('start-books', t(booksOn() ? 'fNoticeStop' : 'fNoticeUse'), function () {
          Nextbook.net.books.set(!booksOn()); visit.found = null; ui.render();
        })));
    }
    if (!have.length && !ui.workshop() && ui.store().which() === 'own') {
      foot.appendChild(h('p', { class: 'nb-hint' }, t('fPracticeOffer') + ' ', link('start-practice', t('fPracticeGo'), function () {
        ui.store().use('practice'); ui.go('home');
      })));
    }
    sec.appendChild(foot);
    return sec;
  }

  function booksOn() { return Nextbook.net.books.on(); }

  function drawResults(box) {
    ui.clear(box);
    var q = visit.query.trim();
    if (q.length < 2) return;
    var ids = {};
    function row(work, i) {
      var was = ui.entryOf(work);
      return h('li', { class: 'nb-f-row' }, cover(work, 'nb-cover-s'), h('div', { class: 'nb-f-rowbody' },
        h('strong', work.title), h('span', { class: 'nb-f-by' }, [work.author, work.year].filter(Boolean).join(', ')),
        ratings('start-add-' + i, was ? was.rating : undefined, function (r) { put(work, 'read', r); }, t('fRateLabel', { title: work.title })),
        visit.starting ? null : was && !was.rating ? p(t('fOnMine'), 'nb-hint') : was ? null : link('start-want-' + i, t('fSave'), function () { put(work, 'want'); })));
    }
    function put(work, state, rating) {
      add(work, state, rating);
      visit.query = ''; visit.found = null;
      if (visit.starting) ui.render(); else ui.say(t('fAdded', { title: work.title }));
      ui.focus('start-search');
    }
    // Titles that begin with the words come before books that only mention them.
    var want = Nextbook.norm(q);
    var hits = Nextbook.pool.search(q).map(function (w, i) {
      var title = Nextbook.norm(w.title);
      return { w: w, r: title === want ? 0 : title.indexOf(want) === 0 ? 1 : title.indexOf(want) !== -1 ? 2 : 3, i: i };
    }).sort(function (a, b) { return a.r - b.r || a.i - b.i; }).slice(0, 5).map(function (x) { return x.w; });
    var ul = h('ul', { class: 'nb-f-found' });
    hits.forEach(function (w, i) { ids[Nextbook.norm(w.title)] = true; ul.appendChild(row(w, i + 1)); });
    var found = visit.found;
    if (found && found.books) {
      found.books.filter(function (w) { return !ids[Nextbook.norm(w.title)]; }).slice(0, 6)
        .forEach(function (w, i) { ul.appendChild(row(w, hits.length + i + 1)); });
    }
    if (ul.childNodes.length) box.appendChild(ul);
    else if (!found || !found.busy) box.appendChild(p(t('fNoHits', { q: q }), 'nb-hint', { 'data-test': 'start-none' }));
    if (found && found.busy) box.appendChild(p(t('fLooking'), 'nb-hint', { role: 'status' }));
    else if (found && found.error) box.appendChild(p(t('fLookFailed'), 'nb-hint', { role: 'status' }));
    var tools = h('div', { class: 'nb-f-tools' });
    if (booksOn() && !found) tools.appendChild(button('start-wider', t('fWider', { q: q }), function () { wider(box); }, 'nb-button nb-button-quiet'));
    if (found && !found.busy || !booksOn()) {
      tools.appendChild(button('start-typed', t('fTyped', { q: q }), function () {
        ui.store().add({ key: 't:' + Nextbook.norm(q) + '|', id: null, groupKey: null, title: q, author: '', state: 'read', rating: 'liked', updated: ui.now() });
        visit.query = ''; visit.found = null;
        if (!visit.starting) { visit.from = 'shelf'; ui.go('book/' + encodeURIComponent('t:' + Nextbook.norm(q) + '|')); return; }
        ui.render(); ui.focus('start-search');
      }, 'nb-button nb-button-quiet'));
    }
    box.appendChild(tools);
  }

  function wider(box) {
    var q = visit.query.trim(), mine = visit.found = { busy: true };
    function done(change) {
      if (visit.found !== mine) return;         // the words changed while it was looking
      visit.found = change;
      // The box may have been redrawn since; the one on the page now is the one to fill.
      drawResults(ui.find('start-results') || box);
    }
    drawResults(box);
    Nextbook.net.books.find(q).then(function (books) {
      done({ books: books.map(function (b) {
        var match = Nextbook.pool.match(b.title, b.author);
        if (match) return match;
        var child = b.subjects.some(function (s) { return /juvenile|children/i.test(s); });
        var story = b.subjects.some(function (s) { return /fiction/i.test(s); });
        return { id: b.id, groupKey: null, title: b.title, author: b.author, authorKey: '', year: b.year, pages: b.pages, cover: b.cover, series: [], formats: [],
          contentType: story ? 'FICTION' : '', audience: child ? 'JUVENILE' : 'ADULT', facets: Nextbook.match.facetsFrom(b.subjects, facets()) };
      }) });
    }, function () { done({ error: true }); });
  }

  // ---- Home --------------------------------------------------------------------------------------
  function practiceNote(sec) {
    if (ui.store().which() !== 'practice') return;
    sec.appendChild(h('p', { class: 'nb-f-practice', 'data-test': 'home-practice' }, t('fPracticeNow') + ' ',
      ui.workshop() ? null : link('home-own', t('fUseMine'), function () { ui.store().use('own'); visit = blank(); ui.go('home'); })));
  }

  function homeView() {
    var all = entries();
    // Once the first visit has begun it stays until they press the button: the third book must not whisk it away.
    if (known(all).length < ENOUGH && ui.store().which() === 'own' && !record().picks.length) visit.starting = true;
    if (visit.starting) return startView();
    var six = Nextbook.match.vary(shortlist(all), all, SIX);
    var sec = screen('home', t('fHomeHead'));
    practiceNote(sec);
    var loved = all.filter(function (e) { return e.rating === 'loved' && e.work; })[0];
    var tiles = [
      ['blind', 'fBlind', 'fBlindSub', [wrapped('nb-cover-m')]],
      ['pair', 'fPair', 'fPairSub', six.length > 1 ? [cover(six[0], 'nb-cover-m'), h('span', { class: 'nb-f-or' }, t('fOr')), cover(six[1], 'nb-cover-m')] : []],
      ['path', 'fPath', 'fPathSub', [loved && loved.work, six[2], six[3]].filter(Boolean).reduce(function (out, w, i) {
        if (i) out.push(h('span', { class: 'nb-f-dash' }));
        out.push(cover(w, 'nb-cover-p'));
        return out;
      }, [])]
    ];
    var grid = h('div', { class: 'nb-f-tiles' });
    tiles.forEach(function (x) {
      grid.appendChild(h('button', { type: 'button', class: 'nb-f-tile', 'data-way': x[0], 'data-test': 'home-' + x[0], on: { click: function () { ui.go(x[0]); } } },
        h('span', { class: 'nb-f-art', 'aria-hidden': 'true' }, x[3]),
        h('span', { class: 'nb-f-tiletext' }, h('strong', t(x[1])), h('span', t(x[2])))));
    });
    sec.appendChild(grid);

    var ways = [['pick', t('fPick'), t('fPickSub'), function () { ui.go('pick'); }], ['short', t('fShort'), t('fShortSub'), function () { ui.go('short'); }],
      ['never', t('fNever'), t('fNeverSub'), function () { visit.place = ''; ui.go('never'); }],
      ['argue', t('fArgue'), t('fArgueSub'), function () { ui.go('argue'); }], ['deep', t('fDeep'), t('fDeepSub'), function () { visit.deep = blank().deep; ui.go('deep'); }], ['ask', t('fAsk'), t('fAskSub'), function () { ui.go('ask'); }]];
    ui.modes().forEach(function (m) { ways.push(['mode-' + m.id, m.name, m.purpose, function () { ui.openMode(m.id); }]); });
    var ul = h('ul', { class: 'nb-f-ways' });
    ways.forEach(function (w) {
      ul.appendChild(h('li', h('button', { type: 'button', class: 'nb-f-way', 'data-test': 'home-' + w[0], on: { click: w[3] } },
        h('strong', w[1]), h('span', w[2]))));
    });
    sec.appendChild(ul);
    sec.appendChild(link('home-add', t('fAddMore'), function () { ui.go('start'); }));

    var wants = all.filter(function (e) { return (e.state === 'want' || e.state === 'hold') && e.work; });
    [['saved', 'fSaved', wants], ['again', 'fAgainHead', all.filter(function (e) { return e.again === true && e.work; })]].forEach(function (s) {
      if (!s[2].length) return;
      sec.appendChild(h('h3', t(s[1])));
      sec.appendChild(h('ul', { class: 'nb-f-strip', 'data-test': 'home-' + s[0] }, s[2].slice(0, 8).map(function (e, i) {
        return h('li', coverButton(e.work, 'home-' + s[0] + '-' + (i + 1), 'nb-cover-m'));
      })));
    });
    return sec;
  }

  // ---- Pick for me -------------------------------------------------------------------------------
  function pickCard(work, i, all, extra) {
    var why = reasonFor(work, all);
    return h('li', { class: 'nb-f-card', 'data-test': 'pick-card-' + i },
      coverButton(work, 'pick-open-' + i, 'nb-cover-l'),
      h('div', { class: 'nb-f-cardbody' },
        h('h3', button('pick-title-' + i, work.title, function () { goBook(work); }, 'nb-textlink nb-f-booklink')),
        p(work.author, 'nb-f-by'),
        extra ? p(extra) : null,
        why ? h('p', { class: 'nb-f-why' }, h('strong', becauseHead(why, all) + '. '), why.text) : p(t('fNoReason'), 'nb-f-why'),
        why && why.ai ? p(t('fAiShort'), 'nb-hint') : null,
        h('div', { class: 'nb-f-tools' },
          button('pick-save-' + i, t('fSave'), function () { add(work, 'want'); ui.say(t('fSavedOne', { title: work.title })); }, 'nb-button nb-button-quiet nb-button-small'),
          link('pick-pass-' + i, t('fPass'), function () { keep(function (r) { r.passed.push(work.id); }); ui.render(); })),
        readRow('pick-read-' + i, work, function (what) { thanks(work, what, tellRead(work, what)); })));
  }

  // Six that hold still. A book they save, pass on or have read leaves its place to the next best, which already leans on
  // what they just said; the other five stay where they were.
  function steady(name, ordered, gone) {
    var s = visit.sets[name] || (visit.sets[name] = { six: [], shown: [] });
    function fresh() { return ordered.filter(function (w) { return s.six.indexOf(w.id) === -1 && s.shown.indexOf(w.id) === -1; }); }
    var spare = fresh(), works = [];
    if (!spare.length && s.shown.length) { s.shown = []; spare = fresh(); }
    for (var n = 0; n < SIX; n++) {
      var got = (s.six[n] && !gone(s.six[n]) && byId(s.six[n])) || spare.shift();
      if (got) works.push(got);
    }
    s.six = works.map(function (w) { return w.id; });
    return { works: works, more: spare.length || s.shown.length ? button(name.split(':')[0] + '-more', t('fMore'), function () {
      s.shown = s.shown.concat(s.six); s.six = []; ui.render(); ui.top();
    }, 'nb-button nb-button-quiet') : null };
  }
  function goneFrom(all) {
    var on = {}, passed = record().passed;
    all.forEach(function (e) { if (e.work) on[e.work.id] = true; });
    return function (id) { return on[id] || passed.indexOf(id) !== -1; };
  }

  // ---- Something short ---------------------------------------------------------------------------
  // Pages stand in for time, at 40 an hour, and the page says so.
  var TIMES = [['evening', 0, 140], ['weekend', 141, 240], ['week', 241, 340]];
  function shortView() {
    var all = entries(), sec = screen('short', t('fShortHead'), HOME());
    if (!known(all).length) return needBooks(sec);
    var time = TIMES.filter(function (x) { return x[0] === visit.time; })[0];
    sec.appendChild(h('div', { class: 'nb-rate', role: 'group', 'aria-label': t('fShortHead') }, TIMES.map(function (x) {
      return h('button', { type: 'button', class: 'nb-rate-chip', 'data-test': 'short-' + x[0], 'aria-pressed': x === time ? 'true' : 'false',
        on: { click: function () { visit.time = x[0]; ui.render(); } } }, t('fTime_' + x[0]));
    })));
    var fits = Nextbook.match.vary(shortlist(all, function (w) { return w.pages >= time[1] && w.pages <= time[2]; }), all, 40);
    var set = steady('short:' + time[0], fits, goneFrom(all));
    if (!set.works.length) { sec.appendChild(p(t('fShortNone'), 'nb-f-lead', { 'data-test': 'short-none' })); return sec; }
    sec.appendChild(h('ul', { class: 'nb-f-cards', 'data-test': 'short-list' }, set.works.map(function (w, i) {
      var hours = Math.max(1, Math.round(w.pages / 40));
      return pickCard(w, 'short-' + (i + 1), all, t(hours === 1 ? 'fHour' : 'fHours', { n: w.pages, h: hours }));
    })));
    if (set.more) sec.appendChild(h('div', { class: 'nb-f-tools' }, set.more));
    sec.appendChild(p(t('fShortNote'), 'nb-hint'));
    return sec;
  }

  // ---- Somewhere I never go ----------------------------------------------------------------------
  function neverView() {
    var all = entries(), read = known(all);
    if (!read.length) return needBooks(screen('never', t('fNeverHead'), HOME()));
    var places = Nextbook.match.places(read, ui.pool().works, facets()).map(function (x) {
      x.books = shortlist(all, function (w) { return list(w.facets).indexOf(x.facet) !== -1; });
      return x;
    }).filter(function (x) { return x.books.length > 2; });
    var one = places.filter(function (x) { return x.facet === visit.place; })[0];
    // Reading a book from a shelf they opened takes it off the list of new ones. They are still standing in it.
    if (!one && visit.place && facets()[visit.place]) one = { facet: visit.place, books: shortlist(all, function (w) { return list(w.facets).indexOf(visit.place) !== -1; }) };
    var name = function (x) { return Nextbook.match.placeName(x.facet, facets()); };
    if (!one) {
      var sec = screen('never', t('fNeverHead'), HOME());
      sec.appendChild(p(t(!places.length ? 'fNeverAll' : places[0].count ? 'fNeverFew' : 'fNeverLead'), 'nb-f-lead', { 'data-test': 'never-lead' }));
      sec.appendChild(h('ul', { class: 'nb-f-places' }, places.slice(0, 9).map(function (x, i) {
        return h('li', h('button', { type: 'button', class: 'nb-f-place', 'data-test': 'never-' + (i + 1), on: { click: function () { visit.place = x.facet; ui.render(); ui.top(); ui.focusId('nb-f-title'); } } },
          cover(x.books[0], 'nb-cover-p'), h('span', { class: 'nb-f-tiletext' }, h('strong', name(x)), h('span', { class: 'nb-f-by' }, t('fNeverStart', { title: x.books[0].title })))));
      })));
      return sec;
    }
    var in_ = screen('never', name(one), HOME());
    var set = steady('never:' + one.facet, Nextbook.match.vary(one.books, all, 40), goneFrom(all));
    in_.appendChild(h('ul', { class: 'nb-f-cards', 'data-test': 'never-list' }, set.works.map(function (w, i) {
      return pickCard(w, 'never-' + (i + 1), all, Nextbook.match.like(w, facets()));
    })));
    in_.appendChild(h('div', { class: 'nb-f-tools' }, set.more, link('never-back', t('fNeverOther'), function () { visit.place = ''; ui.render(); ui.top(); ui.focusId('nb-f-title'); })));
    return in_;
  }

  function pickView() {
    var all = entries(), rec = record();
    var sec = screen('pick', t('fPickHead'), HOME());
    if (!known(all).length) return needBooks(sec);
    var on = {};
    all.forEach(function (e) { if (e.work) on[e.work.id] = true; });
    var ai = rec.picks.map(byId).filter(function (w) { return w && !on[w.id] && noteFor(w) && rec.passed.indexOf(w.id) === -1; });
    if (ai.length) {
      sec.appendChild(h('h3', t('fFromAi')));
      sec.appendChild(h('ul', { class: 'nb-f-cards', 'data-test': 'pick-ai' }, ai.map(function (w, i) { return pickCard(w, 'ai-' + (i + 1), all); })));
      sec.appendChild(h('h3', t('fFromList')));
    }
    var picked = {};
    ai.forEach(function (w) { picked[w.id] = true; });
    var ordered = Nextbook.match.vary(shortlist(all).filter(function (w) { return !picked[w.id]; }), all, 40);
    var set = steady('pick', ordered, function (id) { return on[id] || picked[id] || rec.passed.indexOf(id) !== -1; });
    sec.appendChild(h('ul', { class: 'nb-f-cards', 'data-test': 'pick-list' }, set.works.map(function (w, i) { return pickCard(w, i + 1, all); })));
    var tools = h('div', { class: 'nb-f-tools' });
    if (set.more) tools.appendChild(set.more);
    if (rec.passed.length) tools.appendChild(link('pick-unpass', t(rec.passed.length === 1 ? 'fUnpassOne' : 'fUnpass', { n: rec.passed.length }), function () { keep(function (r) { r.passed = []; }); ui.render(); }));
    sec.appendChild(tools);
    sec.appendChild(h('aside', { class: 'nb-f-box' }, h('h3', t('fAskHead')), p(t('fAskNudge')),
      button('pick-ask', t('fAsk'), function () { ui.go('ask'); })));
    return sec;
  }

  // ---- Blind date --------------------------------------------------------------------------------
  function blindList(all) {
    var ordered = Nextbook.match.vary(shortlist(all), all, 40).filter(function (w) { return noteFor(w) || Nextbook.match.like(w, facets()); });
    var noted = ordered.filter(function (w) { var n = noteFor(w); return n && n.like; });
    // The first six are on the home screen and in Pick for me already, so they are no surprise. They go last.
    var rest = ordered.filter(function (w) { return noted.indexOf(w) === -1; });
    return noted.concat(rest.slice(SIX), rest.slice(0, SIX));
  }
  function blindView() {
    var all = entries(), sec = screen('blind', '', HOME());
    if (!known(all).length) return needBooks(sec);
    // The list moves when a book is saved, so the date in progress is held by its book, not its place.
    if (!visit.blind) { var l = blindList(all); visit.blind = l.length ? l[visit.turn % l.length] : null; }
    var work = visit.blind;
    if (!work) return needBooks(sec);
    var note = noteFor(work), ai = !!(note && note.like);
    var next = function () { visit.turn += 1; visit.open = false; visit.blind = null; ui.render(); ui.focusId('nb-f-title'); };
    sec.setAttribute('data-open', visit.open ? 'yes' : 'no');
    sec.appendChild(h('div', { class: 'nb-f-date' }, visit.open ? cover(work, 'nb-cover-xl') : wrapped('nb-cover-xl')));
    var body = h('div', { class: 'nb-f-datebody' });
    if (visit.open) {
      body.appendChild(h('h2', { class: 'nb-f-title', id: 'nb-f-title', tabindex: '-1' }, work.title));
      body.appendChild(p(work.author, 'nb-f-lead'));
      body.appendChild(p(ai ? note.like : Nextbook.match.like(work, facets())));
      body.appendChild(h('div', { class: 'nb-f-stack' },
        button('blind-book', t('fMeet'), function () { goBook(work); }, 'nb-button nb-button-big'),
        button('blind-next', t('fAnother'), next, 'nb-button nb-button-quiet')));
      if (!entryFor(work)) body.appendChild(readRow('blind-read', work, function (what) {
        var undo = tellRead(work, what);
        next();
        thanks(work, what, function () { undo(); visit.blind = work; visit.open = true; });
      }));
    } else {
      body.appendChild(h('h2', { class: 'nb-f-title nb-f-quote', id: 'nb-f-title', tabindex: '-1' }, ai ? note.like : Nextbook.match.like(work, facets())));
      if (ai && note.skip) body.appendChild(p(note.skip));
      if (!ai && work.pages) body.appendChild(p(t('fPagesLine', { n: work.pages })));
      body.appendChild(p(t(ai ? 'fAiLabel' : 'fTagLabel'), 'nb-hint'));
      body.appendChild(h('div', { class: 'nb-f-stack' },
        button('blind-open', t('fUnwrap'), function () { visit.open = true; ui.render(); ui.focusId('nb-f-title'); }, 'nb-button nb-button-big'),
        button('blind-next', t('fNotType'), next, 'nb-button nb-button-quiet')));
    }
    sec.appendChild(body);
    return sec;
  }

  // ---- This or that ------------------------------------------------------------------------------
  // The book you keep stays, and meets a new one five times. The new one leans toward what you have kept and away from
  // what you have dropped, so the last pair is closer than the first.
  function challenger(g, stay) {
    var best = null, bestScore = -Infinity;
    g.list.forEach(function (w, i) {
      if (g.seen.indexOf(w.id) !== -1) return;
      var s = 0.6 - i / g.list.length;
      g.kept.forEach(function (k) { s += Nextbook.similar(w, k).score; });
      g.lost.forEach(function (k) { s -= Nextbook.similar(w, k).score * 0.7; });
      if (stay) s -= Nextbook.similar(w, stay).score * (g.round < 3 ? 1.6 : 0.6);     // a real choice, not two of a kind
      if (s > bestScore) { bestScore = s; best = w; }
    });
    if (best) g.seen.push(best.id);
    return best;
  }
  function deal(all) {
    var g = { list: shortlist(all), seen: [], kept: [], lost: [], round: 1, two: [] };
    // One book they would read again may turn up among the new ones, a different one each game.
    var old = all.filter(function (e) { return e.again === true && e.work; });
    if (old.length) g.list.splice(5, 0, old[visit.games % old.length].work);
    var a = challenger(g, null);
    g.two = [a, a ? challenger(g, a) : null];
    return g;
  }
  function choosePair(g, i) {
    if (i === -1) {
      g.lost = g.lost.concat(g.two);
      g.winner = null;
      var a = challenger(g, null);
      g.two = [a, a ? challenger(g, a) : null];
    } else {
      g.kept.push(g.two[i]); g.lost.push(g.two[1 - i]);
      if (g.round < ROUNDS) g.two[1 - i] = challenger(g, g.two[i]);
      g.winner = g.two[i];
    }
    g.round += 1;
    ui.render();
    ui.focusId('nb-f-title');
  }
  // Read already. "I'd read it again" is a pick like any other. Any other answer teaches the game and swaps that book for
  // a new one, and the round goes on: a book they are done with cannot be where they land.
  function readPair(g, i, what) {
    var work = g.two[i], before = {};
    ['two', 'seen', 'kept', 'lost'].forEach(function (k) { before[k] = g[k].slice(); });
    before.round = g.round; before.winner = g.winner;
    var undo = tellRead(work, what);
    if (what === 'again') choosePair(g, i);
    else {
      (what === 'not-for-me' ? g.lost : g.kept).push(work);
      g.two[i] = challenger(g, g.two[1 - i]);
    }
    thanks(work, what, function () { undo(); Object.keys(before).forEach(function (k) { g[k] = before[k]; }); });
  }
  function leaning(g) {
    var count = {};
    function tally(works, by) { works.forEach(function (w) { Nextbook.workFacets(w).forEach(function (f) { count[f] = (count[f] || 0) + by; }); }); }
    tally(g.kept, 1); tally(g.lost, -1);
    function top(kind, n) {
      return Object.keys(count).filter(function (f) { return f.indexOf(kind + ':') === 0 && count[f] >= 2; })
        .sort(function (a, b) { return count[b] - count[a] || (a < b ? -1 : 1); }).slice(0, n);
    }
    var moods = top('mood', 2).map(function (f) { return f.slice(5); });
    var topics = top('topic', 2).map(function (f) { return facets()[f] ? facets()[f].label : f.slice(6); });
    if (!moods.length && !topics.length) return '';
    return t('fLeaning', { what: (moods.length ? Nextbook.match.and(moods) + ' books' : 'books') + (topics.length ? ' about ' + Nextbook.match.and(topics) : '') });
  }
  function pairView() {
    var all = entries();
    if (!known(all).length) return needBooks(screen('pair', t('fPair'), HOME()));
    if (!visit.pair) visit.pair = deal(all);
    var g = visit.pair, sec;
    var again = button('pair-again', t('fAgain'), function () { visit.pair = null; visit.games += 1; ui.render(); ui.focusId('nb-f-title'); }, 'nb-button nb-button-quiet');
    if (g.round > ROUNDS || !g.two[0] || !g.two[1]) {
      var won = g.winner;
      sec = screen('pair', won ? t('fLanded', { title: won.title }) : t('fNoWinner'), HOME());
      if (!won) { sec.appendChild(p(t('fNoWinnerLead'), 'nb-f-lead')); sec.appendChild(again); return sec; }
      var lean = leaning(g);
      sec.appendChild(h('div', { class: 'nb-f-won' }, cover(won, 'nb-cover-xl'), h('div',
        p(won.author, 'nb-f-lead'), p(Nextbook.match.like(won, facets())), lean ? p(lean, null, { 'data-test': 'pair-lean' }) : null,
        (entryFor(won) || {}).again ? p(t('fWouldAgain')) : null,
        h('div', { class: 'nb-f-stack' }, button('pair-book', t('fSeeBook'), function () { goBook(won); }, 'nb-button nb-button-big'), again))));
      return sec;
    }
    sec = screen('pair', t('fPairHead'), HOME());
    sec.appendChild(p(t('fRound', { n: g.round, of: ROUNDS }), 'nb-f-count', { 'data-test': 'pair-round' }));
    var row = h('div', { class: 'nb-f-twoup' });
    g.two.forEach(function (w, i) {
      var mine = entryFor(w), side = 'pair-' + (i ? 'b' : 'a');
      row.appendChild(h('div', { class: 'nb-f-half' }, h('button', { type: 'button', class: 'nb-f-side', 'data-test': side, on: { click: function () { choosePair(g, i); } } },
        cover(w, 'nb-cover-xl'), h('strong', w.title), h('span', { class: 'nb-f-by' }, w.author),
        h('span', { class: 'nb-f-sideline' }, Nextbook.match.like(w, facets()))),
      mine && mine.again ? p(t('fWouldAgain'), 'nb-f-by') : readRow(side + '-read', w, function (what) { readPair(g, i, what); })));
    });
    sec.appendChild(row);
    sec.appendChild(h('div', { class: 'nb-f-tools nb-f-center' }, button('pair-neither', t('fNeither'), function () { choosePair(g, -1); }, 'nb-button nb-button-quiet')));
    return sec;
  }

  // ---- A path to a hard book ---------------------------------------------------------------------
  function pathView() {
    var all = entries();
    var starts = all.filter(function (e) { return e.work && (e.rating === 'loved' || e.rating === 'liked'); });
    if (!starts.length) return needBooks(screen('path', t('fPath'), HOME()), 'fPathNeed');
    var goal = visit.goal ? byId(visit.goal) : null;
    if (!goal) return goalView(all);
    var start = starts.filter(function (e) { return e.key === visit.loved; })[0] || starts.slice().sort(function (a, b) {
      return near(b) - near(a);
    })[0];
    // Closest to the goal, but not a harder book than the goal: a path goes up.
    function near(e) { return Nextbook.similar(e.work, goal).score - Math.max(0, Nextbook.match.effort(e.work) - Nextbook.match.effort(goal)); }
    var read = {};
    all.forEach(function (e) { read[Nextbook.norm(e.title)] = true; });
    var steps = Nextbook.match.path(start.work, goal, ui.pool().works.filter(function (w) { return !read[Nextbook.norm(w.title)]; }));
    var sec = screen('path', t(steps.length ? 'fPathHead' : 'fPathNone', { title: goal.title }), HOME());
    if (steps.length) {
      var stops = [start.work].concat(steps, [goal]);
      var ol = h('ol', { class: 'nb-f-trail', 'data-test': 'path-steps' });
      stops.forEach(function (w, i) {
        var li = h('li');
        if (i) li.appendChild(p(stepWords(stops[i - 1], w), 'nb-f-stepwhy'));
        li.appendChild(h('div', { class: 'nb-f-row' }, coverButton(w, 'path-open-' + (i + 1), 'nb-cover-p'), h('div', { class: 'nb-f-rowbody' },
          h('span', { class: 'nb-f-by' }, t(i === 0 ? (start.rating === 'loved' ? 'fYouLoved' : 'fYouLiked') : i === 3 ? 'fGoing' : 'fThen')),
          h('strong', w.title), h('span', { class: 'nb-f-by' }, w.author + (w.pages ? ', ' + t('fPages', { n: w.pages }) : '')),
          i === 1 || i === 2 ? readRow('path-read-' + i, w, function (what) { thanks(w, what, tellRead(w, what)); }) : null)));
        ol.appendChild(li);
      });
      sec.appendChild(ol);
      sec.appendChild(h('div', { class: 'nb-f-stack' },
        button('path-start', t('fStartWith', { title: steps[0].title }), function () { goBook(steps[0]); }, 'nb-button nb-button-big'),
        button('path-save', t('fSavePath'), function () {
          steps.concat([goal]).forEach(function (w) { if (!ui.entryOf(w)) add(w, 'want'); });
          ui.say(t('fPathSaved'));
        }, 'nb-button nb-button-quiet')));
      if (starts.length > 1) {
        sec.appendChild(h('label', { class: 'nb-field nb-f-from' }, h('span', { class: 'nb-f-label' }, t('fFromWhere')),
          h('select', { class: 'nb-select', 'data-test': 'path-from', value: start.key, on: { change: function (ev) { visit.loved = String(ev.target.value); ui.render(); } } },
            starts.map(function (e) { return h('option', { value: e.key }, e.title); }))));
      }
    }
    sec.appendChild(link('path-other', t('fOtherGoal'), function () { visit.goal = ''; visit.loved = ''; ui.render(); }));
    return sec;
  }
  function stepWords(a, b) {
    var text = Nextbook.match.both(a, b, facets());
    var more = [];
    if (a.pages && b.pages && b.pages > a.pages * 1.25) more.push(t('fLonger'));
    if (list(b.facets).indexOf('pace:slow') !== -1 && list(a.facets).indexOf('pace:slow') === -1) more.push(t('fSlower'));
    return (text + ' ' + (more.length ? t('fThisOne', { what: Nextbook.match.and(more) }) : '')).trim();
  }
  function goalView(all) {
    var sec = screen('path', t('fGoalHead'), HOME());
    sec.appendChild(p(t('fGoalLead'), 'nb-f-lead'));
    var box = h('div', { class: 'nb-f-results' });
    function choose(w) { visit.goal = w.id; ui.render(); ui.top(); ui.focusId('nb-f-title'); }
    function show() {
      ui.clear(box);
      var q = visit.goalQuery.trim(), works;
      if (q.length > 1) {
        var want = Nextbook.norm(q);
        works = Nextbook.pool.search(q).sort(function (a, b) { return (Nextbook.norm(b.title).indexOf(want) === 0) - (Nextbook.norm(a.title).indexOf(want) === 0); });
      } else {
        // The books people put off: their own saved ones first, then the long and slow ones closest to the shelf.
        var saved = all.filter(function (e) { return e.work && e.state === 'want'; }).map(function (e) { return e.work; });
        var profile = Nextbook.profile(all), have = {}, readers = {};
        all.forEach(function (e) { have[Nextbook.norm(e.title)] = true; if (e.work && Nextbook.weightOf(e) > 0) readers[e.work.audience] = true; });
        works = saved.concat(ui.pool().works.filter(function (w) {
          return Nextbook.match.effort(w) >= 1.7 && readers[w.audience] && !have[Nextbook.norm(w.title)] && !(w.seriesNumber > 1);
        }).map(function (w) { return { w: w, s: Nextbook.score(w, profile, facets()).score }; })
          .sort(function (a, b) { return b.s - a.s || (a.w.id < b.w.id ? -1 : 1); }).map(function (x) { return x.w; }));
      }
      if (!works.length) box.appendChild(p(t('fGoalNone'), 'nb-hint'));
      box.appendChild(h('ul', { class: 'nb-f-strip nb-f-goals' }, works.slice(0, 8).map(function (w, i) {
        return h('li', h('button', { type: 'button', class: 'nb-f-goal', 'data-test': 'path-goal-' + (i + 1), on: { click: function () { choose(w); } } },
          cover(w, 'nb-cover-m'), h('strong', w.title), h('span', { class: 'nb-f-by' }, w.author)));
      })));
    }
    sec.appendChild(h('div', { class: 'nb-f-search' }, h('label', { class: 'nb-f-label', 'for': 'nb-goal-q' }, t('fStartLabel')),
      h('input', { id: 'nb-goal-q', class: 'nb-input nb-f-input', type: 'search', autocomplete: 'off', 'data-test': 'path-search', value: visit.goalQuery,
        on: { input: function (ev) { visit.goalQuery = String(ev.target.value || ''); show(); } } })));
    sec.appendChild(box);
    show();
    return sec;
  }

  // ---- Argue with me -----------------------------------------------------------------------------
  // One book they liked, and one that sees the same thing differently, face to face.
  function argueView() {
    var all = entries(), a = visit.argue, sec = screen('argue', t('fArgueHead'), HOME());
    var mine = all.filter(function (e) { return e.work && (e.rating === 'loved' || e.rating === 'liked'); })
      .map(function (e) { var s = sidesOf(e); return { e: e, sides: s, n: (s.length && s[0].clash ? 2 : 0) + (e.rating === 'loved' ? 1 : 0) }; })
      .filter(function (x) { return x.sides.length; });
    if (!all.some(function (e) { return e.work && (e.rating === 'loved' || e.rating === 'liked'); })) return needBooks(sec, 'fArgueNeed');
    // Books with a real quarrel in them go first, and loved ones before liked. The order holds while they play.
    mine.sort(function (x, y) { return y.n - x.n; });
    function sidesOf(e) {
      return Nextbook.match.argue(e.work, shortlist(all, function (w) { return Nextbook.similar(w, e.work).score > 0; }, 300), facets());
    }
    if (!mine.length) { sec.appendChild(p(t('fArgueNone'), 'nb-f-lead', { 'data-test': 'argue-none' })); return sec; }
    var from = mine[a.from % mine.length].e, sides = mine[a.from % mine.length].sides;
    var it = sides[a.turn % Math.min(sides.length, 12)], work = it.work;
    function next() { a.turn += 1; ui.render(); ui.focusId('nb-f-title'); }
    sec.appendChild(h('div', { class: 'nb-f-versus', 'data-test': 'argue-pair' }, [from.work, work].map(function (w, i) {
      return h('div', { class: 'nb-f-corner' }, coverButton(w, 'argue-open-' + (i + 1), 'nb-cover-xl'),
        h('span', { class: 'nb-f-by' }, t(i ? 'fArgueThis' : from.rating === 'loved' ? 'fYouLoved' : 'fYouLiked')), h('strong', w.title), h('span', { class: 'nb-f-by' }, w.author));
    })));
    sec.appendChild(h('section', { class: 'nb-f-note', 'data-test': 'argue-why' }, h('h3', t('fArgueWhy')), p(it.text), p(Nextbook.match.like(work, facets()))));
    sec.appendChild(h('div', { class: 'nb-f-tools' },
      button('argue-save', t('fSave'), function () { add(work, 'want'); ui.say(t('fSavedOne', { title: work.title })); }),
      button('argue-next', t('fArgueNext'), next, 'nb-button nb-button-quiet'),
      mine.length > 1 ? link('argue-other', t('fArgueOther'), function () { a.from = (a.from + 1) % mine.length; a.turn = 0; ui.render(); ui.top(); ui.focusId('nb-f-title'); }) : null));
    sec.appendChild(readRow('argue-read', work, function (what) { thanks(work, what, tellRead(work, what)); }));
    sec.appendChild(p(t('fTagLabel'), 'nb-hint'));
    sec.appendChild(h('aside', { class: 'nb-f-box' }, h('h3', t('fArgueAskHead')), p(t('fArgueAskLead')),
      button('argue-ask', t('fAsk'), function () { visit.ask.question = t('fArgueQuestion', { title: from.title }); ui.go('ask'); }, 'nb-button nb-button-quiet')));
    return sec;
  }

  // ---- Start easy, go deep -----------------------------------------------------------------------
  function deepView() {
    var all = entries(), d = visit.deep;
    if (!known(all).length) return needBooks(screen('deep', t('fDeepHead'), HOME()));
    function on(topic) { return shortlist(all, function (w) { return list(w.facets).indexOf(topic) !== -1; }, 300); }
    if (!d.topic) {
      var sec = screen('deep', t('fDeepHead'), HOME()), said = {};
      all.forEach(function (e) { if (e.work) list(e.work.facets).forEach(function (f) { said[f] = (said[f] || 0) + Nextbook.weightOf(e); }); });
      var topics = Object.keys(facets()).filter(function (f) { return facets()[f].kind === 'topic' && facets()[f].works >= 8 && Nextbook.match.ladder(f, on(f)).length === 4; });
      var name = function (f) { return Nextbook.match.placeName(f, facets()); };
      topics.sort(function (a, b) { return Math.max(0, said[b] || 0) - Math.max(0, said[a] || 0) || (name(a) < name(b) ? -1 : 1); });
      sec.appendChild(p(t('fDeepLead'), 'nb-f-lead'));
      var shown = d.more ? topics : topics.slice(0, 10);
      sec.appendChild(h('div', { class: 'nb-rate nb-f-topics' }, shown.map(function (f, i) {
        return h('button', { type: 'button', class: 'nb-rate-chip', 'data-test': 'deep-' + (i + 1), on: { click: function () { d.topic = f; d.ids = []; ui.render(); ui.top(); ui.focusId('nb-f-title'); } } }, name(f));
      })));
      if (shown.length < topics.length) sec.appendChild(link('deep-more', t('fDeepMore'), function () { d.more = true; ui.render(); ui.focus('deep-11'); }));
      return sec;
    }
    var steps = Nextbook.match.ladder(d.topic, on(d.topic), d.ids);
    d.ids = steps.map(function (w) { return w.id; });
    var out = screen('deep', t('fDeepOn', { topic: facets()[d.topic].label }), HOME());
    var other = link('deep-other', t('fDeepOther'), function () { d.topic = ''; d.ids = []; ui.render(); ui.top(); ui.focusId('nb-f-title'); });
    if (!steps.length) { out.appendChild(p(t('fDeepNone'), 'nb-f-lead', { 'data-test': 'deep-none' })); out.appendChild(other); return out; }
    out.appendChild(h('ol', { class: 'nb-f-trail nb-f-ladder', 'data-test': 'deep-steps' }, steps.map(function (w, i) {
      return h('li', h('div', { class: 'nb-f-row' }, coverButton(w, 'deep-open-' + (i + 1), 'nb-cover-p'), h('div', { class: 'nb-f-rowbody' },
        h('span', { class: 'nb-f-by' }, t('fRung' + (i + 1))), h('strong', w.title),
        h('span', { class: 'nb-f-by' }, w.author + ', ' + t('fPages', { n: w.pages })), p(Nextbook.match.like(w, facets())),
        readRow('deep-read-' + (i + 1), w, function (what) { thanks(w, what, tellRead(w, what)); }))));
    })));
    out.appendChild(h('div', { class: 'nb-f-stack' },
      button('deep-start', t('fStartWith', { title: steps[0].title }), function () { goBook(steps[0]); }, 'nb-button nb-button-big'),
      button('deep-save', t('fDeepSave'), function () {
        // They stay on the page as the plan, although a saved book is no longer something new to offer.
        steps.forEach(function (w) { if (!entryFor(w)) add(w, 'want'); });
        ui.go('shelf'); ui.say(t('fPathSaved'));
      }, 'nb-button nb-button-quiet')));
    out.appendChild(p(t('fDeepNote'), 'nb-hint'));
    out.appendChild(other);
    return out;
  }

  // ---- One book ----------------------------------------------------------------------------------
  var NAMES = { short: 'fShort', never: 'fNever', argue: 'fArgue', deep: 'fDeep', pick: 'fPick', blind: 'fBlind', pair: 'fPair', path: 'fPath', ask: 'fAsk', shelf: 'fMine' };
  function sentence(s) { return s.charAt(0).toUpperCase() + s.slice(1) + '.'; }
  function fold(test, head, body) {
    return h('details', { class: 'nb-f-fold', 'data-test': test }, h('summary', head), body);
  }

  function bookView(id) {
    var work = byId(id), all = entries();
    var from = NAMES[visit.from] ? visit.from : 'home';
    var back = [t(NAMES[from] || 'fAll'), from];
    if (!work) { var none = screen('book', t('fNoBook'), HOME()); none.appendChild(p(t('fNoBookLead'), 'nb-f-lead')); return none; }
    var sec = screen('book', '', back);
    var entry = entryFor(work);
    sec.appendChild(h('div', { class: 'nb-f-bookhead' }, cover(work, 'nb-cover-xl'), h('div',
      h('h2', { class: 'nb-f-title', id: 'nb-f-title', tabindex: '-1' }, work.title),
      p(work.author, 'nb-f-lead'), p(facts(work), 'nb-f-by'),
      list(work.series)[0] ? p(work.seriesNumber ? t('fSeriesN', { n: work.seriesNumber, name: work.series[0] }) : t('fSeries', { name: work.series[0] }), 'nb-f-by') : null)));

    var note = noteFor(work), why = reasonFor(work, all.filter(function (e) { return !e.work || e.work.id !== work.id; }));
    var like = note && note.like ? note.like : Nextbook.match.like(work, facets());
    var box = h('section', { class: 'nb-f-note', 'data-test': 'book-note' });
    if (why) { box.appendChild(h('h3', becauseHead(why, all))); box.appendChild(p(why.text)); } else box.appendChild(h('h3', t('fWhatLike')));
    if (like) box.appendChild(p(like));
    if (!why && !like) box.appendChild(p(t('fUnknown'), null, { 'data-test': 'book-unknown' }));
    if (note && /^skip it if/i.test(note.skip || '')) box.appendChild(h('p', h('strong', t('fSkipIf')), note.skip.slice(10)));
    if (note && list(note.heavy).length) box.appendChild(fold('book-heavy', t('fHeavy'), p(sentence(list(note.heavy).join(', ')))));
    if (note && note.spoil) box.appendChild(fold('book-spoil', t('fSpoil'), p(note.spoil)));
    sec.appendChild(box);
    if (note) {
      sec.appendChild(h('p', { class: 'nb-hint' }, t('fAiLabel') + ' ', link('book-wrong', t('fWrong'), function () {
        keep(function (r) { delete r.notes[work.id]; r.picks = r.picks.filter(function (x) { return x !== work.id; }); });
        ui.say(t('fWrongDone'));
      })));
    } else if (like) {
      sec.appendChild(p(t('fTagLabel') + (work.checked === 'library' ? ' ' + t('fCheckedLibrary') : work.checked === 'openlibrary' ? ' ' + t('fCheckedOpen') : ''), 'nb-hint', { 'data-test': 'book-label' }));
    }

    var actions = h('div', { class: 'nb-f-stack' });
    var href = ui.linkFor(work);
    if (href) actions.appendChild(h('a', { class: 'nb-button nb-button-big', href: href, 'data-test': 'book-library' }, t('fLibrary')));
    var saved = entry && (entry.state === 'want' || entry.state === 'hold');
    var read = entry && !saved;
    var two = h('div', { class: 'nb-f-two' });
    if (entry) {
      actions.appendChild(ui.stateGroup(entry, 1));
      if (entry.state === 'hold') actions.appendChild(ui.holdsLink('book-holds'));
      if (isObj(entry.library) && entry.library.gone === true) actions.appendChild(p(t('libGoneNote'), 'nb-hint'));
    }
    if (!entry) two.appendChild(button('book-save', t('fSave'), function () { add(work, 'want'); ui.render(); }, 'nb-button nb-button-quiet'));
    if (two.childNodes.length) actions.appendChild(two);
    if (!read) actions.appendChild(readRow('book-read', work, function (what) { thanks(work, what, tellRead(work, what)); }));
    if (read) {
      actions.appendChild(h('div', { class: 'nb-f-rated' }, p(t(entry.state === 'reading' ? 'fSoFar' : 'fHowWas')), ratings('book-rate', entry.rating, function (r) {
        ui.store().setRating(entry.key, r === entry.rating ? null : r, ui.now()); ui.render();
      }, t('fHowWas'), true),
      entry.state !== 'read' || entry.rating === 'not-for-me' ? null : h('button', { type: 'button', class: 'nb-rate-chip', 'data-test': 'book-again', 'aria-pressed': entry.again ? 'true' : 'false',
          on: { click: function () { ui.store().setAgain(entry.key, !entry.again, ui.now()); ui.render(); } } }, t('fAgainChip'))));
    }
    if (entry) actions.appendChild(link('book-remove', t('fTakeOff'), function () {
      var before = ui.store().shelf();
      ui.store().remove(entry.key);
      if (!byId(work.id)) ui.go('shelf');       // it was only ever on the shelf, so its page went with it
      ui.say(t('fTaken', { title: work.title }), function () { ui.store().replace(before); });
    }));
    sec.appendChild(actions);

    var ask = h('aside', { class: 'nb-f-box' });
    if (!note) { ask.appendChild(h('h3', t('fAskOneHead'))); ask.appendChild(p(t('fAskOneLead'))); ask.appendChild(button('book-ask', t('fAsk'), function () { visit.ask.spoil = false; ui.go('ask/' + encodeURIComponent(work.id)); }, 'nb-button nb-button-quiet')); }
    else if (!note.spoil) { ask.appendChild(h('h3', t('fSpoilHead'))); ask.appendChild(p(t('fSpoilLead'))); ask.appendChild(button('book-ask-spoil', t('fSpoilAsk'), function () { visit.ask.spoil = true; ui.go('ask/' + encodeURIComponent(work.id)); }, 'nb-button nb-button-quiet')); }
    if (ask.childNodes.length) sec.appendChild(ask);

    var near = ui.pool().works.filter(function (w) { return w.id !== work.id && w.audience === work.audience && !(w.seriesNumber > 1) && !ui.entryOf(w); })
      .map(function (w) { return { w: w, s: Nextbook.similar(w, work).score }; }).filter(function (x) { return x.s > 0; })
      .sort(function (a, b) { return b.s - a.s || (a.w.id < b.w.id ? -1 : 1); }).slice(0, 6);
    if (near.length) {
      sec.appendChild(h('section', { class: 'nb-f-near' }, h('h3', t('fNear')), h('ul', { class: 'nb-f-strip' }, near.map(function (x, i) {
        return h('li', h('button', { type: 'button', class: 'nb-cover-button', 'data-test': 'book-near-' + (i + 1), 'aria-label': t('fAbout', { title: x.w.title }),
          on: { click: function () { ui.go('book/' + encodeURIComponent(x.w.id)); } } }, cover(x.w, 'nb-cover-m')));
      }))));
    }
    return sec;
  }

  // ---- My books ----------------------------------------------------------------------------------
  // The shelf as a wall of covers, in the order a reader thinks of it. Everything about one book is on its own page, a
  // tap away; the list with every control on every row is still there for going through many at once.
  var WALL = [['reading', 'fWallReading'], ['want', 'fSaved'], ['hold', 'fWallHold'], ['loved', 'fWallLoved'], ['liked', 'fWallLiked'],
    ['read', 'fWallRead'], ['stopped', 'fWallStopped'], ['not', 'fWallNot']];
  var ROWFUL = 24;
  function groupOf(e) {
    if (e.state === 'reading' || e.state === 'hold' || e.state === 'stopped') return e.state;
    if (e.state !== 'read') return 'want';
    return e.rating === 'loved' || e.rating === 'liked' ? e.rating : e.rating === 'not-for-me' ? 'not' : 'read';
  }
  function wallTile(e, i) {
    var work = e.work || bare(e);
    var mark = e.again === true ? t('fAgainMark') : '';
    return h('li', h('button', { type: 'button', class: 'nb-f-goal', 'data-test': 'mine-' + i, on: { click: function () { goBook(work); } } },
      cover(work, 'nb-cover-w'), h('strong', e.title || work.title), mark ? h('span', { class: 'nb-f-by' }, mark) : null));
  }
  function drawWall(box, all) {
    ui.clear(box);
    var q = Nextbook.norm(visit.mine.q), i = 0;
    var shown = q ? all.filter(function (e) { return Nextbook.norm(e.title + ' ' + (e.author || '')).indexOf(q) !== -1; }) : all;
    if (!shown.length) box.appendChild(p(t('fWallNone', { q: visit.mine.q.trim() }), 'nb-hint', { role: 'status', 'data-test': 'mine-none' }));
    WALL.forEach(function (g) {
      var mine = shown.filter(function (e) { return groupOf(e) === g[0]; });
      if (!mine.length) return;
      var some = visit.mine.all[g[0]] || mine.length <= ROWFUL + 4 ? mine : mine.slice(0, ROWFUL);
      box.appendChild(h('section', { class: 'nb-f-shelf', 'data-few': mine.length < 3 ? 'yes' : null, 'data-test': 'mine-group-' + g[0] },
        h('h3', t(g[1]), ' ', h('span', { class: 'nb-f-by' }, String(mine.length))),
        h('ul', { class: 'nb-f-wall' }, some.map(function (e) { i += 1; return wallTile(e, i); })),
        some.length < mine.length ? button('mine-all-' + g[0], t('fWallAll', { n: mine.length }), function () { visit.mine.all[g[0]] = true; drawWall(box, all); }, 'nb-button nb-button-quiet nb-button-small') : null));
    });
  }
  function daysSince(day, today) {
    var d = (Date.parse(today) - Date.parse(day)) / 864e5;
    return isNaN(d) ? Infinity : d;
  }
  function mineView(list_) {
    var all = entries(), view = record().view, sec = screen('mine', t('fMine'));
    practiceNote(sec);
    if (!all.length) {
      sec.appendChild(p(t('fMineEmpty'), 'nb-f-lead'));
      sec.appendChild(button('mine-add', t('fAddBooks'), function () { ui.go('start'); }));
      return sec;
    }
    sec.appendChild(h('div', { class: 'nb-f-tools' }, button('mine-add', t('fAddHead'), function () { ui.go('start'); }),
      h('div', { class: 'nb-rate', role: 'group', 'aria-label': t('fViewLabel') }, [['covers', 'fViewCovers'], ['list', 'fViewList']].map(function (v) {
        return h('button', { type: 'button', class: 'nb-rate-chip', 'data-test': 'mine-view-' + v[0], 'aria-pressed': view === v[0] ? 'true' : 'false',
          on: { click: function () { keep(function (r) { r.view = v[0]; }); ui.render(); } } }, t(v[1]));
      }))));
    // A browser can lose what it keeps, and Safari may clear a site left alone for a week. So a shelf worth keeping gets one
    // quiet line until a copy is saved, and again each season.
    if (ui.store().which() === 'own' && all.length >= 10 && daysSince(ui.savedCopy(), ui.today()) > 90) {
      sec.appendChild(h('p', { class: 'nb-hint', 'data-test': 'mine-keep' }, t('fKeepCopy') + ' ', link('mine-save-copy', t('fKeepNow'), ui.saveCopy)));
    }
    if (view === 'list') { sec.appendChild(list_()); return sec; }
    var box = h('div', { class: 'nb-f-groups' });
    if (all.length > ROWFUL) {
      sec.appendChild(h('div', { class: 'nb-f-search' }, h('label', { class: 'nb-f-label', 'for': 'nb-mine-q' }, t('fMineFind')),
        h('input', { id: 'nb-mine-q', class: 'nb-input', type: 'search', autocomplete: 'off', 'data-test': 'mine-search', value: visit.mine.q,
          on: { input: function (ev) { visit.mine.q = String(ev.target.value || ''); drawWall(box, all); } } })));
    } else visit.mine.q = '';
    sec.appendChild(box);
    drawWall(box, all);
    return sec;
  }

  // ---- Ask your AI -------------------------------------------------------------------------------
  function askView(id) {
    var all = entries(), one = id ? byId(id) : null, a = visit.ask;
    var sec = screen('ask', one ? t('fAskOneTitle', { title: one.title }) : t('fAskHead'), one ? [one.title, 'book/' + encodeURIComponent(one.id)] : HOME());
    if (!one && !known(all).length) return needBooks(sec);
    sec.appendChild(p(t('fAskLead'), 'nb-f-lead'));
    var books = one ? [one] : shortlist(all);
    var told = known(all).filter(function (e) { return !a.leave[e.key]; });
    function made() { return Nextbook.friend.prompt({ shelf: told, books: books, question: a.question, spoil: a.spoil, one: !!one }); }
    var prompt = made();

    var first = h('li', h('h3', t('fStep1')));
    if (!one) {
      first.appendChild(h('label', { class: 'nb-f-label', 'for': 'nb-ask-q' }, t('fAfter')));
      first.appendChild(h('input', { id: 'nb-ask-q', class: 'nb-input', type: 'text', maxlength: '300', placeholder: t('fAfterHint'), value: a.question, 'data-test': 'ask-question',
        on: { input: function (ev) { a.question = String(ev.target.value || ''); refresh(); } } }));
    }
    first.appendChild(h('fieldset', { class: 'nb-f-spoil' }, h('legend', { class: 'nb-f-label' }, t('fSpoilers')),
      [[false, 'fSpoilNo'], [true, 'fSpoilYes']].map(function (o) {
        return h('label', { class: 'nb-f-radio' }, h('input', { type: 'radio', name: 'nb-spoil', checked: a.spoil === o[0], 'data-test': 'ask-spoil-' + (o[0] ? 'yes' : 'no'),
          on: { change: function () { a.spoil = o[0]; refresh(); } } }), t(o[1]));
      })));

    var second = h('li', h('h3', t('fStep2')));
    second.appendChild(p(t(one ? 'fSendsOne' : 'fSends', { n: books.length }), null, { 'data-test': 'ask-sends' }));
    var rows = known(all);
    if (rows.length) {
      second.appendChild(h('ul', { class: 'nb-f-sent', 'data-test': 'ask-sent' }, rows.map(function (e, i) {
        return h('li', h('label', { class: 'nb-f-check' }, h('input', { type: 'checkbox', checked: !a.leave[e.key], 'data-test': 'ask-send-' + (i + 1),
          on: { change: function (ev) { a.leave[e.key] = !ev.target.checked; ui.render(); } } }),
        h('span', h('strong', e.title), ' ' + t(e.rating === 'loved' ? 'fSaidLoved' : e.rating === 'liked' ? 'fSaidLiked' : e.rating === 'ok' ? 'fSaidOk' : e.rating === 'not-for-me' ? 'fSaidNot' : 'fSaidRead') + (e.again === true ? ', ' + t('fSaidAgain') : ''))));
      })));
    }
    var words = h('textarea', { class: 'nb-model-prompt', rows: '10', readonly: true, 'data-test': 'ask-prompt', 'aria-label': t('fWords') }, prompt.text);
    var whole = fold('ask-whole', t('fWords'), words);
    second.appendChild(whole);
    function refresh() { prompt = made(); words.value = prompt.text; words.textContent = prompt.text; a.copied = false; }
    second.appendChild(button('ask-copy', t('fCopy'), function () {
      var text = prompt.text;
      // The books offered are kept with the question, so the answer is checked against what was asked, even next week.
      keep(function (r) { r.asked = { ids: books.map(function (w) { return w.id; }), one: !!one }; });
      ui.copy(text, function (ok) {
        a.copied = ok;
        if (ok) { ui.say(t('fCopied')); return; }
        ui.say(t('fCopyFailed'));
        var fold_ = ui.find('ask-whole'); if (fold_) fold_.open = true;
        ui.select('ask-prompt');
      });
    }));

    var third = h('li', h('h3', t('fStep3')));
    var chats = Nextbook.data.get('services');
    chats = isObj(chats) ? list(chats.chats) : [];
    if (chats.length) {
      third.appendChild(h('div', { class: 'nb-f-tools' }, chats.map(function (c, i) {
        return h('a', { class: 'nb-button nb-button-quiet nb-button-small', href: c.url, 'data-test': 'ask-chat-' + (i + 1) }, t('fOpen', { name: c.name }));
      })));
    }
    third.appendChild(p(t('fStep3Lead')));

    var fourth = h('li', h('h3', t('fStep4')));
    var answer = h('textarea', { class: 'nb-model-answer', rows: '6', 'data-test': 'ask-answer', 'aria-label': t('fAnswer'), placeholder: t('fAnswer'),
      on: { input: function (ev) { a.answer = String(ev.target.value || ''); } } }, a.answer);
    fourth.appendChild(answer);
    fourth.appendChild(button('ask-read', t('fReadAnswer'), function () { readAnswer(String(answer.value || ''), one, books); }));
    if (a.error) fourth.appendChild(p(a.error, 'nb-message nb-message-warn', { role: 'status', 'data-test': 'ask-error' }));
    sec.appendChild(h('ol', { class: 'nb-f-steps' }, first, second, third, fourth));
    return sec;
  }

  // An AI's notes, already checked, into the record. As picks, they also become the set at the top of Pick for me.
  function keepNotes(kept, asPicks) {
    keep(function (x) {
      kept.forEach(function (n) {
        var old = isObj(x.notes[n.id]) ? x.notes[n.id] : {};
        x.notes[n.id] = { from: n.from, why: n.why || old.why || '', like: n.like || old.like || '', skip: n.skip || old.skip || '',
          heavy: n.heavy.length ? n.heavy : list(old.heavy), spoil: n.spoil || old.spoil || '' };
      });
      if (asPicks) {
        x.picks = kept.map(function (n) { return n.id; });
        x.passed = x.passed.filter(function (i) { return x.picks.indexOf(i) === -1; });
      }
    });
  }

  // ---- The person's own agent, beside the app (D59) ----------------------------------------------
  // tools/serve.py --mirror copies `share` to a file the agent reads, and the agent's answer comes back through
  // core/inbox.js to `take`. The page does the choosing arithmetic and the checking, so an agent has the same short
  // list, the same question and the same rules as a chat the person pastes into.
  var shared = { key: '', value: null };
  function share(lent) {
    ui = lent;
    var all = entries(), rec = record();
    // Asked once a second, so the work is done again only when the shelf or the record has changed.
    var key = ui.store().which() + JSON.stringify([rec, all.map(function (e) { return [e.key, e.state, e.rating, e.again]; })]);
    if (shared.key !== key) {
      var books = shortlist(all), ask = function (spoil) { return Nextbook.friend.prompt({ shelf: all, books: books, spoil: spoil }).text; };
      shared = { key: key, value: { ask: ask(false), askSpoil: ask(true), picks: rec.picks, passed: rec.passed, notes: rec.notes } };
    }
    return shared.value;
  }
  // Any book in the list may be named, not only the short list: an agent can search the list for what was asked.
  function take(lent, notes, asPicks) {
    ui = lent;
    var key = KEY + ui.store().which(), before = JSON.stringify(record());
    var r = Nextbook.friend.read(JSON.stringify(list(notes)), { books: ui.pool().works, shelf: entries() });
    if (r.kept.length) keepNotes(r.kept, asPicks);
    return { kept: r.kept.map(function (n) { return n.id; }), dropped: r.dropped, undo: function () {
      mem[key] = JSON.parse(before);
      try { window.localStorage.setItem(key, before); } catch (e) { /* this visit only */ }
    } };
  }

  function readAnswer(text, one, books) {
    var a = visit.ask, rec = record();
    var ids = rec.asked && !one && !rec.asked.one ? list(rec.asked.ids) : [];
    var offered = ids.length ? ids.map(byId).filter(Boolean) : books;
    var r = Nextbook.friend.read(text, { books: offered, shelf: entries() });
    if (!r.kept.length) { a.answer = text; a.error = r.reason; ui.render(); return; }
    keepNotes(r.kept, !one);
    visit.ask = blank().ask;
    visit.blind = null; visit.open = false; visit.turn = 0;
    ui.go(one ? 'book/' + encodeURIComponent(one.id) : 'pick');
    ui.say((one ? t('fGotOne') : t(r.kept.length === 1 ? 'fGotPick' : 'fGot', { n: r.kept.length })) + (r.dropped.length ? ' ' + t('fDropped', { what: r.dropped.join(' ') }) : ''));
  }

  // ---- Lent to the shell -------------------------------------------------------------------------
  var here = 'home';
  function begin(route, lent) {
    ui = lent; h = Nextbook.h;
    if (ui.store().which() !== visit.which) { visit = blank(); visit.which = ui.store().which(); }
    if (route !== 'book' && route !== 'ask' && route !== 'start') here = route;
  }
  function draw(route, arg, lent) {
    begin(route, lent);
    if (route === 'start') return startView();
    if (route === 'pick') return pickView();
    if (route === 'blind') return blindView();
    if (route === 'pair') return pairView();
    if (route === 'path') return pathView();
    if (route === 'short') return shortView();
    if (route === 'never') return neverView();
    if (route === 'argue') return argueView();
    if (route === 'deep') return deepView();
    if (route === 'ask') return askView(arg);
    if (route === 'book') return bookView(arg);
    return homeView();
  }

  Nextbook.screens = { routes: ROUTES, first: 'home', draw: draw, share: share, take: take,
    // Which tab a screen belongs to: a book opened from My books is still in My books.
    tab: function (route) { return (route === 'book' || route === 'start') && here === 'shelf' ? 'shelf' : 'home'; },
    // My books. `list` draws the shell's own rows, for the person who wants the list.
    mine: function (lent, list) { begin('shelf', lent); return mineView(list); },
    // A shelf row's cover, which opens the book's own page.
    rowCover: function (work, test, lent) { ui = lent; h = Nextbook.h; here = 'shelf'; return coverButton(work, test, 'nb-cover-s'); } };

  var WORDS = {
    fAll: 'All matchmakers', fMine: 'My books', fOr: 'or', fAbout: 'About {title}',
    fHomeHead: 'How do you want to find it?',
    fBlind: 'Blind date', fBlindSub: 'Read what it\u2019s like. Then unwrap it.',
    fPair: 'This or that', fPairSub: 'Pick between two, five times. See where you land.',
    fPath: 'A path to a hard book', fPathSub: 'Small steps from a book you loved to one you\u2019ve been putting off.',
    fPick: 'Pick for me', fPickSub: 'Six books, with reasons.', fPickHead: 'Six for you',
    fAsk: 'Ask your AI', fAskSub: 'Like a friend who has read them. Use any chat you have.',
    fSaved: 'Saved for later',
    fShort: 'Something short', fShortSub: 'A book for an evening, a weekend or a week.', fShortHead: 'How long have you got?',
    fTime_evening: 'An evening', fTime_weekend: 'A weekend', fTime_week: 'A week', fHours: '{n} pages. About {h} hours.', fHour: '{n} pages. About an hour.',
    fShortNone: 'Nothing left in the list at this length. Try another.', fShortNote: 'Hours are a guess, at 40 pages an hour. Page counts come from Open Library, and your copy may differ.',
    fNever: 'Somewhere I never go', fNeverSub: 'Shelves you haven\u2019t tried, and a way in.', fNeverHead: 'Shelves you\u2019ve never tried',
    fNeverLead: 'None of the books you told us about come from these. Pick a shelf, and we\u2019ll start with the book most like ones you love.',
    fNeverFew: 'You\u2019ve been to every shelf we have. These are the ones you visit least.', fNeverAll: 'You\u2019ve been everywhere we have. There is no new shelf to send you to.',
    fNeverStart: 'Start with {title}', fNeverOther: 'Try another shelf',
    fArgue: 'Argue with me', fArgueSub: 'A book that sees it differently from one you loved.', fArgueHead: 'Hear the other side', fArgueThis: 'On the other side',
    fArgueWhy: 'What they would argue about', fArgueNext: 'Another argument', fArgueOther: 'Start from another of my books',
    fArgueNeed: 'An argument starts from a book you loved or liked. Add one first.', fArgueNone: 'Nothing in the list argues with your books yet. Add a few more and try again.',
    fArgueAskHead: 'Want a better argument?', fArgueAskLead: 'Ask your AI which book would push back hardest, and why.',
    fArgueQuestion: 'A book that would argue with me. Which of these sees things most differently from {title}, and what would the two disagree about?',
    fDeep: 'Start easy, go deep', fDeepSub: 'Four books on one subject, from a way in to the deep end.', fDeepHead: 'What do you want to go deep on?',
    fDeepLead: 'We\u2019ll line up four books, easiest first. Yours come first in this list.', fDeepMore: 'More subjects', fDeepOther: 'Choose another subject', fDeepOn: 'Four steps into {topic}',
    fDeepNone: 'There are not enough books left on this one for four steps.', fDeepSave: 'Save all four for later', fRung1: 'A way in', fRung2: 'A bit further', fRung3: 'Deeper', fRung4: 'The deep end',
    fDeepNote: 'The order is a guess, from how long each book is, how fast it moves and how old it is.',
    fAddHead: 'Add books', fAddLead: 'Say what you thought of it, or save it for later.', fAdded: 'Added {title}.', fOnMine: 'Already in My books.',
    fKeepCopy: 'These books are kept only in this browser, and a browser can lose them.', fKeepNow: 'Save a copy',
    fMineEmpty: 'Nothing here yet.', fMineFind: 'Find in my books', fViewLabel: 'How to show them', fViewCovers: 'Covers', fViewList: 'List',
    fWallReading: 'Reading now', fWallHold: 'On hold', fWallLoved: 'Loved', fWallLiked: 'Liked', fWallRead: 'Read', fWallStopped: 'Stopped', fWallNot: 'Not for me',
    fWallAll: 'Show all {n}', fWallNone: 'None of your books match \u201c{q}\u201d.', fAgainMark: 'Would read again',
    fStartHead: 'Name three books you\u2019ve read', fStartLead: 'More is better. Then we\u2019ll look for your next one, and tell you why.',
    fStartLabel: 'Title or author', fStartHint: 'Try a book you loved',
    fStartNone: 'Add three books to begin.', fStartMore: '{n} more to go.', fStartOne: 'One more to go.', fStartGo: 'Show me what\u2019s next',
    fNoticeOn: 'Covers, and titles you look up, come from Open Library, a free book site. It can see which ones you ask for. Your list stays in this browser.',
    fNoticeOff: 'Working without Open Library: no covers, and only the books in this copy.',
    fNoticeStop: 'Work without it', fNoticeUse: 'Use it',
    fPracticeOffer: 'Only looking?', fPracticeGo: 'Try it with made-up books', fPracticeNow: 'You\u2019re trying this with a made-up shelf.', fUseMine: 'Use my own books',
    fLoved: 'Loved it', fLiked: 'Liked it', fNot: 'Not for me', fRateLabel: 'How was {title}?', fRemove: 'Remove', fRemoveOne: 'Remove {title}',
    fNoHits: 'No book here matches \u201c{q}\u201d.', fWider: 'Look for \u201c{q}\u201d in Open Library', fTyped: 'Add \u201c{q}\u201d as I typed it',
    fLooking: 'Looking in Open Library\u2026', fLookFailed: 'Open Library did not answer. Try again in a minute, or add the title as you typed it.',
    fNeedBooks: 'Tell us a few books you\u2019ve read first. That is all this has to go on.', fPathNeed: 'A path starts from a book you loved or liked. Add one first.', fAddBooks: 'Add books you\u2019ve read', fAddMore: 'Add more books you\u2019ve read',
    fBecauseLoved: 'Because you loved {title}', fBecauseLiked: 'Because you liked {title}', fBecauseRead: 'Because you read {title}', fBecauseNot: 'Because {title} was not for you', fWhyYou: 'Why this one', fWhatLike: 'What it\u2019s like',
    fNoReason: 'Nothing on your shelf is close to this one. It is here for a change.',
    fPages: '{n} pages', fPace: '{pace} pace', fPagesLine: 'It has {n} pages.',
    fSave: 'Save for later', fSavedOne: 'Saved {title}. It is in My books.', fPass: 'Not this one', fMore: 'Show me six more',
    fUnpass: 'Bring back the {n} books you passed on', fUnpassOne: 'Bring back the book you passed on',
    fFromAi: 'From your AI', fFromList: 'From the list', fAiShort: 'Written by AI.',
    fAskHead: 'Ask an AI that has read them', fAskNudge: 'These reasons come from tags. An AI can say what a book is like, and why it might suit you.',
    fUnwrap: 'Unwrap it', fNotType: 'Not my type', fAnother: 'Another date', fMeet: 'See the book',
    fAiLabel: 'Written by AI from memory. It may get details wrong.', fTagLabel: 'Put together from tags an AI gave this book. It may get details wrong.',
    fCheckedLibrary: 'The kind of book was checked against a library\u2019s own headings.', fCheckedOpen: 'The kind of book was checked against Open Library.',
    fPairHead: 'Which one?', fRound: '{n} of {of}', fNeither: 'Neither', fLanded: 'You landed on {title}', fAgain: 'Play again', fSeeBook: 'See the book',
    fNoWinner: 'No winner this time', fNoWinnerLead: 'You passed on all of them. That helps too. Try another round.', fLeaning: 'You kept choosing {what}.',
    fGoalHead: 'Which book have you been putting off?', fGoalLead: 'Pick one, or look it up. We\u2019ll find two easier books on the way.', fGoalNone: 'No book here matches those words.',
    fPathHead: 'Two books on the way to {title}', fPathNone: 'No path to {title} yet', fYouLoved: 'You loved', fYouLiked: 'You liked', fThen: 'Then', fGoing: 'Where you\u2019re going',
    fLonger: 'longer', fSlower: 'slower', fThisOne: 'This one is {what}.', fStartWith: 'Start with {title}', fSavePath: 'Save these three for later', fPathSaved: 'Saved. They are in My books.',
    fFromWhere: 'Start from another book', fOtherGoal: 'Choose another book to reach',
    fSkipIf: 'Skip it if', fHeavy: 'Heavy topics', fSpoil: 'Spoil me: the whole story', fWrong: 'This is wrong', fWrongDone: 'Taken away. You can ask your AI again any time.',
    fSeriesN: 'Book {n} of {name}', fSeries: 'Part of {name}',
    fLibrary: 'Find it at the library', fReadAsk: 'Read it already?', fReadLabel: 'You\u2019ve read {title}', fAgainChip: 'I\u2019d read it again', fWouldAgain: 'You\u2019ve read it, and you\u2019d read it again.', fAgainHead: 'To read again', fSaidAgain: 'would read again',
    fToldLoved: 'Read, and loved: {title}.', fToldLiked: 'Read, and liked: {title}.', fToldNot: 'Read, and not for you: {title}.', fToldAgain: 'You\u2019d read {title} again. It is under To read again.',
    fHowWas: 'How was it?', fSoFar: 'How is it so far?', fOk: 'It was OK', fTaken: 'Took {title} off your books.', fUnknown: 'We only have the title of this one, so there is nothing to say about it yet.', fTakeOff: 'Take it off my books', fNear: 'Close to this one',
    fNoBook: 'That book is not in this copy', fNoBookLead: 'The link may come from another copy of Nextbook.',
    fAskOneHead: 'What would a friend say?', fAskOneLead: 'Ask your AI what this one is like, and whether it suits you.', fAskOneTitle: 'Ask your AI about {title}',
    fSpoilHead: 'Like to know the ending first?', fSpoilLead: 'Ask your AI for the whole story.', fSpoilAsk: 'Spoil me',
    fAskLead: 'You copy a question into any AI chat, then paste the answer back here. Nothing goes anywhere until you do.',
    fStep1: 'What to ask', fAfter: 'What are you after today? (You can leave this empty)', fAfterHint: 'Something funny for a long train ride',
    fSpoilers: 'Spoilers', fSpoilNo: 'No spoilers, please', fSpoilYes: 'Spoil me: tell me the whole story',
    fStep2: 'What the AI will see', fSends: 'The books you tick here, what you thought of them, and {n} books from the list to choose from. Your name is not in it.', fSendsOne: 'This book, plus the books you tick here and what you thought of them. Your name is not in it.',
    fSaidLoved: 'loved', fSaidLiked: 'liked', fSaidOk: 'OK', fSaidNot: 'not for me', fSaidRead: 'read', fWords: 'See every word', fCopy: 'Copy the question',
    fCopied: 'Copied. Paste it into your chat.', fCopyFailed: 'This browser would not copy. The words are selected: copy them yourself.',
    fStep3: 'Paste it into your chat', fStep3Lead: 'Any AI chat works. When it answers, copy the whole answer.', fOpen: 'Open {name}',
    fStep4: 'Paste the answer here', fAnswer: 'The AI\u2019s answer', fReadAnswer: 'Read the answer',
    fGot: 'Your AI picked {n} books.', fGotPick: 'Your AI picked 1 book.', fGotOne: 'Your AI\u2019s note is on the page.', fDropped: 'Left out: {what}'
  };
  Nextbook.strings = Nextbook.strings || {};
  Object.keys(WORDS).forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(Nextbook.strings, k)) Nextbook.strings[k] = WORDS[k]; });
})(window);
