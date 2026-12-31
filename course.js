/* course.js — «курс»: связка лексики, кандзи и грамматики + умный подбор вариантов.
   Модуль без зависимостей и без обращения к DOM; все данные приходят аргументами, поэтому его легко тестировать.
   Всё необязательно: если файл не загрузился, app.js работает по-старому (window.Course === undefined).

   Идея связки. Глава N грамматики = урок N Genki = слова с тегом «Genki … - Lesson N» (Intro = урок 0).
   «Освоено» = пройдена глава грамматики (обобщение) или глава пути лексики. Новые слова показываются только до
   урока «освоено + окно»; повторения старых уроков равномерно подмешиваются (по кругу между уроками). */
(function(){
'use strict';

var KANJI_G = /[\u4E00-\u9FFF\u3400-\u4DBF]/g;
function kanjiOf(s){ return String(s || '').match(KANJI_G) || []; }
function hasKanji(s){ return kanjiOf(s).length > 0; }

/* ---------- уроки ---------- */
function lessonOfTag(tag){
  var m = /Lesson\s+(\d+)/i.exec(tag || '');
  if (m) return parseInt(m[1], 10);
  if (/Intro/i.test(tag || '')) return 0;
  return null;                                  // свои слова пользователя — вне курса
}
function lessonOf(card){ return card ? lessonOfTag(card.tag) : null; }

// режимы: 'off' — как раньше; 'soft' — текущий урок + один вперёд; 'strict' — только до текущего урока
function windowFor(mode){ return mode === 'strict' ? 1 : (mode === 'soft' ? 2 : Infinity); }
function limit(progress, mode){
  var w = windowFor(mode);
  return w === Infinity ? Infinity : (progress || 0) + w;
}
function allowedNew(card, lim){
  if (lim === Infinity) return true;
  var L = lessonOf(card);
  return L === null || L <= lim;
}

/* ---------- порядок очереди ---------- */
/* list — карточки, у которых наступил срок (как отдаёт dueList). Возвращает новый массив:
   • повторения идут по кругу между уроками (старые уроки не вытесняются свежими), внутри урока — самые просроченные;
   • «трудные» (3+ ошибок) поднимаются в начале своей группы;
   • новые слова (только разрешённые курсом и в пределах дневного лимита) подмешиваются через каждые 4 повторения. */
function order(list, o){
  o = o || {};
  var lim = o.limit == null ? Infinity : o.limit, left = o.newLeft == null ? Infinity : o.newLeft;
  var rev = [], nw = [];
  list.forEach(function(c){ (c.last ? rev : nw).push(c); });
  nw = nw.filter(function(c){ return allowedNew(c, lim); });
  if (isFinite(left)) nw = nw.slice(0, Math.max(0, left));
  var groups = {}, keys = [];
  rev.forEach(function(c){
    var L = lessonOf(c), k = L === null ? 'x' : String(L);
    if (!groups[k]){ groups[k] = []; keys.push(k); }
    groups[k].push(c);
  });
  keys.forEach(function(k){
    groups[k].sort(function(a, b){
      var ha = (a.lapses || 0) >= 3 ? 0 : 1, hb = (b.lapses || 0) >= 3 ? 0 : 1;
      if (ha !== hb) return ha - hb;
      return (a.nextReview || 0) - (b.nextReview || 0);
    });
  });
  keys.sort(function(a, b){ return (groups[a][0].nextReview || 0) - (groups[b][0].nextReview || 0); });
  var rr = [], more = true, r = 0;
  while (more){
    more = false;
    for (var i = 0; i < keys.length; i++){ var g = groups[keys[i]]; if (g[r]){ rr.push(g[r]); more = true; } }
    r++;
  }
  var out = [], ni = 0;
  rr.forEach(function(c, k){
    out.push(c);
    if ((k + 1) % 4 === 0 && ni < nw.length) out.push(nw[ni++]);
  });
  while (ni < nw.length) out.push(nw[ni++]);
  return out;
}

/* ---------- сходство слов (для «ловушек») ---------- */
function editDist(a, b){
  a = String(a || ''); b = String(b || '');
  if (a === b) return 0;
  var m = a.length, n = b.length, i, j, prev = [], cur;
  if (!m) return n; if (!n) return m;
  for (j = 0; j <= n; j++) prev[j] = j;
  for (i = 1; i <= m; i++){
    cur = [i];
    for (j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
var LONGV = [['おう', 'おお'], ['えい', 'ええ'], ['うう', 'う']];
function normReading(r){
  // «долгие» гласные считаем одинаковыми: とうきょう ≈ ときょう
  return String(r || '').replace(/[おこそとのほもよろごぞどぼぽょ](う|お)/g, function(m){ return m[0]; }).replace(/[えけせてねへめれげぜでべぺ](い|え)/g, function(m){ return m[0]; }).replace(/っ/g, '');
}
function posClass(c){
  var j = c.jp || '', r = c.reading || j;
  if (/[いイ]$/.test(r) && !/(きれい|ゆうめい|きらい)$/.test(r) && r.length > 1) return 'iadj';
  if (/[うくぐすつぬぶむる]$/.test(r) && r.length > 1 && !/^[ァ-ヶー]+$/.test(j)) return 'verb';
  return 'other';
}
function meaningStem(m){ return String(m || '').toLowerCase().replace(/[(（].*?[)）]/g, '').split(/[,;，；]/)[0].trim().split(/\s+/)[0]; }
function sameMeaning(a, b){
  if (!a || !b) return false;
  if (a === b) return true;
  var sa = meaningStem(a), sb = meaningStem(b);
  return sa.length > 2 && sa === sb;
}
/* насколько x «похоже» на c, чтобы его легко спутать (чем больше, тем коварнее) */
function conf(c, x){
  var s = 0, rc = c.reading || c.jp, rx = x.reading || x.jp;
  if (rc && rc === rx && c.jp !== x.jp) s += 8;                          // омофоны
  var kc = kanjiOf(c.jp), kx = kanjiOf(x.jp), shared = 0;
  kc.forEach(function(k){ if (kx.indexOf(k) >= 0) shared++; });
  s += Math.min(2, shared) * 3;                                          // общий иероглиф
  if (normReading(rc) === normReading(rx) && rc !== rx) s += 4;          // отличаются только долготой/っ
  var d = editDist(rc, rx), mx = Math.max(rc.length, rx.length);
  if (mx >= 3){ if (d === 1) s += 3; else if (d === 2) s += 2; }
  if (rc.length >= 3 && rx.length >= 3 && rc.slice(-2) === rx.slice(-2)) s += 1;
  if (posClass(c) === posClass(x) && posClass(c) !== 'other') s += 1;
  var lc = lessonOf(c), lx = lessonOf(x);
  if (lc !== null && lx !== null){ if (lc === lx) s += 1; else if (Math.abs(lc - lx) === 1) s += 0.5; }
  return s;
}
function rnd(rng){ return (rng || Math.random)(); }
function shuf(a, rng){
  a = a.slice();
  for (var i = a.length - 1; i > 0; i--){ var j = Math.floor(rnd(rng) * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}
/* key — по какому полю строятся варианты: 'meaning' (японский → перевод) или 'jp' (перевод → японский).
   level 0: самые коварные; level 2 (после ошибок): простые, непохожие — «подсказка вместо провала». */
function distractors(card, pool, key, n, o){
  o = o || {}; var rng = o.rng, lv = o.level || 0, seen = {};
  seen[card[key]] = 1;
  var scored = [];
  pool.forEach(function(x){
    if (x.id === card.id || !x[key] || seen[x[key]]) return;
    if (key === 'meaning' && sameMeaning(x.meaning, card.meaning)) return;   // синонимы — не ловушка, а двусмысленность
    if (key === 'jp' && (x.jp === card.jp || sameMeaning(x.meaning, card.meaning))) return;   // слово с тем же переводом (友だち/友人, お城/城) — тоже верный ответ, а не ловушка
    scored.push({c: x, s: conf(card, x) + rnd(rng) * (lv >= 2 ? 3 : 1.2)});
  });
  scored.sort(function(a, b){ return lv >= 2 ? a.s - b.s : b.s - a.s; });
  var out = [];
  // берём лучших по «коварству» (омофоны и общие иероглифы почти всегда попадают); лёгкий шум даёт разнообразие
  scored.forEach(function(h){ if (out.length < n && !seen[h.c[key]]){ seen[h.c[key]] = 1; out.push(h.c); } });
  return out;
}
function similarTo(card, pool, n){
  return pool.filter(function(x){ return x.id !== card.id && !sameMeaning(x.meaning, card.meaning); })
    .map(function(x){ return {c: x, s: conf(card, x)}; })
    .filter(function(o){ return o.s >= 3; })
    .sort(function(a, b){ return b.s - a.s; }).slice(0, n || 2).map(function(o){ return o.c; });
}

/* ---------- чтение кандзи ---------- */
var VOICE = {か: 'が', き: 'ぎ', く: 'ぐ', け: 'げ', こ: 'ご', さ: 'ざ', し: 'じ', す: 'ず', せ: 'ぜ', そ: 'ぞ', た: 'だ', ち: 'ぢ', つ: 'づ', て: 'で', と: 'ど', は: 'ば', ひ: 'び', ふ: 'ぶ', へ: 'べ', ほ: 'ぼ'};
var UNVOICE = {}; Object.keys(VOICE).forEach(function(k){ UNVOICE[VOICE[k]] = k; });
/* ошибочные чтения, которые реально путают: долгота, удвоение, озвончение */
function readingVariants(r){
  r = String(r || ''); var v = [], i;
  var m = /([おこそとのほもよろごぞどぼぽ])う/.exec(r);
  if (m) v.push({t: 'long', r: r.replace(m[0], m[1])});                     // おう → お
  else if (/[おこそとのほもよろごぞどぼぽ]$/.test(r) && r.length > 1) v.push({t: 'long', r: r + 'う'});
  var m2 = /([えけせてねへめれげぜでべぺ])い/.exec(r);
  if (m2) v.push({t: 'long', r: r.replace(m2[0], m2[1])});
  if (/っ/.test(r)) v.push({t: 'sokuon', r: r.replace('っ', '')});
  else for (i = 1; i < r.length - 1; i++){ if (/[かきくけこさしすせそたちつてとぱぴぷぺぽ]/.test(r[i]) && !/[ゃゅょ]/.test(r[i + 1])){ v.push({t: 'sokuon', r: r.slice(0, i) + 'っ' + r.slice(i)}); break; } }
  var f = r[0];
  if (VOICE[f]) v.push({t: 'voice', r: VOICE[f] + r.slice(1)});
  else if (UNVOICE[f]) v.push({t: 'voice', r: UNVOICE[f] + r.slice(1)});
  var l = r[r.length - 1];
  if (r.length > 2){
    if (VOICE[l]) v.push({t: 'voice', r: r.slice(0, -1) + VOICE[l]});
    else if (UNVOICE[l]) v.push({t: 'voice', r: r.slice(0, -1) + UNVOICE[l]});
  }
  return v.filter(function(x){ return x.r !== r && x.r.length > 0; });
}
/* вопрос «как читается?» только для слов с кандзи; варианты: типовые ошибки чтения + чтение «родственных» слов */
function readingQuestion(card, pool, o){
  o = o || {}; var rng = o.rng, lv = o.level || 0, n = lv >= 2 ? 2 : 3;
  var right = card.reading, seen = {}, cand = [];
  seen[right] = 1;
  // верными считаем все чтения слова с таким же написанием (十分: じっぷん и じゅっぷん; 私: わたし и わたくし; 何: なに/なん и なん/なに) — их нельзя давать как «неверные»
  function rdTokens(r){ return String(r || '').split('/').map(function(t){ return t.trim(); }).filter(Boolean); }
  var valid = {}; rdTokens(right).forEach(function(t){ valid[t] = 1; });
  pool.forEach(function(x){ if (x.jp === card.jp && x.reading) rdTokens(x.reading).forEach(function(t){ valid[t] = 1; }); });
  function isValid(r){ return rdTokens(r).some(function(t){ return valid[t]; }); }
  readingVariants(right).forEach(function(x){ if (!seen[x.r] && !isValid(x.r)){ seen[x.r] = 1; cand.push({reading: x.r, trap: x.t, w: lv >= 2 ? 1 : 3}); } });
  var kc = kanjiOf(card.jp);
  pool.forEach(function(x){
    if (x.id === card.id || !x.reading || seen[x.reading] || !hasKanji(x.jp) || isValid(x.reading)) return;
    var shared = kanjiOf(x.jp).filter(function(k){ return kc.indexOf(k) >= 0; });
    if (shared.length){ seen[x.reading] = 1; cand.push({reading: x.reading, trap: 'kanji', k: shared[0], via: x.jp, w: lv >= 2 ? 1 : 2}); }
    else if (editDist(card.reading, x.reading) <= 2 && Math.abs(x.reading.length - right.length) <= 1){ seen[x.reading] = 1; cand.push({reading: x.reading, trap: 'similar', via: x.jp, w: lv >= 2 ? 2 : 1}); }
  });
  cand.sort(function(a, b){ return (b.w + rnd(rng)) - (a.w + rnd(rng)); });
  var picks = cand.slice(0, n);
  var opts = [{id: card.id, reading: right, trap: '', ok: true}];
  picks.forEach(function(p, i){ opts.push({id: 'r' + i, reading: p.reading, trap: p.trap, k: p.k, via: p.via}); });
  return {opts: shuf(opts, rng), enough: opts.length >= 3};
}
function canAskReading(card){ return !!card && hasKanji(card.jp) && card.reading && card.reading !== card.jp && !/[ァ-ヶ]/.test(card.reading); }

/* ---------- объяснение ошибки (коротко) ---------- */
function explain(card, picked, kind, pool){
  var rc = card.reading || card.jp;
  if (kind === 'read'){
    var t = picked && picked.trap;
    if (t === 'long') return {cat: 'long', text: 'Долгий гласный: «' + rc + '» читается с протяжным звуком — легко потерять или добавить う/い.'};
    if (t === 'sokuon') return {cat: 'sokuon', text: 'Удвоение согласного: «っ» даёт короткую паузу — «' + rc + '».'};
    if (t === 'voice') return {cat: 'voice', text: 'Озвончение: か↔が, た↔だ — звук меняется, здесь «' + rc + '».'};
    if (t === 'kanji') return {cat: 'kanji', text: 'Иероглиф ' + (picked.k || '') + ' читается по-разному: в «' + (picked.via || '?') + '» иначе, чем в «' + card.jp + '».'};
    if (t === 'similar') return {cat: 'similar', text: 'Спутали с похожим словом «' + (picked.via || '?') + '». Здесь — «' + rc + '».'};
    return {cat: 'read', text: 'Правильное чтение — «' + rc + '».'};
  }
  var x = picked && picked.id !== card.id ? picked : null;
  if (!x) return {cat: 'plain', text: ''};
  var rx = x.reading || x.jp;
  if (rx === rc && x.jp !== card.jp) return {cat: 'homophone', text: 'Омофоны: оба читаются «' + rc + '», но «' + card.jp + '» — ' + card.meaning + ', а «' + x.jp + '» — ' + x.meaning + '.'};
  var sk = kanjiOf(card.jp).filter(function(k){ return kanjiOf(x.jp).indexOf(k) >= 0; });
  if (sk.length) return {cat: 'kanji', text: 'Общий иероглиф ' + sk[0] + ': «' + x.jp + '» (' + rx + ') — ' + x.meaning + '. Не путайте с «' + card.jp + '».'};
  if (normReading(rx) === normReading(rc)) return {cat: 'long', text: 'Читаются почти одинаково (разница в долготе/っ): «' + rx + '» ≠ «' + rc + '».'};
  if (editDist(rx, rc) <= 2 && Math.max(rx.length, rc.length) >= 3) return {cat: 'similar', text: 'Похожее звучание: «' + rx + '» — ' + x.meaning + ', а «' + rc + '» — ' + card.meaning + '.'};
  return {cat: 'plain', text: 'Вы выбрали «' + (kind === 'jp' ? x.jp : x.meaning) + '» — это ' + (kind === 'jp' ? x.meaning : x.jp) + '.'};
}
/* заметка на обороте карточки: за что её обычно принимают и где ещё встречаются её кандзи */
function whyNote(card, pool){
  var bits = [], sim = similarTo(card, pool, 2);
  if (sim.length) bits.push('Легко спутать: ' + sim.map(function(x){ return x.jp + (x.reading && x.reading !== x.jp ? ' (' + x.reading + ')' : '') + ' — ' + x.meaning; }).join('; ') + '.');
  var ks = kanjiOf(card.jp).filter(function(k, i, a){ return a.indexOf(k) === i; }).slice(0, 2);
  ks.forEach(function(k){
    var oth = pool.filter(function(x){ return x.id !== card.id && x.jp.indexOf(k) >= 0; }).slice(0, 2);
    if (oth.length) bits.push(k + ': ' + oth.map(function(x){ return x.jp + ' (' + (x.reading || '') + ')'; }).join(', ') + '.');
  });
  return bits.join(' ');
}

/* ---------- адаптация сложности ---------- */
/* 0 — обычно; 1 — подсказка (чтение/значение); 2 — подсказка + меньше вариантов и непохожие ловушки */
function level(card, ctx){
  ctx = ctx || {};
  var l = card && card.lapses || 0, cm = ctx.cardMiss || 0, wr = ctx.wrongRun || 0;
  if (l >= 3 || cm >= 2 || wr >= 3) return 2;
  if (l >= 1 || cm >= 1 || wr >= 2) return 1;
  return 0;
}
/* какой вопрос задать: 'read' для слов с кандзи (чаще, если чтение подводит), иначе обычный */
function pickKind(card, trap, rng){
  if (!canAskReading(card)) return 'choice';
  var t = (trap && trap.read) || {n: 0, miss: 0}, base = 0.3;
  if (t.n >= 5) base += Math.min(0.3, t.miss / t.n * 0.6);
  if (card.miss && card.miss.read) base += 0.15;
  return rnd(rng) < base ? 'read' : 'choice';
}
function noteTrap(stats, kind, ok){
  if (!stats) return;
  var t = stats.trap || (stats.trap = {}), k = t[kind] || (t[kind] = {n: 0, miss: 0});
  k.n++; if (!ok) k.miss++;
}
function noteCardMiss(card, kind){ var m = card.miss || (card.miss = {}); m[kind] = (m[kind] || 0) + 1; m.last = Date.now(); }

/* ---------- грамматика: повторение прошлых глав по слабым местам ---------- */
/* done/err/seen — объекты состояния gp; chapter — текущая глава (0..22); возвращает {c, r} или null */
function pickReviewRule(GR, gp, chapter, rng){
  var cand = [], now = Date.now(), done = (gp && gp.done) || {}, err = (gp && gp.err) || {}, seen = (gp && gp.seen) || {};
  for (var c = 0; c < chapter; c++){
    var rs = GR[c] || [];
    for (var r = 0; r < rs.length; r++){
      var k = c + '-' + r;
      if (!done[k]) continue;
      var stale = seen[k] ? Math.min(3, (now - seen[k]) / (7 * 864e5)) : 3;
      cand.push({c: c, r: r, w: 1 + 3 * (err[k] || 0) + stale});
    }
  }
  if (!cand.length) return null;
  var sum = cand.reduce(function(a, x){ return a + x.w; }, 0), p = rnd(rng) * sum, i;
  for (i = 0; i < cand.length; i++){ p -= cand[i].w; if (p <= 0) return {c: cand[i].c, r: cand[i].r}; }
  return {c: cand[cand.length - 1].c, r: cand[cand.length - 1].r};
}
function noteGrammar(gp, key, ok){
  if (!gp || !key) return;
  gp.seen = gp.seen || {}; gp.err = gp.err || {};
  gp.seen[key] = Date.now();
  if (!ok) gp.err[key] = (gp.err[key] || 0) + 1;
  else if (gp.err[key] > 0 && Math.random() < 0.34) gp.err[key]--;       // верные ответы постепенно «прощают» старые ошибки
}

window.Course = {
  lessonOfTag: lessonOfTag, lessonOf: lessonOf, limit: limit, allowedNew: allowedNew, order: order,
  conf: conf, distractors: distractors, similarTo: similarTo, readingVariants: readingVariants, readingQuestion: readingQuestion,
  canAskReading: canAskReading, explain: explain, whyNote: whyNote, level: level, pickKind: pickKind,
  noteTrap: noteTrap, noteCardMiss: noteCardMiss, pickReviewRule: pickReviewRule, noteGrammar: noteGrammar,
  hasKanji: hasKanji, editDist: editDist, _norm: normReading
};
})();
