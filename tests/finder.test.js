'use strict';
// The matchmaker screens in a small DOM: the first visit, the promises about what is sent, and the answer coming back.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { root } = require('./_load.js');
const { createDocument, byTest, withPrefix } = require('./fakedom.js');

const CORE = ['base', 'slice', 'score', 'reason', 'links', 'contract', 'seam', 'friend', 'match', 'store', 'net', 'inbox', 'finder'];
const source = {};
const code = (rel) => (source[rel] = source[rel] || new vm.Script(fs.readFileSync(path.join(root, rel), 'utf8'), { filename: rel }));

function memory(start) {
  const map = new Map(Object.entries(start || {}));
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
}
function open(opts) {
  const o = opts || {};
  const doc = createDocument();
  const app = doc.createElement('main');
  app.setAttribute('id', 'app');
  doc.body.appendChild(app);
  const window = { console, setTimeout, clearTimeout, document: doc, location: { hash: o.hash || '' }, addEventListener() {}, scrollTo() {},
    localStorage: o.storage || memory(), fetch: o.fetch || (() => { throw new Error('no request was expected'); }),
    navigator: { clipboard: { writeText: (t) => { window.copied = t; return Promise.resolve(); } } } };
  window.window = window;
  const ctx = vm.createContext(window);
  CORE.forEach((n) => code('app/core/' + n + '.js').runInContext(ctx));
  ['slice', 'tags', 'practice', 'starter', 'services'].forEach((n) => code('app/data/' + n + '.js').runInContext(ctx));
  if (o.workshop) window.Nextbook.data.put('workshop', { workshop: true });
  if (o.inbox) window.Nextbook.data.put('inbox', o.inbox);
  code('app/core/shell.js').runInContext(ctx);
  const T = (name) => { const el = byTest(doc, name); assert.ok(el, 'nothing on the page is called ' + name); return el; };
  const type = (name, value) => { const el = T(name); el.value = value; el.dispatch('input', { target: el, preventDefault() {} }); };
  return { window, nb: window.Nextbook, doc, app, T, type, has: (name) => !!byTest(doc, name), text: () => app.textContent };
}
function threeBooks(page) {
  [['station eleven', 'loved'], ['left hand of darkness', 'loved'], ['braiding sweetgrass', 'liked']].forEach(([q, r]) => {
    page.type('start-search', q);
    page.T('start-add-1-' + r).click();
  });
}
const settle = () => new Promise((r) => setTimeout(r, 5));

test('F1: a first visit opens on the person\'s own empty shelf and asks for three books; the third does not whisk it away', () => {
  const page = open();
  assert.match(page.text(), /Name three books/);
  assert.match(page.T('start-count').textContent, /Add three books/);
  threeBooks(page);
  assert.match(page.text(), /Name three books/);
  page.T('start-go').click();
  assert.match(page.text(), /How do you want to find it\?/);
  const saved = JSON.parse(page.window.localStorage.getItem('nextbook-own-v1')).entries;
  assert.deepStrictEqual(saved.map((e) => [e.title, e.state, e.rating]),
    [['Station Eleven', 'read', 'loved'], ['The Left Hand of Darkness', 'read', 'loved'], ['Braiding Sweetgrass', 'read', 'liked']]);
});

test('F2: someone who chose the practice shelf before still opens on it', () => {
  const page = open({ storage: memory({ 'nextbook-which-v1': '"practice"' }) });
  assert.match(page.text(), /How do you want to find it\?/);
  assert.ok(page.has('home-practice'));
});

