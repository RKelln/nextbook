'use strict';
// Lets the hosted copy open with no connection. tools/build.py --site writes the version in.
// The page is always asked for fresh, so a new version is never stuck behind an old one; the kept copy is used only when
// the site does not answer. Nothing from anywhere else is touched: covers, Open Library and the events list go straight past.
const KEPT = 'nextbook-VERSION';
const FILES = ['./', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];
const PATIENCE = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(KEPT).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((n) => n.startsWith('nextbook-') && n !== KEPT).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

async function page(request) {
  const kept = await caches.open(KEPT);
  const fresh = fetch(request).then((answer) => {
    if (answer.ok) kept.put('./', answer.clone());
    return answer;
  });
  const old = await kept.match('./');
  if (!old) return fresh;
  const late = new Promise((done) => setTimeout(() => done(old), PATIENCE));
  return Promise.race([fresh.then((answer) => (answer.ok ? answer : old), () => old), late]);
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate') event.respondWith(page(event.request));
  else event.respondWith(caches.match(event.request).then((hit) => hit || fetch(event.request)));
});
