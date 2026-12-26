'use strict';
// The matchmakers' arithmetic: why this book, what it is like in one line, and a path between two books.
// Pure, like core/score.js: no page, no clock, no network, and the same shelf always gives the same answer.
//
//   Nextbook.match.because(work, entries, facets) -> {entry, text} or null   the book you liked that explains it best
//   Nextbook.match.both(a, b, facets)             -> 'Both are quiet, and both are about memory.' or ''
//   Nextbook.match.like(work, facets)             -> 'A quiet, strange novel about memory. It moves slowly.'
//   Nextbook.match.vary(works, entries, n)        -> n works, best first, no two too alike
//   Nextbook.match.path(from, to, works)          -> [work, work] or []      two steps on the way, easier first
//   Nextbook.match.argue(from, works, facets)    -> [{work, text, clash}]     the same subject, seen another way
//   Nextbook.match.ladder(topic, works, held)    -> 4 works or []            one subject, easier books first
//   Nextbook.match.places(entries, works, facets) -> [{facet, count}]        parts of the library, never visited first
//   Nextbook.match.placeName(facet, facets)       -> 'The science shelves (500s)'
//   Nextbook.match.effort(work)                   -> a number: long, slow and old books ask for more
//   Nextbook.match.facetsFrom(subjects, facets)   -> our facets for a book that came with somebody else's subjects
//
// An entry here is a shelf entry with `work` set, to the list's work or to what a search brought back.
(function (window) {
  var Nextbook = window.Nextbook = window.Nextbook || {};

  function list(v) { return Array.isArray(v) ? v : []; }
  function kind(f) { return String(f).split(':')[0]; }
  function slug(f) { return String(f).slice(String(f).indexOf(':') + 1).replace(/-/g, ' '); }
  function only(fs, k) { return fs.filter(function (f) { return kind(f) === k; }); }
  function label(f, facets) { return facets && facets[f] && facets[f].label ? facets[f].label : slug(f); }
  function and(words) {
    return words.length < 2 ? words.join('') : words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1];
  }

  // Rare first: "about beekeeping" says more than "about family".
  function rarest(fs, facets) {
    function n(f) { return (facets && facets[f] && facets[f].works) || 0; }
    return fs.slice().sort(function (a, b) { return n(a) - n(b) || (a < b ? -1 : 1); });
  }

  function both(a, b, facets) {
    var shared = Nextbook.similar(a, b).shared;
    var moods = only(shared, 'mood').slice(0, 2).map(slug);
    var topics = rarest(only(shared, 'topic'), facets).slice(0, 2).map(function (f) { return label(f, facets); });
    var out = [];
    if (moods.length) out.push('both are ' + and(moods));
    if (topics.length) out.push('both are about ' + and(topics));
    if (!out.length) {
      var genres = rarest(only(shared, 'genre'), facets);
      if (genres.length) out.push('both come under ' + label(genres[0], facets));
    }
    if (!out.length) return '';
    var text = out.join(', and ');
    return text.charAt(0).toUpperCase() + text.slice(1) + '.';
  }

  function warm(entries) {
    return list(entries).filter(function (e) { return e && e.work && Nextbook.weightOf(e) > 0; });
  }

  function because(work, entries, facets) {
    var best = null, bestScore = 0;
    warm(entries).forEach(function (e) {
      var sameAuthor = !!e.work.authorKey && e.work.authorKey === work.authorKey;
      var s = Nextbook.similar(work, e.work).score * (0.8 + Nextbook.weightOf(e) / 10) + (sameAuthor ? 0.5 : 0);
      if (s > bestScore) { bestScore = s; best = { entry: e, sameAuthor: sameAuthor }; }
    });
    if (!best) return null;
    var text = both(work, best.entry.work, facets);
    if (best.sameAuthor) text = 'Same author.' + (text ? ' ' + text : '');
    return text ? { entry: best.entry, text: text } : null;
  }

  // The word for the thing itself. The first that fits: what it is, before what it is about.
  var NOUNS = [['comics', 'comic'], ['picture-book', 'picture book'], ['poetry', 'book of poems'],
    ['short-stories', 'book of short stories'], ['essays', 'book of essays'], ['plays', 'play'], ['memoir', 'memoir'],
    ['biography', 'life story'], ['food', 'food book'], ['mystery', 'mystery'], ['thriller', 'thriller'],
    ['horror', 'horror story'], ['romance', 'romance'], ['fantasy', 'fantasy'], ['historical', 'historical novel']];

  function noun(work) {
    var fs = Nextbook.workFacets(work);
    for (var i = 0; i < NOUNS.length; i++) if (fs.indexOf('genre:' + NOUNS[i][0]) !== -1) return NOUNS[i][1];
    if (fs.indexOf('section:science-fiction') !== -1) return 'science fiction story';
    if (work.contentType === 'NONFICTION') return 'nonfiction book';
    if (work.contentType !== 'FICTION') return 'book';
    return work.audience === 'JUVENILE' ? 'children\u2019s story' : work.audience === 'TEEN' ? 'teen novel' : 'novel';
  }

  var PACE = { slow: 'It moves slowly.', steady: 'It moves at a steady pace.', fast: 'It moves fast.' };

  function like(work, facets) {
    var fs = Nextbook.workFacets(work);
    var name = noun(work);
    var moods = only(fs, 'mood').map(slug).slice(0, 2);
    var topics = rarest(only(fs, 'topic'), facets).slice(0, 3).map(function (f) { return label(f, facets); });
    if (!moods.length && !topics.length) return '';
    var head = (moods.length ? moods.join(', ') + ' ' : '') + name;
    var pace = only(fs, 'pace').map(slug)[0];
    return (/^[aeiou]/.test(head) ? 'An ' : 'A ') + head + (topics.length ? ' about ' + and(topics) : '') + '.' +
      (PACE[pace] ? ' ' + PACE[pace] : '');
  }

  // Best first, but each next book also loses for being too close to one already chosen.
  // Two at most come from writers the person already has: "More by them" is the way to ask for those.
  function vary(works, entries, n) {
    var known = {}, fromKnown = 0;
    list(entries).forEach(function (e) { if (e && e.work && e.work.authorKey) known[e.work.authorKey] = true; });
    var left = list(works).map(function (w, i) { return { w: w, base: 1 - i / (list(works).length || 1) }; });
    var out = [];
    while (left.length && out.length < n) {
      var best = 0, bestScore = -Infinity;
      left.forEach(function (x, i) {
        var near = known[x.w.authorKey] && fromKnown >= 2 ? 2 : 0;
        out.forEach(function (o) { near = Math.max(near, Nextbook.similar(o, x.w).score); });
        var s = x.base - near;
        if (s > bestScore) { bestScore = s; best = i; }
      });
      var got = left.splice(best, 1)[0].w;
      if (known[got.authorKey]) fromKnown += 1;
      out.push(got);
    }
    return out;
  }

  function effort(work) {
    var fs = Nextbook.workFacets(work);
    var pace = fs.indexOf('pace:slow') !== -1 ? 0.6 : fs.indexOf('pace:fast') !== -1 ? 0 : 0.3;
    var year = Number(work.year) || 2000;
    return (Number(work.pages) || 320) / 500 + pace + (year < 1900 ? 0.6 : year < 1950 ? 0.3 : 0);
  }

  // Two books between: each like its neighbours, and each asking a little more than the last. The path is only as good
  // as its weakest step, so that is what is made largest.
  function path(from, to, works) {
    if (!from || !to) return [];
    var sim = function (a, b) { return Nextbook.similar(a, b).score; };
    var seen = {}, start = effort(from), end = effort(to);
    [from, to].forEach(function (w) { seen[Nextbook.norm(w.title)] = true; });
    var near = list(works).filter(function (w) {
      return w && !seen[Nextbook.norm(w.title)] && !(Number(w.seriesNumber) > 1) && w.audience === (to.audience || 'ADULT');
    }).map(function (w) { return { w: w, a: sim(from, w), b: sim(w, to), e: effort(w) }; })
      .filter(function (x) { return x.a + x.b > 0; })
      .sort(function (x, y) { return (y.a + y.b) - (x.a + x.b) || (x.w.id < y.w.id ? -1 : 1); }).slice(0, 90);
    var best = null, bestScore = -Infinity;
    near.forEach(function (x) {
      near.forEach(function (y) {
        if (x === y || (x.w.authorKey && x.w.authorKey === y.w.authorKey)) return;
        var steps = [x.a, sim(x.w, y.w), y.b];
        var back = Math.max(0, x.e - y.e) + Math.max(0, y.e - Math.max(end, start)) + Math.max(0, start - x.e) * 0.2;
        var s = Math.min.apply(null, steps) + (steps[0] + steps[1] + steps[2]) * 0.1 - back * 0.5;
        if (s > bestScore) { bestScore = s; best = [x.w, y.w]; }
      });
    });
    return best || [];
  }

  // The other side of a book: about the same thing, but in the opposite mood, or true where the first was made up. Only
  // moods that pull against each other count, so nobody is told that "quiet" argues with "strange".
  var AGAINST = { funny: ['sad', 'dark'], warm: ['dark', 'tense'], hopeful: ['dark', 'sad'], quiet: ['tense'],
    dark: ['hopeful', 'warm', 'funny'], sad: ['funny', 'hopeful'], tense: ['quiet', 'warm'] };

  function a_(words) { return (/^[aeiou]/.test(words) ? 'an ' : 'a ') + words; }
  function argue(from, works, facets) {
    var mine = only(Nextbook.workFacets(from), 'mood').map(slug), n = list(works).length || 1, out = [];
    list(works).forEach(function (w, i) {
      if (w.id === from.id || (w.authorKey && w.authorKey === from.authorKey)) return;
      var topics = rarest(only(Nextbook.similar(from, w).shared, 'topic'), facets);
      if (!topics.length) return;
      var theirs = only(Nextbook.workFacets(w), 'mood').map(slug), pair = null;
      mine.forEach(function (m) {
        if (theirs.indexOf(m) !== -1) return;
        (AGAINST[m] || []).forEach(function (x) {
          if (theirs.indexOf(x) === -1 || mine.indexOf(x) !== -1) return;
          var force = m === 'tense' || x === 'tense' ? 0.3 : 1;        // calm against tense is a change, hardly a quarrel
          if (!pair || force > pair[2]) pair = [m, x, force];
        });
      });
      var other = !!from.contentType && !!w.contentType && from.contentType !== w.contentType;
      if (!pair && !other) return;
      var text = 'Both are about ' + and(topics.slice(0, 2).map(function (f) { return label(f, facets); })) + '. ' +
        'Yours is ' + a_((pair ? pair[0] + ' ' : '') + noun(from)) + '. This one is ' + a_((pair ? pair[1] + ' ' : '') + noun(w)) + '.';
      // The list comes best match first, so among good arguments the one they are likeliest to enjoy wins.
      out.push({ work: w, text: text, clash: !!pair && pair[2] === 1, s: Math.min(topics.length, 3) * 0.5 + (pair ? pair[2] : 0) + (other ? 0.5 : 0) + (1 - i / n) * 0.8 });
    });
    return out.sort(function (x, y) { return y.s - x.s || (x.work.id < y.work.id ? -1 : 1); })
      .map(function (x) { return { work: x.work, text: x.text, clash: x.clash }; });
  }

  // Four books on one subject, each asking more than the last. The books are cut into four equal parts by effort, and
  // each part gives its best match. `works` comes best first; `held` are the four from before, kept where they still fit.
  function ladder(topic, works, held) {
    var n = list(works).length || 1;
    var all = list(works).map(function (w, i) {
      var place = only(Nextbook.workFacets(w), 'topic').indexOf(topic);
      return { w: w, e: effort(w), s: 1 - i / n - place * 0.2, has: place !== -1 && !!w.pages };
    }).filter(function (x) { return x.has; }).sort(function (a, b) { return a.e - b.e || (a.w.id < b.w.id ? -1 : 1); });
    if (all.length < 8) return [];
    var kept = list(held), used = {}, out = [];
    for (var r = 0; r < 4; r++) {
      var still = all.filter(function (x) { return x.w.id === kept[r]; })[0];
      var part = all.slice(Math.floor(r * all.length / 4), Math.floor((r + 1) * all.length / 4)).filter(function (x) {
        return !used[x.w.authorKey || x.w.author] && kept.indexOf(x.w.id) === -1;
      }).sort(function (a, b) { return b.s - a.s; });
      var got = still || part[0];
      if (got) { out.push(got); used[got.w.authorKey || got.w.author] = true; }
    }
    return out.sort(function (a, b) { return a.e - b.e; }).map(function (x) { return x.w; });
  }

  // Where in the library these books live, and how many of the person's own come from there. Only the parts they have
  // never read from, closest to their taste first; when there is none left, the parts they visit least. Children's and
  // teen books are all in one place, so for a shelf of those the kinds of book stand in for the places.
  function places(entries, works, facets) {
    var adult = warm(entries).filter(function (e) { return e.work.audience === 'ADULT'; }).length || !warm(entries).length;
    var profile = Nextbook.profile(list(entries)), count = {}, best = {};
    function mine(w) {
      return only(Nextbook.workFacets(w), adult ? 'section' : 'genre').filter(function (f) { return f !== 'section:children' && f !== 'section:teen'; });
    }
    list(entries).forEach(function (e) { if (e && e.work) mine(e.work).forEach(function (f) { count[f] = (count[f] || 0) + 1; }); });
    list(works).forEach(function (w) {
      var s = null;
      mine(w).forEach(function (f) {
        if (s === null) s = Nextbook.score(w, profile, facets || {}).score;
        if (best[f] === undefined || s > best[f]) best[f] = s;
      });
    });
    var all = Object.keys(best).map(function (f) { return { facet: f, count: count[f] || 0 }; })
      .sort(function (a, b) { return a.count - b.count || best[b.facet] - best[a.facet] || (a.facet < b.facet ? -1 : 1); });
    var fresh = all.filter(function (x) { return !x.count; });
    return fresh.length ? fresh : all.slice(0, 3);
  }
  function placeName(f, facets) {
    var s = label(f, facets);
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  // Another catalogue's subjects, read with our own words. Only words the list already has can come out, so a match is
  // always one the rest of the app understands. The strongest few, by how many subjects say it.
  var ALSO = { 'science fiction': ['genre:speculative', 'section:science-fiction'], detective: ['genre:mystery'],
    murder: ['topic:crime', 'genre:mystery'], death: ['topic:grief'], autobiography: ['genre:memoir'],
    'graphic novels': ['genre:comics'], cooking: ['genre:food'], magic: ['topic:magic', 'genre:fantasy'],
    'historical fiction': ['genre:historical'], immigrants: ['topic:migration'], women: ['topic:gender'],
    dystopias: ['genre:speculative', 'topic:power'], families: ['topic:family'], ecology: ['topic:nature'],
    forests: ['topic:nature'], environment: ['topic:nature'], trees: ['topic:nature'] };

  function facetsFrom(subjects, facets) {
    var said = list(subjects).map(function (s) { return ' ' + Nextbook.norm(s) + ' '; }).filter(function (s) {
      return !/ criticism | by one author | nyt | bestseller /.test(s);
    });
    var count = {};
    function look(words, f) {
      if (!facets || !facets[f]) return;
      said.forEach(function (s) { if (s.indexOf(' ' + words + ' ') !== -1) count[f] = (count[f] || 0) + 1; });
    }
    Object.keys(facets || {}).forEach(function (f) {
      if (kind(f) === 'topic' || kind(f) === 'genre') look(Nextbook.norm(slug(f)), f);
    });
    Object.keys(ALSO).forEach(function (w) { ALSO[w].forEach(function (f) { look(w, f); }); });
    function top(k, n) {
      return Object.keys(count).filter(function (f) { return kind(f) === k; })
        .sort(function (a, b) { return count[b] - count[a] || (a < b ? -1 : 1); }).slice(0, n);
    }
    return top('genre', 3).concat(top('topic', 5), top('section', 1));
  }

  Nextbook.match = { because: because, both: both, like: like, vary: vary, path: path, effort: effort, argue: argue, ladder: ladder, places: places, placeName: placeName, facetsFrom: facetsFrom, and: and };
})(window);