test('F3: typing asks nobody; the button asks Open Library for those words only; an unknown book comes back with subjects', async () => {
  const asked = [];
  const docs = [{ key: '/works/OL1W', title: 'A Quite Unknown Book', author_name: ['A. Writer'], first_publish_year: 1999, cover_i: 12, subject: ['Friendship', 'Fiction'] },
    { key: 'javascript:x', title: 'Bad key' }];
  const page = open({ fetch: (url, init) => { asked.push({ url, init }); return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify({ docs })) }); } });
  page.type('start-search', 'quite unknown book');
  assert.strictEqual(asked.length, 0);
  page.T('start-wider').click();
  await settle(); await settle();
  assert.strictEqual(asked.length, 1);
  assert.match(asked[0].url, /^https:\/\/openlibrary\.org\/search\.json\?q=quite%20unknown%20book&/);
  assert.strictEqual(asked[0].init.credentials, 'omit');
  assert.ok(!/Bad key/.test(page.text()));
  page.T('start-add-1-loved').click();
  const e = JSON.parse(page.window.localStorage.getItem('nextbook-own-v1')).entries[0];
  assert.strictEqual(e.book.title, 'A Quite Unknown Book');
  assert.ok(e.book.facets.includes('topic:friendship'));
});

test('F4: "Work without it" means no covers and no search, and it is remembered', () => {
  const page = open();
  page.T('start-books').click();
  assert.strictEqual(page.nb.net.books.on(), false);
  page.type('start-search', 'station eleven');
  assert.ok(!page.has('start-wider'));
  assert.strictEqual(page.nb.net.books.cover(123), null);
  assert.strictEqual(open({ storage: page.window.localStorage }).nb.net.books.on(), false);
});

test('F5: a workshop copy opens on the practice shelf and contacts nobody', () => {
  const page = open({ workshop: true });
  assert.match(page.text(), /How do you want to find it\?/);
  assert.strictEqual(page.nb.net.books.on(), false);
  assert.ok(!page.has('home-own') && !page.has('foot-practice'));
});

test('F6: a wrapped book is nowhere on the page or in the address until it is unwrapped', () => {
  const page = open();
  threeBooks(page); page.T('start-go').click();
  page.T('home-blind').click();
  const before = page.text();
  const attributes = page.doc.querySelectorAll('[data-test]').map((e) => JSON.stringify(e.attributes)).join(' ');
  page.T('blind-open').click();
  const title = page.doc.getElementById('nb-f-title').textContent;
  assert.ok(title && !before.includes(title) && !attributes.includes(title), title);
  assert.strictEqual(page.window.location.hash, '#blind');
});

test('F7: what the page says will be sent is what is sent; an unticked book is left out', async () => {
  const page = open();
  threeBooks(page); page.T('start-go').click();
  page.T('home-ask').click();
  assert.match(page.T('ask-sent').textContent, /Station Eleven loved/);
  const box = page.T('ask-send-1');
  box.checked = false;
  box.dispatch('change', { target: box });
  page.T('ask-copy').click();
  await settle();
  assert.ok(!/Station Eleven/.test(page.window.copied));
  assert.match(page.window.copied, /The Left Hand of Darkness by Ursula K\. Le Guin: loved/);
  assert.strictEqual(page.window.copied, page.T('ask-prompt').value || page.T('ask-prompt').textContent);
});

test('F8: an answer becomes picks and a note, spoilers stay shut, and "This is wrong" takes it away', async () => {
  const page = open();
  threeBooks(page); page.T('start-go').click();
  page.T('home-ask').click();
  page.T('ask-copy').click();
  await settle();
  const asked = JSON.parse(page.window.localStorage.getItem('nextbook-finder-v1:own')).asked.ids;
  const answer = page.T('ask-answer');
  answer.value = 'no idea';
  page.T('ask-read').click();
  assert.ok(page.has('ask-error'));
  const again = page.T('ask-answer');
  again.value = JSON.stringify([{ id: asked[0], from: 'Station Eleven', why: 'Both wander.', like: 'A calm one.', skip: 'Skip it if you hurry.', heavy: ['grief'], spoil: 'They all go home.' }, { id: 'made-up', why: 'x' }]);
  page.T('ask-read').click();
  assert.match(page.text(), /Your AI picked 1 book\. Left out: made-up/);
  assert.match(page.T('pick-card-ai-1').textContent, /Because you loved Station Eleven\. Both wander\.Written by AI/);
  page.T('pick-open-ai-1').click();
  assert.match(page.T('book-spoil').textContent, /They all go home/);
  assert.strictEqual(page.T('book-spoil').getAttribute('open'), null);
  assert.strictEqual(page.T('book-heavy').getAttribute('open'), null);
  page.T('book-wrong').click();
  assert.ok(!/Both wander/.test(page.text()));
});

