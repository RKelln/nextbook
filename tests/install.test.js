'use strict';
// core/install.js: only the hosted copy offers itself, and only in the way this browser allows.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { root } = require('./_load.js');

function page(o) {
  const asked = { worker: [], persist: 0 }, on = {};
  const navigator = { serviceWorker: { register: (f) => { asked.worker.push(f); return Promise.resolve(); } }, storage: { persist: () => { asked.persist += 1; return Promise.resolve(true); } } };
  if (o.iphone) navigator.standalone = !!o.installed;
  const window = { navigator, isSecureContext: o.secure !== false, document: { querySelector: () => (o.manifest ? {} : null) },
    matchMedia: () => ({ matches: !!o.installed }), addEventListener: (n, f) => { on[n] = f; } };
  window.window = window;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'app/core/install.js'), 'utf8'), window);
  let changed = 0;
  window.Nextbook.install.start(() => { changed += 1; });
  return { install: window.Nextbook.install, asked, on, changed: () => changed };
}

test('install: a file, a folder or a workshop copy offers nothing and registers nothing', () => {
  [{ manifest: false }, { manifest: true, secure: false }].forEach((o) => {
    const p = page(o);
    assert.strictEqual(p.install.how(), '');
    assert.deepStrictEqual(p.asked, { worker: [], persist: 0 });
  });
});

test('install: the hosted copy offers when the browser can, once, and asks to keep the books only when installed', () => {
  const p = page({ manifest: true });
  assert.deepStrictEqual(p.asked, { worker: ['sw.js'], persist: 0 });
  assert.strictEqual(p.install.how(), '');
  let prompted = 0;
  p.on.beforeinstallprompt({ preventDefault() {}, prompt() { prompted += 1; } });
  assert.strictEqual(p.changed(), 1);
  assert.strictEqual(p.install.how(), 'ask');
  p.install.ask(); p.install.ask();
  assert.strictEqual(prompted, 1);
  p.on.appinstalled();
  assert.strictEqual(p.asked.persist, 1);
});

test('install: an iPhone is told how by hand, and an installed copy is not told again', () => {
  assert.strictEqual(page({ manifest: true, iphone: true }).install.how(), 'share');
  assert.strictEqual(page({ manifest: true, iphone: true, installed: true }).install.how(), '');
});
