'use strict';
// The friend (D50, D51): the short list, the prompt that carries titles, and the reader that trusts none of the answer.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { load, root } = require('./_load.js');

const nb = load(['app/core/base.js', 'app/core/slice.js', 'app/core/score.js', 'app/core/friend.js',
  'app/data/slice.js', 'app/data/tags.js', 'app/data/starter.js']);
const pool = nb.pool.load();
const plain = (v) => JSON.parse(JSON.stringify(v));
const entry = (title, author, rating, state) => {
  const work = nb.pool.match(title, author);
  return { title, author, rating: rating || null, state: state || 'read', work };
};
const SHELF = [entry('Station Eleven', 'Emily St. John Mandel', 'loved'), entry('The Left Hand of Darkness', 'Ursula K. Le Guin', 'loved'),
  entry('Braiding Sweetgrass', 'Robin Wall Kimmerer', 'liked'), entry('Atomic Habits', 'James Clear', 'not-for-me'),
  entry('Orbital', 'Samantha Harvey', null, 'want')];
const books = nb.friend.shortlist(SHELF, pool);
const note = (id, more) => Object.assign({ id, from: 'Station Eleven', why: 'Both are quiet.', like: 'A quiet book.', skip: 'Skip it if you want speed.', heavy: [] }, more);

test('friend: the short list is forty varied books the person does not have', () => {
  assert.strictEqual(books.length, 40);
  const titles = books.map((w) => nb.norm(w.title));
  SHELF.forEach((e) => assert.ok(!titles.includes(nb.norm(e.title)), e.title + ' is on the shelf'));
  const by = {};
  books.forEach((w) => { by[w.authorKey] = (by[w.authorKey] || 0) + 1; });
  assert.ok(Math.max(...Object.values(by)) <= 2, 'no author fills it');
  assert.ok(books.every((w) => w.audience === 'ADULT'), 'an adult shelf gets adult books');
  assert.ok(books.every((w) => !(w.seriesNumber > 1)), 'no volume two out of nowhere');
  assert.deepStrictEqual(plain(nb.friend.shortlist(SHELF, pool)).map((w) => w.id), plain(books).map((w) => w.id));
});

test('friend: the prompt says exactly which titles it carries, and leaves wishes out', () => {
  const p = nb.friend.prompt({ shelf: SHELF, books, pool });
  assert.deepStrictEqual(plain(p.sent).map((s) => s.title + ':' + s.said),
    ['Station Eleven:loved', 'The Left Hand of Darkness:loved', 'Atomic Habits:not for me', 'Braiding Sweetgrass:liked']);
  p.sent.forEach((s) => assert.ok(p.text.includes(s.title)));
  assert.ok(!/Orbital/.test(p.text), 'a book they only want is not sent');
  assert.ok(!/"spoil"/.test(p.text), 'no spoilers unless asked');
  assert.match(nb.friend.prompt({ shelf: SHELF, books, spoil: true }).text, /"spoil".*whole story/);
});

test('friend: a real-looking answer is read through a greeting, a fence and a missing comma', () => {
  const [a, b, c] = books;
  const text = 'Here you go!\n```json\n[' + JSON.stringify(note(a.id)) + '\n' + JSON.stringify(note(b.id, { heavy: ['grief'] })) + ',]\n```\n{"id": "' + c.id + '", "why": "cut off he';
  const r = plain(nb.friend.read(text, { books, shelf: SHELF }));
  assert.deepStrictEqual(r.kept.map((k) => k.id), [a.id, b.id]);
  assert.deepStrictEqual(r.kept[1].heavy, ['grief']);
  assert.strictEqual(r.reason, '');
});

test('friend: an invented book, a repeat, a seventh and a wordless pick are dropped and named', () => {
  const picks = [note('s-made-up', { title: 'The Salt Cartographer' }), note(books[0].id), note(books[0].id), { id: books[1].id }]
    .concat(books.slice(2, 8).map((w) => note(w.id)));
  const r = plain(nb.friend.read(JSON.stringify(picks), { books, shelf: SHELF }));
  assert.strictEqual(r.kept.length, 6);
  assert.strictEqual(r.dropped.length, 4);
  assert.match(r.dropped[0], /The Salt Cartographer is not one of the books offered/);
});

test('friend: a shelf title it made up is not shown as the reason, and bad fields become empty', () => {
  const r = plain(nb.friend.read(JSON.stringify([note(books[0].id, { from: 'Moby Dick', skip: 'Read it now!', heavy: 'none', spoil: 7 })]), { books, shelf: SHELF }));
  assert.strictEqual(r.kept[0].from, '');
  assert.strictEqual(r.kept[0].skip, '');
  assert.deepStrictEqual(r.kept[0].heavy, []);
  assert.strictEqual(nb.friend.read('no idea, sorry', { books }).kept.length, 0);
  assert.match(nb.friend.read('', { books }).reason, /did not have any/);
});