test('F9: This or that ends on a book the person chose, and "neither" five times ends kindly', () => {
  const page = open();
  threeBooks(page); page.T('start-go').click();
  page.T('home-pair').click();
  let last = '';
  for (let i = 0; i < 5; i++) { last = page.T('pair-b').childNodes[1].textContent; page.T('pair-b').click(); }
  assert.ok(page.text().includes('You landed on ' + last), last);
  page.T('pair-again').click();
  for (let i = 0; i < 5; i++) page.T('pair-neither').click();
  assert.match(page.text(), /No winner this time/);
});

test('F10: every way works for a shelf of only typed-in books, and a strange address is a plain sentence', () => {
  const storage = memory({ 'nextbook-which-v1': '"own"', 'nextbook-own-v1': JSON.stringify({ schema: 'nextbook/shelf-1',
    entries: ['One', 'Two', 'Three'].map((t) => ({ key: 't:' + t, title: 'Unheard ' + t, author: '', state: 'read', rating: 'loved', updated: '2026-01-01' })) }) });
  ['home', 'pick', 'blind', 'pair', 'path', 'short', 'never', 'argue', 'deep', 'ask', 'start', 'shelf', 'book/t:One'].forEach((r) => {
    const page = open({ storage, hash: '#' + r });
    assert.ok(page.text().length > 100, r);
    assert.ok(!/undefined|\[object|NaN/.test(page.text()), r);
  });
  ['#book/nothing', '#book/%E0%A4%A', '#ask/nothing'].forEach((hash) => assert.ok(open({ storage, hash }).text().length > 100, hash));
  assert.ok(withPrefix(open({ storage, hash: '#pick' }).doc, 'pick-card-').length >= 6);
});

const entriesOf = (page) => JSON.parse(page.window.localStorage.getItem('nextbook-own-v1')).entries;
const cards = (page) => [1, 2, 3, 4, 5, 6].map((i) => page.T('pick-title-' + i).textContent);
function playing(way) { const page = open(); threeBooks(page); page.T('start-go').click(); page.T('home-' + way).click(); return page; }

test('F11: one press on a pick says "read it, loved it"; only that card changes, and Undo puts it back', () => {
  const page = playing('pick');
  const before = cards(page);
  page.T('pick-read-2-loved').click();
  const e = entriesOf(page).find((x) => x.title === before[1]);
  assert.deepStrictEqual([e.state, e.rating, e.again], ['read', 'loved', undefined]);
  const after = cards(page);
  assert.ok(!before.includes(after[1]));
  assert.deepStrictEqual(after.filter((_, i) => i !== 1), before.filter((_, i) => i !== 1), 'the other five hold still');
  page.T('message-undo').click();
  assert.strictEqual(entriesOf(page).length, 3);
  page.T('pick-more').click();
  assert.ok(cards(page).every((c) => !after.includes(c)), 'six more are six new ones');
});

test('F12: in This or that, "I would read it again" is a pick and can win; "loved it" swaps the book and keeps the round', () => {
  const page = playing('pair');
  const title = (side) => page.T('pair-' + side).childNodes[1].textContent;
  const a = title('a'), b = title('b');
  page.T('pair-a-read-loved').click();
  assert.match(page.T('pair-round').textContent, /1 of 5/);
  assert.notStrictEqual(title('a'), a);
  assert.strictEqual(title('b'), b);
  page.T('message-undo').click();
  assert.strictEqual(title('a'), a);
  page.T('pair-a-read-again').click();
  assert.match(page.T('pair-round').textContent, /2 of 5/);
  assert.strictEqual(title('a'), a, 'the pick stays on the table');
  for (let i = 0; i < 4; i++) page.T('pair-a').click();
  assert.ok(page.text().includes('You landed on ' + a));
  assert.match(page.text(), /you\u2019d read it again/);
  page.T('f-back').click();
  assert.ok(page.has('home-again-1'));
  assert.strictEqual(entriesOf(page).find((x) => x.title === a).again, true);
});

test('F13: "neither" in the last round lands on nothing, whatever was kept before', () => {
  const page = playing('pair');
  for (let i = 0; i < 4; i++) page.T('pair-a').click();
  page.T('pair-neither').click();
  assert.match(page.text(), /No winner this time/);
});

test('F14: would-read-again is kept apart on My books, told to the AI, and ends with "not for me"', async () => {
  const page = playing('ask');
  page.nb.shell.go('shelf');
  page.T('mine-view-list').click();
  page.T('shelf-again-1').click();
  page.T('shelf-filter-again').click();
  assert.strictEqual(withPrefix(page.doc, 'shelf-remove-').length, 1);
  page.nb.shell.go('ask');
  page.T('ask-copy').click();
  await settle();
  const e = entriesOf(page).find((x) => x.again);
  assert.ok(page.window.copied.includes(e.title + ' by ' + e.author + ': loved, would read again'));
  assert.ok(page.T('ask-sent').textContent.includes('would read again'));
  page.nb.shell.go('shelf');
  page.T('shelf-rating-1-not-for-me').click();
  assert.ok(!entriesOf(page).some((x) => x.again));
});

test('F15: My books is a wall of covers in reading order, and everything about a book is one press away', () => {
  const page = playing('pick');
  page.T('pick-save-1').click();
  page.nb.shell.go('shelf');
  assert.deepStrictEqual(withPrefix(page.doc, 'mine-group-').map((e) => e.getAttribute('data-test').slice(11)), ['want', 'loved', 'liked']);
  assert.ok(!page.has('shelf-remove-1'), 'no row of controls on the wall');
  page.T('mine-1').click();
  const radio = page.T('shelf-state-1-reading');
  radio.checked = true;
  radio.dispatch('change', { target: radio });
  assert.match(page.text(), /How is it so far\?/);
  page.T('book-rate-ok').click();
  const e = entriesOf(page).find((x) => x.state === 'reading');
  assert.strictEqual(e.rating, 'ok');
  page.T('f-back').click();
  assert.strictEqual(page.window.location.hash, '#shelf');
  assert.ok(page.has('mine-group-reading'));
});

test('F16: a book typed by hand has a page too, can be taken off, and Undo brings it back', () => {
  const page = playing('pick');
  page.nb.net.books.set(false);
  page.nb.shell.go('shelf');
  page.T('mine-add').click();
  assert.ok(!page.has('start-list'), 'the whole shelf is not listed again');
  page.type('start-search', 'zzz my cousin wrote this');
  page.T('start-typed').click();
  assert.match(page.text(), /We only have the title/);
  page.T('book-remove').click();
  assert.strictEqual(page.window.location.hash, '#shelf');
  assert.strictEqual(entriesOf(page).length, 3);
  page.T('message-undo').click();
  assert.strictEqual(entriesOf(page).length, 4);
});

test('F17: a long shelf shows some of each group, all when asked, and finds one by a word', () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ key: 't:b' + i, title: 'Book number ' + i, author: '', state: 'read', rating: 'loved', updated: '2026-01-01' }));
  const page = open({ hash: '#shelf', storage: memory({ 'nextbook-which-v1': '"own"', 'nextbook-own-v1': JSON.stringify({ schema: 'nextbook/shelf-1', entries: many }) }) });
  const tiles = () => withPrefix(page.doc, 'mine-').filter((e) => /^mine-\d+$/.test(e.getAttribute('data-test'))).length;
  assert.strictEqual(tiles(), 24);
  page.T('mine-all-loved').click();
  assert.strictEqual(tiles(), 60);
  page.type('mine-search', 'number 42');
  assert.strictEqual(tiles(), 1);
  page.type('mine-search', 'nothing like it');
  assert.ok(page.has('mine-none'));
});

