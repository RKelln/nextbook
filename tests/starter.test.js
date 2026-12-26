'use strict';
// The big starting list (data/starter.json) and how it joins the slice.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { load, root } = require('./_load.js');

const CORE = ['app/core/base.js', 'app/core/slice.js', 'app/data/slice.js', 'app/data/tags.js'];
const withStarter = () => load(CORE.concat('app/data/starter.js'));
const STARTER = JSON.parse(fs.readFileSync(path.join(root, 'data/starter.json'), 'utf8'));

test('starter: joins the slice, and a book in both is one work that keeps the slice key', () => {
  const small = load(CORE).pool.load();
  const big = withStarter().pool.load();
  assert.strictEqual(small.ok && big.ok, true);
  assert.ok(big.works.length > 1500, 'the big list is there: ' + big.works.length);
  const pairs = big.works.map((w) => w.title.toLowerCase() + '|' + w.authorKey);
  assert.strictEqual(new Set(pairs).size, pairs.length, 'no book twice');
  const station = big.byGroupKey['pack:station-eleven'];
  assert.ok(station.cover, 'the slice book gains a cover');
  assert.strictEqual(big.byGroupKey['starter:station-eleven'], station, 'and answers to both keys');
  assert.strictEqual(station.recordId, undefined, 'our own id is never taken for a catalogue record');
  const shelves = (w) => JSON.stringify(w.facets.filter((f) => f.startsWith('section:')));
  assert.strictEqual(shelves(station), shelves(small.byGroupKey['pack:station-eleven']), 'the slice says where it is shelved');
});

test('starter: every book can be suggested with a reason, and every facet has words', () => {
  const ids = new Set();
  for (const w of STARTER.works) {
    assert.ok(w.title && w.author && w.authorKey, w.id);
    assert.ok(!ids.has(w.id), 'one id each: ' + w.id);
    ids.add(w.id);
    assert.ok(w.facets.some((f) => /^(genre|topic):/.test(f)), w.id + ' has a genre or a topic');
    assert.ok(['', 'library', 'openlibrary'].includes(w.checked), w.id);
    w.facets.forEach((f) => assert.ok(STARTER.facets[f] && STARTER.facets[f].label, f));
    ['description', 'jacket', 'rating'].forEach((k) => assert.ok(!(k in w), 'no blurb field'));
  }
});

test('starter: a list with another schema is ignored, not half read', () => {
  const nb = load(CORE);
  nb.data.put('starter', { schema: 'nextbook/other', works: STARTER.works.slice(0, 5) });
  assert.strictEqual(nb.pool.load().works.length, 60);
});

test('starter: typing a known title finds it', () => {
  const nb = withStarter();
  assert.strictEqual(nb.pool.match('The Berry Pickers', 'Amanda Peters').title, 'The Berry Pickers');
});
