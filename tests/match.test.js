'use strict';
// The matchmakers' arithmetic (core/match.js), on the real list.
const test = require('node:test');
const assert = require('node:assert');
const { load } = require('./_load.js');
const nb = load(['app/core/base.js', 'app/core/slice.js', 'app/core/score.js', 'app/core/friend.js', 'app/core/match.js',
  'app/data/slice.js', 'app/data/tags.js', 'app/data/starter.js']);
const pool = nb.pool.load();
const plain = (v) => JSON.parse(JSON.stringify(v));
const work = (title) => pool.works.find((w) => w.title === title);
const entry = (title, rating) => ({ title, rating, state: 'read', work: work(title) });
const SHELF = [entry('Station Eleven', 'loved'), entry('The Left Hand of Darkness', 'loved'), entry('Braiding Sweetgrass', 'liked'), entry('Atomic Habits', 'not-for-me')];

test('match: a reason names a book the person liked, and never one that was not for them', () => {
  const r = nb.match.because(work('Sea of Tranquility'), SHELF, pool.facets);
  assert.strictEqual(r.entry.title, 'Station Eleven');
  assert.match(r.text, /^Same author\. Both are quiet/);
  assert.strictEqual(nb.match.because(work('Sea of Tranquility'), [entry('Atomic Habits', 'not-for-me')], pool.facets), null);
});

test('match: nearly every book in the list can be described in one plain line without its title', () => {
  const lines = pool.works.map((w) => [w, nb.match.like(w, pool.facets)]);
  assert.ok(lines.filter((x) => !x[1]).length < pool.works.length * 0.02);
  lines.filter((x) => x[1]).forEach(([w, text]) => {
    assert.match(text, /^An? [^.]+\.( It moves[^.]+\.)?$/, w.title);
    assert.ok(!/undefined|null|-/.test(text), w.title + ': ' + text);
  });
});

test('match: six picks are six writers, at most two of them already on the shelf', () => {
  const six = nb.match.vary(nb.friend.shortlist(SHELF, pool), SHELF, 6);
  assert.strictEqual(new Set(six.map((w) => w.authorKey)).size, 6);
  const mine = SHELF.map((e) => e.work.authorKey);
  assert.ok(six.filter((w) => mine.includes(w.authorKey)).length <= 2);
});

test('match: a path has two new books between, asks no more than the goal, and is the same each time', () => {
  const from = work('The Left Hand of Darkness'), to = work('North Woods');
  const steps = nb.match.path(from, to, pool.works);
  assert.strictEqual(steps.length, 2);
  steps.forEach((w) => {
    assert.ok(w.id !== from.id && w.id !== to.id);
    assert.ok(nb.match.effort(w) <= nb.match.effort(to) + 0.15, w.title);
    assert.ok(nb.match.both(from, w, pool.facets) || nb.match.both(w, to, pool.facets));
  });
  assert.deepStrictEqual(plain(nb.match.path(from, to, pool.works)).map((w) => w.id), plain(steps).map((w) => w.id));
  assert.deepStrictEqual(plain(nb.match.path(null, to, pool.works)), []);
});

test('match: another catalogue\'s subjects become our own words only', () => {
  const got = plain(nb.match.facetsFrom(['Science fiction', 'Fiction, science fiction, general', 'Friendship', 'Nonsense heading', 'History and criticism'], pool.facets));
  assert.ok(got.includes('genre:speculative') && got.includes('topic:friendship'));
  assert.ok(!got.includes('topic:history'), 'criticism is about books, not in them');
  got.forEach((f) => assert.ok(pool.facets[f], f));
});

test('match: places never visited come before any other, and a shelf of children\'s books goes by kinds of book', () => {
  const places = plain(nb.match.places(SHELF, pool.works, pool.facets));
  assert.ok(places.length > 3);
  places.forEach((x) => { assert.strictEqual(x.count, 0); assert.ok(!SHELF.some((e) => e.work.facets.includes(x.facet)), x.facet); });
  assert.ok(!places.some((x) => /children|teen/.test(x.facet)));
  const child = pool.works.filter((w) => w.audience === 'JUVENILE').slice(0, 3).map((w) => entry(w.title, 'loved'));
  plain(nb.match.places(child, pool.works, pool.facets)).forEach((x) => assert.match(x.facet, /^genre:/));
  assert.match(nb.match.placeName('section:500', pool.facets), /^The science shelves/);
});

test('match: someone who has read from everywhere gets the three they visit least', () => {
  const sections = [...new Set(pool.works.flatMap((w) => w.facets.filter((f) => f.startsWith('section:'))))];
  const all = sections.map((f) => entry(pool.works.find((w) => w.facets.includes(f) && work(w.title) === w).title, 'loved'));
  assert.strictEqual(nb.match.places(all, pool.works, pool.facets).length, 3);
});

test('match: an argument shares a subject and differs in mood or in being true, and never quarrels over nothing', () => {
  const from = work('Station Eleven');
  const sides = nb.match.argue(from, pool.works, pool.facets);
  assert.ok(sides.length > 20);
  const facet = (w, k) => w.facets.filter((f) => f.startsWith(k + ':'));
  sides.forEach(({ work: w, text }) => {
    assert.ok(facet(w, 'topic').some((f) => from.facets.includes(f)), w.title);
    assert.ok(w.contentType !== from.contentType || facet(w, 'mood').some((m) => !from.facets.includes(m)), w.title);
    assert.ok(!/undefined|null|  /.test(text), text);
  });
});

test('match: a ladder climbs, from four writers, and a thin subject has none', () => {
  const adult = pool.works.filter((w) => w.audience === 'ADULT');
  Object.keys(pool.facets).filter((f) => f.startsWith('topic:')).forEach((topic) => {
    const steps = nb.match.ladder(topic, adult.filter((w) => w.facets.includes(topic)));
    if (!steps.length) return;
    assert.strictEqual(new Set(steps.map((w) => w.authorKey)).size, steps.length, topic);
    for (let i = 1; i < steps.length; i++) assert.ok(nb.match.effort(steps[i]) >= nb.match.effort(steps[i - 1]), topic);
  });
  assert.strictEqual(nb.match.ladder('topic:nature', adult.slice(0, 5)).length, 0);
});

test('match: hopeful against dark is a clash; a book with no such mood is not said to have one', () => {
  assert.ok(nb.match.argue(work('Station Eleven'), pool.works, pool.facets)[0].clash);
  assert.ok(!nb.match.argue(work('The Dispossessed'), pool.works, pool.facets).some((x) => x.clash));
});