test('F18: Something short keeps to the length asked for, and says how long that is', () => {
  const page = playing('short');
  [['evening', 0, 140], ['weekend', 141, 240], ['week', 241, 340]].forEach(([name, lo, hi]) => {
    page.T('short-' + name).click();
    const pages = [...page.T('short-list').textContent.matchAll(/(\d+) pages\. About/g)].map((m) => Number(m[1]));
    assert.strictEqual(pages.length, 6, name);
    pages.forEach((n) => assert.ok(n >= lo && n <= hi, name + ' ' + n));
  });
});

test('F19: Somewhere I never go offers only shelves with none of their books, and stays on one while they answer', () => {
  const page = playing('never');
  const offered = withPrefix(page.doc, 'never-').map((e) => e.textContent).join(' ');
  assert.ok(offered.length > 50);
  assert.ok(!/science fiction shelves/i.test(offered), 'two of the three books are from there');
  page.T('never-1').click();
  const title = page.doc.getElementById('nb-f-title').textContent;
  page.T('pick-read-never-1-loved').click();
  assert.strictEqual(page.doc.getElementById('nb-f-title').textContent, title);
  page.T('never-back').click();
  assert.ok(!withPrefix(page.doc, 'never-').some((e) => e.textContent.includes(title)), 'they have been there now');
});

