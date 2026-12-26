'use strict';
// Putting the hosted copy on a phone or a computer (D58). Only a copy built with tools/build.py --site has a manifest, so
// everywhere else, a file, a folder or a workshop copy, this does nothing at all.
//
//   Nextbook.install.start(changed)   registers site/sw.js, and calls changed() when the browser can offer to install
//   Nextbook.install.how()            'ask' (the browser will show its own question), 'share' (iPhone and iPad: by hand), or ''
//   Nextbook.install.ask()            shows the browser's question
(function (window) {
  var Nextbook = window.Nextbook = window.Nextbook || {};
  var offer = null, hosted = false;

  function installed() {
    try { return window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches; } catch (e) { return false; }
  }
  // Installed copies ask the browser not to clear the books when space runs low. Not asked elsewhere: some browsers put a
  // question to the person, and it would come out of nowhere.
  function holdOn() {
    try { if (window.navigator.storage && window.navigator.storage.persist) window.navigator.storage.persist().catch(function () {}); } catch (e) { /* no such thing here */ }
  }

  function start(changed) {
    var nav = window.navigator;
    try { hosted = !!window.document.querySelector('link[rel="manifest"]') && window.isSecureContext === true; } catch (e) { hosted = false; }
    if (!hosted) return;
    if (nav.serviceWorker) nav.serviceWorker.register('sw.js').catch(function () { /* it still works with a connection */ });
    if (installed()) { holdOn(); return; }
    window.addEventListener('beforeinstallprompt', function (ev) { ev.preventDefault(); offer = ev; changed(); });
    window.addEventListener('appinstalled', function () { offer = null; holdOn(); changed(); });
  }

  function how() {
    if (!hosted || installed()) return '';
    if (offer) return 'ask';
    return typeof window.navigator.standalone === 'boolean' ? 'share' : '';   // only iPhones and iPads have this
  }

  function ask() {
    if (!offer) return;
    var mine = offer;
    offer = null;                 // a browser lets each offer be used once
    mine.prompt();
  }

  Nextbook.install = { start: start, how: how, ask: ask };
})(window);
