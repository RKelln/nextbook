'use strict';
// The friend: a model that has read the books, told what the person liked (D50, D51).
//
// The arithmetic makes a short list from the whole pile; the model picks from that list and writes what a friend would
// say. One prompt and one answer shape, whoever carries them: the person's own agent, a chat they paste into, or a
// connected account. Nothing here sends anything, and nothing here reads a clock, the page or storage.
//
//   Nextbook.friend.shortlist(shelf, pool, {n, audience})  -> works, best first, varied
//   Nextbook.friend.prompt({shelf, books, pool, question, spoil, one}) -> {text, sent: [{title, author, said}]}
//   Nextbook.friend.read(answer, {books, shelf})           -> {kept: [note], dropped: [sentence], reason}
//
// A note: {id, from: 'a title on the shelf' or '', why, like, skip, heavy: [words], spoil}. `why` is about this person;
// the rest is about the book, so it can be kept and shown again. The prompt carries titles, so the page shows `sent` and
// asks first, every time. An id that was not offered is dropped and named, and so is a `from` that is not on the shelf.
(function (window) {
  var Nextbook = window.Nextbook = window.Nextbook || {};

  var LIST = 40;            // how many books the model chooses from
  var PICKS = 6;
  var SHELF_MAX = 60;       // the most shelf titles one prompt carries
  var PER_AUTHOR = 2;
  var LIMITS = { why: 500, like: 600, skip: 300, spoil: 2500 };
  var SAID = { loved: 'loved', liked: 'liked', ok: 'OK', 'not-for-me': 'not for me' };
  var STATE = { read: 'read', reading: 'reading now', stopped: 'stopped partway' };

  function str(v) { return v === null || v === undefined ? '' : String(v); }
  function clean(v) { return str(v).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim(); }
  function norm(v) { return typeof Nextbook.norm === 'function' ? Nextbook.norm(v) : clean(v).toLowerCase(); }
  function list(v) { return Array.isArray(v) ? v : []; }

  function clip(text, max) {
    var s = clean(text);
    if (s.length <= max) return s;
    var cut = s.slice(0, max);
    var stop = cut.lastIndexOf('. ');
    return stop > max / 2 ? cut.slice(0, stop + 1) : cut.slice(0, cut.lastIndexOf(' ')) + '…';
  }

  function mix(id) {
    var n = 7, s = str(id);
    for (var i = 0; i < s.length; i++) n = (n * 33 + s.charCodeAt(i)) % 1000003;
    return n;
  }

  // What the person has said about their books. A wish is not evidence, so "want" and "on hold" are left out.
  function told(shelf) {
    var order = { loved: 0, 'not-for-me': 1, liked: 2, ok: 3 };
    return list(shelf).filter(function (e) {
      return e && (e.rating || STATE[e.state]) && clean(e.title || (e.work && e.work.title));
    }).map(function (e, i) {
      return { title: clean(e.title || e.work.title), author: clean(e.author || (e.work && e.work.author)),
        said: (SAID[e.rating] || STATE[e.state]) + (e.again === true ? ', would read again' : ''), rank: e.rating in order ? order[e.rating] : 4, i: i };
    }).sort(function (a, b) { return a.rank - b.rank || a.i - b.i; }).slice(0, SHELF_MAX)
      .map(function (e) { return { title: e.title, author: e.author, said: e.said }; });
  }

  // The best matches by the ordinary arithmetic, thinned so one author or one series cannot fill the list. A later
  // volume is offered only when the person knows the series. Ties go by a mix of the id, so a shelf the app knows nothing
  // about gets a spread of the list and not the start of the alphabet, and the same shelf still gives the same list.
  function shortlist(shelf, pool, opts) {
    var o = opts || {};
    var n = o.n || LIST;
    var entries = list(shelf);
    var profile = Nextbook.profile(entries);
    var have = Object.create(null), haveSeries = Object.create(null), readers = Object.create(null);
    entries.forEach(function (e) {
      if (!e) return;
      have[norm(e.title || (e.work && e.work.title))] = true;
      if (!e.work) return;
      list(e.work.series).forEach(function (s) { haveSeries[norm(s)] = true; });
      if ((e.rating === 'loved' || e.rating === 'liked') && e.work.audience) readers[e.work.audience] = true;
    });
    var wanted = o.audience ? [o.audience] : Object.keys(readers);
    if (!wanted.length) wanted = ['ADULT'];       // nothing liked that we know: grown-up books, not everybody's
    var scored = list(pool && pool.works).filter(function (w) {
      if (!w || have[norm(w.title)]) return false;
      if (wanted.length && wanted.indexOf(w.audience) === -1) return false;
      var known = list(w.series).some(function (s) { return haveSeries[norm(s)]; });
      return !(Number(w.seriesNumber) > 1 && !known);
    }).map(function (w) { return { w: w, s: Nextbook.score(w, profile, (pool && pool.facets) || {}).score }; });
    scored.sort(function (a, b) { return b.s - a.s || mix(a.w.id) - mix(b.w.id) || (a.w.id < b.w.id ? -1 : 1); });
    var authors = Object.create(null), series = Object.create(null), out = [];
    for (var i = 0; i < scored.length && out.length < n; i++) {
      var w = scored[i].w, a = str(w.authorKey) || norm(w.author), s = norm(list(w.series)[0]);
      if ((authors[a] || 0) >= PER_AUTHOR || (s && series[s])) continue;
      authors[a] = (authors[a] || 0) + 1;
      if (s) series[s] = true;
      out.push(w);
    }
    return out;
  }

  function prompt(opts) {
    var o = opts || {};
    var sent = told(o.shelf);
    var lines = [
      'You are a well-read friend helping one person find the next library book they will, with luck, love.',
      '', 'What they have read, and what they thought:'
    ];
    sent.forEach(function (e) { lines.push('- ' + e.title + (e.author ? ' by ' + e.author : '') + ': ' + e.said); });
    if (!sent.length) lines.push('- nothing yet');
    if (clean(o.question)) lines.push('', 'What they are after today: ' + clip(o.question, 300));
    lines.push('', o.one ? 'The book they are asking about (id | title | author):' : 'The books to choose from (id | title | author):');
    list(o.books).forEach(function (w) {
      lines.push(w.id + ' | ' + clean(w.title) + ' | ' + clean(w.author));
    });
    if (o.one) lines.push('', 'Tell them about this one book. If it does not suit them, say so kindly in "why". If you do not know it, answer [].');
    else lines.push('',
      'Pick up to ' + PICKS + ' from this list only, best first. At most one by any author. Make at least one a less obvious',
      'choice you can defend. Think about what they enjoyed (voice, feeling, pace, questions), not only the subject.',
      'Do not pick a book you do not know. Fewer good picks beat six weak ones.');
    lines.push('', o.one ? 'Write:' : 'For each pick write:',
      '- "from": the one title above that best explains the pick, copied exactly.',
      '- "why": 1 or 2 short plain sentences to them, specific about both books.',
      '- "like": 2 short plain sentences for any reader. What it is about as it opens, then what it is like to read. Do not',
      '  name the title, the author or anything that gives the title away: this is also shown with the title hidden.',
      '- "skip": one honest sentence that starts "Skip it if". Only what is clear from the opening. No spoilers.',
      '- "heavy": a list of a few plain words for hard subjects in the book, such as "suicide" or "child abuse". It stays',
      '  closed until they ask. Use [] when there are none.');
    if (o.spoil) {
      lines.push('- "spoil": they asked for the whole story. 4 to 7 plain sentences: what happens, the turns, and how it ends. For',
        '  nonfiction: the main argument, the best examples and where it comes out.');
    }
    lines.push('', 'Rules: spoilers ' + (o.spoil ? 'only in "spoil"' : 'nowhere') + '. No hype. Say only what you are sure of; leave out',
      'a place, a name or a date you would have to guess. Plain words, about grade 6 to 8.',
      '', 'Answer with ONLY a JSON array, ' + (o.one ? 'holding one object' : 'one object per pick') + ', with the keys id, from, why, like, skip, heavy' + (o.spoil ? ', spoil' : '') + '.');
    return { text: lines.join('\n'), sent: sent };
  }

  // Every {...} in the answer that is a whole object with an id, wherever it sits. A chat's greeting, a code fence, a
  // missing comma or a cut-off end costs at most the object it touches.
  function objects(text) {
    var s = str(text), out = [];
    for (var i = s.indexOf('{'); i !== -1; i = s.indexOf('{', i)) {
      var depth = 0, quoted = false, end = -1;
      for (var j = i; j < s.length; j++) {
        var c = s.charAt(j);
        if (quoted) { if (c === '\\') j++; else if (c === '"') quoted = false; }
        else if (c === '"') quoted = true;
        else if (c === '{') depth++;
        else if (c === '}' && --depth === 0) { end = j; break; }
      }
      var o = null;
      if (end !== -1) { try { o = JSON.parse(s.slice(i, end + 1).replace(/,\s*([}\]])/g, '$1')); } catch (e) { o = null; } }
      if (o && o.id !== undefined) { out.push(o); i = end + 1; } else i += 1;
    }
    return out;
  }

  function read(answer, opts) {
    var o = opts || {};
    var offered = Object.create(null), shelfTitles = Object.create(null), seen = Object.create(null);
    list(o.books).forEach(function (w) { offered[str(w.id).toLowerCase()] = w; });
    told(o.shelf).forEach(function (e) { shelfTitles[norm(e.title)] = e.title; });
    var kept = [], dropped = [];
    objects(answer).forEach(function (raw) {
      var id = clean(raw.id).toLowerCase(), w = offered[id];
      var name = clip(raw.title || raw.id, 60);
      if (!w) { dropped.push(name + ' is not one of the books offered.'); return; }
      if (seen[id]) { dropped.push(clean(w.title) + ' came twice, so only the first was kept.'); return; }
      if (kept.length >= PICKS) { dropped.push(clean(w.title) + ' is more than the ' + PICKS + ' asked for.'); return; }
      var why = clip(raw.why, LIMITS.why), like = clip(raw.like, LIMITS.like);
      if (!why && !like) { dropped.push(clean(w.title) + ' came with no words, so there was nothing to show.'); return; }
      seen[id] = true;
      var skip = clip(raw.skip, LIMITS.skip);
      kept.push({
        id: w.id,
        from: shelfTitles[norm(raw.from)] || '',
        why: why, like: like,
        skip: /^skip it if/i.test(skip) ? skip : '',
        heavy: list(raw.heavy).map(function (h) { return clip(h, 40); }).filter(Boolean).slice(0, 8),
        spoil: clip(raw.spoil, LIMITS.spoil)
      });
    });
    return { kept: kept, dropped: dropped,
      reason: kept.length ? '' : 'The answer did not have any of the books offered. Copy the whole answer and try again.' };
  }

  Nextbook.friend = { shortlist: shortlist, prompt: prompt, read: read, told: told, listSize: LIST, picks: PICKS };
})(window);