test('F20: "I\u2019d read it again" on a book with no rating says loved, and leaves a rating that is there alone', () => {
  const page = playing('pick');
  page.nb.shell.go('shelf');
  page.T('mine-view-list').click();
  page.T('shelf-rating-1-' + entriesOf(page)[0].rating).click();
  assert.strictEqual(entriesOf(page)[0].rating, null);
  page.T('shelf-again-1').click();
  assert.strictEqual(entriesOf(page)[0].rating, 'loved');
  page.T('shelf-rating-1-ok').click();
  assert.deepStrictEqual([entriesOf(page)[0].rating, entriesOf(page)[0].again], ['ok', true]);
});

test('F21: Argue with me sets a book they loved against one on the same subject, and moves on when asked', () => {
  const page = playing('argue');
  const pair = () => page.T('argue-pair').textContent;
  assert.match(pair(), /You loved/);
  assert.match(page.T('argue-why').textContent, /Both are about .*Yours is an? .*This one is an? /);
  const first = pair();
  page.T('argue-next').click();
  assert.notStrictEqual(pair(), first);
  page.T('argue-other').click();
  assert.notStrictEqual(pair().slice(0, 30), first.slice(0, 30), 'another of their books');
  page.T('argue-ask').click();
  assert.match(page.T('ask-question').getAttribute('value'), /argue with me/);
});

test('F22: Start easy, go deep lines up four that hold still when one is already read, and saves them all', () => {
  const page = playing('deep');
  page.T('deep-1').click();
  const ids = () => [1, 2, 3, 4].map((i) => page.T('deep-open-' + i).getAttribute('aria-label'));
  const before = ids();
  assert.strictEqual(new Set(before).size, 4);
  page.T('deep-read-2-liked').click();
  const after = ids();
  assert.ok(!after.includes(before[1]));
  assert.strictEqual(after.filter((x) => before.includes(x)).length, 3);
  page.T('deep-save').click();
  assert.strictEqual(entriesOf(page).filter((e) => e.state === 'want').length, 4);
});

test('F23: a shelf worth keeping is asked about once, quietly, and not again after a copy is saved', () => {
  const many = (n) => JSON.stringify({ schema: 'nextbook/shelf-1', entries: Array.from({ length: n }, (_, i) => ({ key: 't:b' + i, title: 'Book ' + i, author: '', state: 'read', rating: 'loved', updated: '2026-01-01' })) });
  const at = (n, more) => open({ hash: '#shelf', storage: memory({ 'nextbook-which-v1': '"own"', 'nextbook-own-v1': many(n), ...more }) });
  assert.ok(!at(4).has('mine-keep'), 'too few to nag about');
  const page = at(12);
  page.T('mine-save-copy').click();
  assert.ok(!page.has('mine-keep'));
  assert.ok(!at(12, { 'nextbook1:saved-copy': new Date().toISOString().slice(0, 10) }).has('mine-keep'));
  assert.ok(at(12, { 'nextbook1:saved-copy': '2020-01-01' }).has('mine-keep'));
});

test('F24: an agent gets the question the page would ask, and its picks open with a reason, a note of what was left out, and one Undo', () => {
  const shelf = JSON.stringify({ schema: 'nextbook/shelf-1', entries: [{ key: 'w:pack:station-eleven', id: 'station-eleven', groupKey: 'pack:station-eleven', title: 'Station Eleven', author: 'Emily St. John Mandel', state: 'read', rating: 'loved', updated: '2026-01-01T00:00:00Z' }] });
  const storage = memory({ 'nextbook-which-v1': '"own"', 'nextbook-own-v1': shelf });
  const say = (id) => ({ id, from: 'Station Eleven', why: 'Both wander.', like: 'Calm.', skip: '', heavy: [] });
  const inbox = { schema: 'nextbook/inbox-1', id: 'n1', which: 'own', records: [], picks: [say('piranesi'), say('s-educated'), say('made-up')] };
  const first = open({ storage });
  first.nb.shell.ready = true;
  const sent = first.nb.shell.shelfSnapshot();
  assert.match(sent.finder.ask, /Station Eleven by Emily St\. John Mandel: loved/);
  assert.ok(!/"spoil"/.test(sent.finder.ask) && /"spoil"/.test(sent.finder.askSpoil));
  assert.strictEqual(first.nb.shell.shelfSnapshot().finder, sent.finder, 'not worked out again when nothing changed');

  const page = open({ storage, inbox, hash: '#home' });
  assert.strictEqual(page.window.location.hash, '#pick');
  assert.match(page.T('pick-ai').textContent, /Both wander/);
  assert.match(page.text(), /Your AI picked 2 books\. Left out: made-up/);
  page.nb.shell.ready = true;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(page.nb.shell.shelfSnapshot().helper)), { id: 'n1', error: '', count: 0, kept: 0, picked: 2, reasons: ['made-up is not one of the books offered.'] });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(page.nb.shell.shelfSnapshot().applied)), ['n1']);
  page.T('message-undo').click();
  assert.ok(!page.has('pick-ai'));
  assert.strictEqual(open({ storage, inbox, hash: '#home' }).window.location.hash, '#home', 'read once');
});

test('F25: a note written for one shelf is never put on the other, and waits', () => {
  const storage = memory({ 'nextbook-which-v1': '"practice"' });
  const inbox = { schema: 'nextbook/inbox-1', id: 'n2', which: 'own', records: [{ key: 't:x|y', title: 'X', author: 'Y', state: 'read', updated: '2026-01-01T00:00:00Z' }] };
  const page = open({ storage, inbox, hash: '#shelf' });
  assert.match(page.T('inbox-said').textContent, /for your other shelf/);
  assert.ok(!storage.map.has('nextbook-inbox-applied-v1'));
});

test('F26: words about a book they asked about open that book and leave the picks alone', () => {
  const storage = memory({ 'nextbook-which-v1': '"practice"', 'nextbook-finder-v1:practice': JSON.stringify({ notes: {}, picks: ['s-educated'], passed: [] }) });
  const page = open({ storage, hash: '#home', inbox: { schema: 'nextbook/inbox-1', id: 'n3', which: 'practice', records: [], notes: [{ id: 'piranesi', like: 'A calm maze.', spoil: 'He gets out.' }] } });
  assert.strictEqual(page.window.location.hash, '#book/piranesi');
  assert.match(page.T('book-note').textContent, /A calm maze/);
  assert.deepStrictEqual(JSON.parse(storage.map.get('nextbook-finder-v1:practice')).picks, ['s-educated']);
});
