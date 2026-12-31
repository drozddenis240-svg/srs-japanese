/* kanji.js — вкладка «Кандзи»: карта локаций с порогами по лексике и грамматике.

   Модуль не трогает чужое состояние: читает прогресс через hooks.snapshot(), пишет только в state.kj (hooks.state()).
   Если файл не загрузился, остальные вкладки работают как раньше (window.Kanji === undefined).

   Данные (data-kanji.js) → build() → локации → уровни → задания (описание; сами тренировки — этап 2).

     локация  {id, lesson, name, icon, kanji[], levels[], gate?}     — по одной на урок Genki (или несколько)
     уровень  {key, type: 'k'|'w'|'f', name, chars[], words[], review[], tasks[]}
              k — «Кандзи N» (группа из ~5 кандзи), w — «Слова» (новые слова локации), f — «Итог» (всё + повтор прошлых локаций)
     задание  {t: тип, n: сколько вопросов}; типы — в TASKS ниже
     слово    {id, jp, rd, ru, lesson, chars[], loc}                — loc: индекс локации, где слово становится доступным

   Порог открытия локации урока L:
     score(лексика) = Σ(вес_n · освоение_n) / Σ вес_n по урокам n = 1…L, вес текущего урока L = 2, остальных 1
        освоение урока = (0,5·увиденных + 0,5·выученных) / слов в уроке      (новое 0, увиденное ½, выученное 1)
     score(грамматика) аналогично по главам 1…L: пройденный уровень даёт 0,7…1,0 (по звёздам), непройденный 0
     порог(L) = from + (to − from) · (L − 3) / 20, в процентах (см. cfg.gate в data-kanji.js)
     Локация открыта, если оба балла ≥ порога. Раз начатая локация обратно не закрывается. */
(function(){
'use strict';

var D = null;   // данные подхватываются лениво (data-kanji.js может загрузиться после этого файла)
var H = null, R = null, SNAP = null, B = null, OV = null, firstPaint = true;

var KRE = /[\u4E00-\u9FFF]/g;
var TASKS = {
  k2m: 'Кандзи → значение',
  m2k: 'Значение → кандзи',
  read: 'Чтение кандзи в слове',
  k2r: 'Кандзи → чтение',
  w2r: 'Чтение слова',
  w2m: 'Слово → перевод',
  wtrap: 'Правильное написание среди похожих',
  gap: 'Пропущенное кандзи в слове',
  sr: 'Чтение слова в предложении из грамматики',
  match: 'Соотнеси слова и значения'
};

/* ---------- утилиты ---------- */
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); }
function clamp(x, a, b){ return Math.max(a, Math.min(b, x)); }
function num(v, d){ return typeof v === 'number' && isFinite(v) ? v : d; }
function kanjiOf(s){ return String(s || '').match(KRE) || []; }
function uniq(a){ var m = {}, o = []; a.forEach(function(x){ if (!m[x]){ m[x] = 1; o.push(x); } }); return o; }
function plural(n, a, b, c){ var m = n % 100, k = n % 10; if (m > 10 && m < 20) return c; if (k === 1) return a; if (k >= 2 && k <= 4) return b; return c; }

function DEV(){ return !!(build().cfg && build().cfg.dev); }
function cfg(){
  var c = (D && D.cfg) || {}, g = c.gate || {};
  return {
    dev: c.devUnlockAll === true, perGroup: num(c.perGroup, 5), maxWords: num(c.maxWords, 12), perKanjiWords: num(c.perKanjiWords, 6), listMax: num(c.listMax, 80), minWords: num(c.minWords, 3), pass: num(c.pass, 0.8),
    gate: {vFrom: num(g.vFrom, 40), vTo: num(g.vTo, 70), gFrom: num(g.gFrom, 35), gTo: num(g.gTo, 65), curW: num(g.curW, 2)}
  };
}

/* ---------- сборка плана из данных ---------- */
function vocabList(){
  var out = [], V = window.VOCAB;
  // сначала свои слова: при совпадении «слово+чтение» они перекрывают запись из data-vocab.js (можно сдвинуть слово в другой урок)
  ((D && D.words) || []).forEach(function(w){ out.push({jp: w[0], rd: w[1], ru: w[2], lesson: w[3] || 1}); });
  if (V && V.entries) V.entries.forEach(function(e){
    var tag = V.tags[e[0]] || '', m = /Lesson\s+(\d+)/i.exec(tag);
    out.push({jp: e[1], rd: e[2], ru: e[3], lesson: m ? parseInt(m[1], 10) : 0});
  });
  return out;
}
function groupsOf(n, per){
  var k = Math.max(1, Math.ceil(n / per)), out = [], i;
  for (i = 0; i < k; i++) out.push([Math.floor(n * i / k), Math.floor(n * (i + 1) / k)]);
  return out;
}
function build(){
  D = window.KJ_DATA || D;
  if (B) return B;
  var C = cfg(), vl = vocabList(), cnt = {}, first = {}, used = {}, locs = [], explicit = {}, i;
  var audit = {dups: [], draft: [], noInfo: [], noExamples: []};
  vl.forEach(function(w){
    w.chars = uniq(kanjiOf(w.jp));
    w.chars.forEach(function(k){ cnt[k] = (cnt[k] || 0) + 1; if (!(k in first) || w.lesson < first[k]) first[k] = w.lesson; });
  });
  // 1) явные локации
  ((D && D.locs) || []).forEach(function(l, n){
    var ks = [];
    uniq(kanjiOf(l.kanji)).forEach(function(k){ if (used[k]) audit.dups.push(k + '@' + l.id); else { used[k] = 1; ks.push(k); } });
    if (!ks.length) return;
    explicit[l.lesson] = 1;
    locs.push({id: l.id || ('x' + n), lesson: l.lesson, name: l.name || ('Урок ' + l.lesson), icon: l.icon || '📖', gate: l.gate || null, chars: ks, auto: false, ord: n});
  });
  // 2) автоплан для уроков без явного списка. Если задан auto.pool (N5+N4), весь пул делится между этими уроками поровну:
  //    сперва берутся кандзи, уже встретившиеся в лексике Genki к этому уроку (самые частые), остаток добирается из пула.
  //    Так кандзи есть в КАЖДОМ уроке. Без пула — старое правило: по N самых частых кандзи лексики.
  var A = (D && D.auto) || {}, from = num(A.from, 11), to = num(A.to, 23), per = num(A.perLesson, 15), L, autoLs = [];
  for (L = from; L <= to; L++) if (!explicit[L]) autoLs.push(L);
  var poolArr = uniq(kanjiOf(A.pool || '')), usePool = poolArr.length > 0;
  var remaining = (usePool ? poolArr : Object.keys(cnt)).filter(function(k){ return !used[k]; });
  autoLs.forEach(function(L, j){
    var quota = usePool ? Math.ceil(remaining.length / (autoLs.length - j)) : per;
    var pick = remaining.filter(function(k){ return k in first && first[k] <= L; })
      .sort(function(a, b){ return (cnt[b] || 0) - (cnt[a] || 0) || first[a] - first[b] || (a < b ? -1 : 1); }).slice(0, quota);
    if (usePool && pick.length < quota){
      var left = remaining.filter(function(k){ return pick.indexOf(k) < 0; }).sort(function(a, b){
        return (first[a] == null ? 99 : first[a]) - (first[b] == null ? 99 : first[b]) || poolArr.indexOf(a) - poolArr.indexOf(b); });
      pick = pick.concat(left.slice(0, quota - pick.length));
    }
    if (!pick.length) return;
    pick.forEach(function(k){ used[k] = 1; });
    remaining = remaining.filter(function(k){ return !used[k]; });
    locs.push({id: 'a' + L, lesson: L, name: (A.names && A.names[L]) || ('Урок ' + L), icon: '📖', gate: null, chars: pick, auto: true, ord: 1000 + L});
    audit.draft.push(L);
  });
  // 2b) дополнительный слой Genki (auto.extra): не больше 3 на автолокацию, не раньше первого урока, где знак встречается в лексике
  var exArr = uniq(kanjiOf(A.extra || '')).filter(function(k){ return !used[k]; })
    .sort(function(a, b){ return (first[a] == null ? 99 : first[a]) - (first[b] == null ? 99 : first[b]) || (cnt[b] || 0) - (cnt[a] || 0); });
  var autoLocs = locs.filter(function(l){ return l.auto; }), exCount = {};
  exArr.forEach(function(k){
    var f = Math.max(first[k] == null ? from : first[k], from), t = null, i;
    for (i = 0; i < autoLocs.length; i++) if (autoLocs[i].lesson >= f && (exCount[autoLocs[i].id] || 0) < 3){ t = autoLocs[i]; break; }
    if (!t) t = autoLocs[autoLocs.length - 1];
    if (!t) return;
    t.chars.push(k); used[k] = 1; exCount[t.id] = (exCount[t.id] || 0) + 1;
  });
  locs.sort(function(a, b){ return a.lesson - b.lesson || a.ord - b.ord; });

  var kanjiLoc = {}, kmap = {};
  locs.forEach(function(l, idx){
    l.idx = idx; l.hue = (205 + idx * 41) % 360;
    l.kanji = l.chars.map(function(k){
      kanjiLoc[k] = idx;
      var inf = (D && D.info && D.info[k]) || null;
      var o = {ch: k, mean: inf ? inf[0] : '', on: inf ? inf[1] : '', kun: inf ? inf[2] : '', cnt: cnt[k] || 0, loc: idx, ex: []};
      if (!inf) audit.noInfo.push(k);
      kmap[k] = o; return o;
    });
  });
  // 3) слова: доступны там, где открыт последний их кандзи, и не раньше урока, в котором они есть в лексике Genki
  function firstLocBy(lesson){ for (var j = 0; j < locs.length; j++) if (locs[j].lesson >= lesson) return j; return -1; }
  var seen = {}, words = [];
  vl.forEach(function(w){
    if (!w.chars.length) return;
    var key = w.jp + '|' + w.rd; if (seen[key]) return;
    var mx = 0, ok = true;
    w.chars.forEach(function(k){ if (!(k in kanjiLoc)) ok = false; else mx = Math.max(mx, kanjiLoc[k]); });
    if (!ok) return;
    var fl = firstLocBy(w.lesson); if (fl < 0) return;
    w.loc = Math.max(mx, fl); w.id = 'w' + words.length; seen[key] = 1; words.push(w);
  });
  var wmap = {};
  words.forEach(function(w){
    wmap[w.id] = w;
    w.chars.forEach(function(k){ if (kmap[k] && kmap[k].loc === w.loc) kmap[k].ex.push(w); });
  });
  function wsort(a, b){ return a.chars.length - b.chars.length || a.lesson - b.lesson || a.jp.length - b.jp.length; }
  Object.keys(kmap).forEach(function(k){
    kmap[k].ex.sort(wsort); kmap[k].ex = kmap[k].ex.slice(0, C.perKanjiWords);
    if (!kmap[k].ex.length) audit.noExamples.push(k);
  });
  // 4) уровни и описание заданий
  locs.forEach(function(l, idx){
    var key = l.id, lv = [], nw = words.filter(function(w){ return w.loc === idx; }).sort(wsort);
    nw.sort(function(a, b){ return a.lesson - b.lesson || wsort(a, b); });
    l.newWords = nw.slice(0, C.listMax);
    l.wordsTotal = nw.length;
    // один уровень = один кандзи; старый ключ группы («lN.kM») запоминаем в legacy для миграции отметок
    var grp = groupsOf(l.kanji.length, C.perGroup);
    l.kanji.forEach(function(k, ci){
      var gi = 0; grp.forEach(function(g, j){ if (ci >= g[0] && ci < g[1]) gi = j; });
      var tasks = [{t: 'k2m', n: 1}, {t: 'm2k', n: 1}, {t: 'read', n: 1}, {t: 'w2m', n: 2}, {t: 'gap', n: 2}, {t: 'wtrap', n: 1}, {t: 'sr', n: 1}];
      lv.push({key: key + '.k:' + k.ch, type: 'k', n: ci + 1, loc: idx, name: String(k.mean || k.ch).split(/[;,]/)[0].trim(), glyph: k.ch, chars: [k.ch], words: [], review: [], tasks: tasks, legacy: key + '.k' + (gi + 1)});
    });
    var rev = [];
    [idx - 1, idx - 2].forEach(function(j){ if (j >= 0) rev = rev.concat(locs[j].chars); });
    rev.sort(function(a, b){ return (cnt[b] || 0) - (cnt[a] || 0); });
    lv.push({key: key + '.f', type: 'f', n: 1, loc: idx, name: 'Итог', glyph: '★', chars: l.chars.slice(), words: l.newWords.slice(0, 6).map(function(w){ return w.id; }),
             review: rev.slice(0, 6), tasks: [{t: 'k2m', n: 3}, {t: 'm2k', n: 2}, {t: 'w2r', n: 3}, {t: 'wtrap', n: 2}, {t: 'gap', n: 2}, {t: 'sr', n: 2}, {t: 'match', n: 1}]});
    l.levels = lv;
  });
  B = {cfg: C, locs: locs, words: words, wmap: wmap, kmap: kmap, kanjiLoc: kanjiLoc, audit: audit,
       total: locs.reduce(function(s, l){ return s + l.kanji.length; }, 0)};
  return B;
}
function findLevel(key){
  var b = build(), r = null;
  b.locs.forEach(function(l){ l.levels.forEach(function(v){ if (v.key === key) r = v; }); });
  return r;
}

/* ---------- пороги открытия ---------- */
function score(arr, upto, curW){
  var s = 0, sw = 0, rows = [], n, a, w;
  for (n = 1; n <= upto; n++){
    a = arr && arr[n]; if (!a || !a.total) continue;
    w = n === upto ? curW : 1; s += w * a.m; sw += w;
    rows.push({n: n, m: a.m, w: w, a: a});
  }
  return {pct: sw ? Math.round(100 * s / sw) : 100, pts: s, max: sw, rows: rows};
}
function needFor(loc, which){
  var g = build().cfg.gate, t = clamp((loc.lesson - 3) / 20, 0, 1);
  if (loc.gate && typeof loc.gate[which === 'v' ? 0 : 1] === 'number') return loc.gate[which === 'v' ? 0 : 1];
  return which === 'v' ? Math.round(g.vFrom + (g.vTo - g.vFrom) * t) : Math.round(g.gFrom + (g.gTo - g.gFrom) * t);
}
function gateOf(loc, snap){
  var g = build().cfg.gate, out = {}, ok = true;
  ['v', 'g'].forEach(function(w){
    var sc = score(w === 'v' ? snap.vocab : snap.grammar, loc.lesson, g.curW), need = needFor(loc, w);
    var weak = sc.rows.filter(function(r){ return r.m < 0.6; }).sort(function(a, b){ return a.m - b.m; }).slice(0, 2);
    out[w] = {pct: sc.pct, need: need, miss: Math.max(0, need - sc.pct), ok: sc.pct >= need, rows: sc.rows, weak: weak, pts: sc.pts, max: sc.max};
    if (!out[w].ok) ok = false;
  });
  out.ok = ok;
  return out;
}

/* ---------- состояние ---------- */
function S(){
  var s = H.state();
  if (!s.done || typeof s.done !== 'object') s.done = {};
  if (!s.opened || typeof s.opened !== 'object') s.opened = {};   // локации, у которых стёрт белый слой
  if (!s.scr || typeof s.scr !== 'object') s.scr = {};            // частично стёртые слои: {локация: {p: % стёртого, m: маска}}
  if (!s.lv || typeof s.lv !== 'object') s.lv = {};               // статистика уровней: {ключ: {n, best, last, ts, miss}}
  migrate(s);
  return s;
}
// Старые уровни-группы («l3.k1» = 5 кандзи) → новые уровни по одному кандзи («l3.k:日»). Старая отметка остаётся нетронутой.
function migrate(s){
  var k, m, b, l, gi, grp, o;
  for (k in s.done){
    m = /^(.+)\.k(\d+)$/.exec(k); o = s.done[k];
    if (!m || !o || o.mg) continue;
    b = build(); l = b.locs.filter(function(x){ return x.id === m[1]; })[0]; o.mg = 1;
    if (!l) continue;
    grp = groupsOf(l.kanji.length, b.cfg.perGroup)[parseInt(m[2], 10) - 1]; if (!grp) continue;
    l.kanji.slice(grp[0], grp[1]).forEach(function(kk){
      var nk = l.id + '.k:' + kk.ch;
      if (!s.done[nk]) s.done[nk] = {ts: o.ts || Date.now(), best: o.best || 100, stars: o.stars || 1, n: o.n || 1, mig: 1};
    });
  }
}
function mode(){ return S().mode === 'list' ? 'list' : 'map'; }
function model(){
  var b = build(), done = S().done, learned = 0, locsDone = 0, cur = -1;
  var vm = b.locs.map(function(l){
    var g = gateOf(l, SNAP), dn = 0;
    l.levels.forEach(function(v){ if (done[v.key]){ dn++; if (v.type === 'k') learned += v.chars.length; } });
    var all = dn === l.levels.length, opened = !!S().opened[l.id] || dn > 0;
    // locked — условия не выполнены; ready — выполнены, но белый слой ещё не стёрт; open — стёрт; done — все уровни пройдены
    var state = all ? 'done' : ((opened || b.cfg.dev) ? 'open' : (g.ok ? 'ready' : 'locked'));
    if (all) locsDone++;
    if (cur < 0 && (state === 'open' || state === 'ready')) cur = l.idx;
    return {l: l, g: g, dn: dn, state: state};
  });
  var firstLocked = -1;
  vm.forEach(function(m, i){ if (firstLocked < 0 && m.state === 'locked') firstLocked = i; });
  return {vm: vm, learned: learned, locsDone: locsDone, cur: cur, firstLocked: firstLocked,
          opened: vm.filter(function(m){ return m.state === 'open' || m.state === 'done'; }).length,
          ready: vm.filter(function(m){ return m.state === 'ready'; }).length};
}

/* ---------- разметка ---------- */
function bar(pct, need, ok){
  return '<div class="kj-bar' + (ok ? ' ok' : '') + '"><i style="width:' + clamp(pct, 0, 100) + '%"></i><u style="left:' + clamp(need, 0, 100) + '%"></u></div>';
}
function meterHTML(kind, g){
  var vocab = kind === 'v', t = vocab ? 'Лексика' : 'Грамматика', go = vocab ? 'path' : 'gpath';
  var txt;
  if (g.ok) txt = 'Достаточно ✓';
  else {
    txt = 'Не хватает ' + g.miss + '%';
    if (g.weak.length) txt += '. Подтяните: ' + g.weak.map(function(r){
      return vocab ? 'урок ' + r.n + ' — ' + Math.round(r.m * 100) + '% (не начато ' + (r.a.total - r.a.seen) + ' ' + plural(r.a.total - r.a.seen, 'слово', 'слова', 'слов') + ')'
                   : 'глава ' + r.n + ' — пройдено ' + r.a.done + ' из ' + r.a.total;
    }).join('; ');
  }
  var bd = g.rows.map(function(r){
    return '<span class="kj-r' + (r.m < 0.6 ? ' low' : '') + '">' + r.n + (r.w > 1 ? '×' + r.w : '') + ' · ' + Math.round(r.m * 100) + '%</span>';
  }).join('');
  return '<div class="kj-m' + (g.ok ? ' ok' : '') + '">' +
    '<div class="kj-mh"><b>' + t + '</b><span>' + g.pct + '% из ' + g.need + '%</span></div>' + bar(g.pct, g.need, g.ok) +
    '<div class="kj-mt">' + esc(txt) + '</div>' +
    (bd ? '<details class="kj-bd"><summary>По урокам (' + (vocab ? 'урок' : 'глава') + ' · освоение)</summary><div class="kj-rs">' + bd + '</div></details>' : '') +
    (g.ok ? '' : '<button class="btn sm sec" data-kj="go" data-v="' + go + '">' + (vocab ? 'К лексике' : 'К грамматике') + '</button>') +
    '</div>';
}
function nodeHTML(v, st, cur, i){
  var cls = 'kj-n ' + st + (cur ? ' cur' : '') + ' t-' + v.type;
  var sub = v.type === 'k' ? v.chars.join('') : (v.type === 'w' ? 'новые слова' : 'повторение');
  var rec = S().done[v.key];
  var stars = rec ? '<em>' + '★'.repeat(rec.stars || 1) + '</em>' : '';
  return '<button class="' + cls + '" data-kj="lvl" data-k="' + v.key + '"' + (st === 'lock' ? ' aria-disabled="true"' : '') + '>' +
    '<span class="kj-c"><b>' + esc(v.glyph) + '</b>' + (st === 'done' ? '<i class="kj-ck">✓</i>' : '') + (st === 'lock' || st === 'wait' ? '<i class="kj-lk">🔒</i>' : '') + '</span>' +
    '<span class="kj-nt"><strong>' + esc(v.name) + '</strong><small>' + esc(sub) + '</small>' + stars + '</span></button>';
}
function locHTML(m, isCur, openIt){
  var l = m.l, g = m.g, done = S().done, st = m.state;
  var chip = st === 'done' ? 'Пройдена' : (st === 'open' ? 'Открыта' : (st === 'ready' ? 'Готова' : 'Закрыта'));
  var sub = 'Урок ' + l.lesson + ' · ' + l.kanji.length + ' кандзи' + (m.dn ? ' · ' + m.dn + '/' + l.levels.length : '');
  var head = '<summary class="kj-lh"><span class="kj-li">' + l.icon + '</span><span class="kj-lt"><b>' + esc(l.name) + '</b><small>' + sub + '</small></span>' +
    '<span class="kj-chip ' + st + '">' + (st === 'locked' ? '🔒 ' : '') + chip + '</span></summary>';
  var body = '';
  if (st === 'locked'){
    body += '<div class="kj-gate"><p class="kj-gh">Чтобы открыть, нужно набрать:</p>' + meterHTML('v', g.v) + meterHTML('g', g.g) + '</div>';
    body += '<div class="kj-prev" aria-label="Кандзи этой локации">' + l.kanji.map(function(k){ return '<span>' + k.ch + '</span>'; }).join('') + '</div>';
  } else if (st === 'ready'){
    body += '<p class="kj-note">Условия выполнены. Сотрите белый слой на карте, и локация откроется.</p><div class="kj-gate"><button class="btn sm" data-kj="mode" data-v="map">Открыть на карте</button></div>';
  } else {
    if (st === 'open' && !g.ok) body += '<p class="kj-note">Локация уже начата, поэтому остаётся открытой.</p>';
    var prevDone = true, first = true, html = '';
    l.levels.forEach(function(v){
      var d = !!done[v.key], s = d ? 'done' : ((prevDone || DEV()) ? 'open' : 'wait');
      html += nodeHTML(v, s, !d && (prevDone || DEV()) && isCur && first, 0);
      if (!d && (prevDone || DEV())) first = false;
      prevDone = d;
    });
    body += '<div class="kj-path">' + html + '</div>';
    body += '<div class="kj-gate"><button class="btn sm' + (wordsOpen(l) ? '' : ' sec') + '" data-kj="words" data-loc="' + l.id + '">' + (wordsOpen(l) ? '📖 Слова и итог локации' : '🔒 Слова и итог — после последнего уровня') + '</button></div>';
  }
  return '<section class="kj-loc s-' + st + (isCur ? ' is-cur' : '') + '" id="kjl-' + l.id + '" style="--h:' + l.hue + '"><details' + (openIt ? ' open' : '') + '>' + head + body + '</details></section>';
}
function wordsOpen(l){ return !!S().done[l.id + '.f']; }
function locById(id){ return build().locs.filter(function(x){ return x.id === id; })[0]; }
function openGate(id){
  var m = model().vm.filter(function(x){ return x.l.id === id; })[0]; if (!m) return;
  var o = ovEl();
  o.innerHTML = '<div class="kj-sheet kj-howsheet" role="dialog" aria-modal="true"><div class="kj-sh"><div><b>' + esc(m.l.icon + ' ' + m.l.name) + '</b><small>Урок ' + m.l.lesson + ' · закрыто облаком</small></div><button class="kj-x" data-kj="close" aria-label="Закрыть">✕</button></div>' +
    '<div class="kj-gate"><p class="kj-gh">Чтобы открыть, нужно набрать:</p>' + meterHTML('v', m.g.v) + meterHTML('g', m.g.g) + '</div><div class="row-f"><button class="btn sec" data-kj="close">Закрыть</button></div></div>';
  o.classList.add('open');
}
function openSummary(id){
  var l = locById(id); if (!l) return;
  var o = ovEl(), st = S(), b = build(), ks = l.levels.filter(function(v){ return v.type === 'k'; }), dn = l.levels.filter(function(v){ return !!st.done[v.key]; }).length, h;
  if (!wordsOpen(l)){      // доступ только после последнего уровня локации
    o.innerHTML = '<div class="kj-sheet kj-howsheet" role="dialog" aria-modal="true"><div class="kj-sh"><b>' + esc(l.name) + ' · слова и итог</b><button class="kj-x" data-kj="close" aria-label="Закрыть">✕</button></div>' +
      '<p class="kj-note">🔒 Общий список слов и итог откроются после прохождения последнего уровня («Итог»). Пройдено уровней: ' + dn + ' из ' + l.levels.length + '.</p><div class="row-f"><button class="btn" data-kj="close">Понятно</button></div></div>';
    o.classList.add('open'); return;
  }
  var ws = l.newWords, known = ws.filter(function(w){ return wordState(w)[0] === 'known'; }).length, sum = 0, cnt = 0;
  l.levels.forEach(function(v){ var d = st.done[v.key]; if (d){ sum += d.best || 100; cnt++; } });
  h = '<div class="kj-sheet kj-sum" role="dialog" aria-modal="true"><div class="kj-sh"><div><b>' + esc(l.icon + ' ' + l.name) + ' · итог</b><small>Урок ' + l.lesson + '</small></div><button class="kj-x" data-kj="close" aria-label="Закрыть">✕</button></div>' +
    '<p class="kj-note">Уровней пройдено: ' + dn + ' из ' + l.levels.length + ' · средний результат ' + (cnt ? Math.round(sum / cnt) : 0) + '% · слов «знаю»: ' + known + ' из ' + ws.length + '.</p>' +
    '<h4>Кандзи локации</h4><div class="kj-kg">' + ks.map(function(v){ var k = b.kmap[v.chars[0]], d = st.done[v.key]; return '<div class="kj-k"><b>' + v.chars[0] + '</b><div><span class="kj-km">' + esc(k.mean || '—') + '</span><small>' + (k.on ? 'オン: ' + esc(k.on) : '') + (k.on && k.kun ? '<br>' : '') + (k.kun ? 'くん: ' + esc(k.kun) : '') + '</small><small>' + (d ? '★'.repeat(d.stars || 1) : '') + '</small></div></div>'; }).join('') + '</div>' +
    '<h4>Все слова локации (' + ws.length + ')</h4><ul class="kj-wl">' + ws.map(wordRow).join('') + '</ul><div class="row-f"><button class="btn sec" data-kj="close">Закрыть</button></div></div>';
  o.innerHTML = h; o.classList.add('open');
  var bx = o.querySelector('.kj-sheet'); if (bx) bx.scrollTop = 0;
}
function worldCtx(){
  return {R: R, S: S, build: build, model: model, levelProgress: levelProgress, openSheet: openSheet, openSummary: openSummary, openGate: openGate, wordsOpen: wordsOpen, dev: DEV,
    save: function(){ H.save(); }, toast: function(t){ if (H && H.toast) H.toast(t); }, fx: function(k, c){ window.Kanji.fx(k, c); },
    refresh: function(){ SNAP = H.snapshot(); paint(); }};
}
function noteWrite(key, r){
  var s = S(), x = s.lv[key] || {n: 0, best: 0, last: 0, miss: {}};
  x.wr = {n: ((x.wr && x.wr.n) || 0) + 1, best: Math.max((x.wr && x.wr.best) || 0, r.stars || 1), ts: Date.now()};
  s.lv[key] = x; H.save();
}
function howBody(){
  var C = build().cfg, g = C.gate;
  return '<p>У каждой локации есть урок Genki. Когда два балла не ниже порога, на локации появляется белый слой: сотрите его пальцем или мышью (или нажмите «Стереть всё»), и локация откроется.</p>' +
    '<p><b>Лексика</b> — среднее освоение слов уроков с 1-го по этот. Новое слово — 0, увиденное — ½, выученное (интервал от 6 дней) — 1.</p>' +
    '<p><b>Грамматика</b> — среднее по главам с 1-й по эту. Пройденный уровень даёт от 70% до 100% (по звёздам), непройденный — 0.</p>' +
    '<p>Урок локации считается дважды: слова и грамматика этого урока важнее. Порог растёт от ' + g.vFrom + '% (урок 3) до ' + g.vTo + '% (урок 23) для лексики и от ' + g.gFrom + '% до ' + g.gTo + '% для грамматики. Начатая локация обратно не закрывается.</p>' +
    '<p>Кольцо вокруг кружка — готовность слов уровня (по вашим карточкам). Золотой кружок с галочкой — уровень пройден.</p>' +
    '<p>Каждый кружок — одно кандзи: знакомство, порядок черт, письмо от руки, затем задания. Общий список слов и итог локации открываются только после последнего уровня («Итог»).</p>';
}
function howHTML(){ return '<details class="kj-how"><summary>Как открываются локации</summary>' + howBody() + '</details>'; }
function paintList(){
  if (!R) return;
  document.body.classList.remove('kj-map');
  var b = build(), m = model(), pct = b.total ? Math.round(m.learned / b.total * 100) : 0, i, h = '';
  h += '<div class="kj"><div class="panel kj-hero"><div class="kj-ht"><i class="kj-hk">字</i><div><h2>Кандзи</h2><div class="muted small">Идут за лексикой и грамматикой: сначала слова урока, потом его кандзи.</div>' + (DEV() ? '<div class="kjm-dev">⚠ Тестовый режим: все локации и уровни открыты</div>' : '') + '</div></div>' +
    '<div class="kj-hs"><div><b>' + m.learned + '</b><span>из ' + b.total + ' кандзи выучено</span></div><div><b>' + m.locsDone + '</b><span>из ' + b.locs.length + ' локаций пройдено</span></div><div><b>' + m.opened + '</b><span>локаций открыто</span></div></div>' +
    '<div class="kj-bar big"><i style="width:' + pct + '%"></i></div><div class="row-f"><button class="btn sm" data-kj="mode" data-v="map">Показать карту</button></div>' + howHTML() + '</div>';
  for (i = 0; i < m.vm.length; i++){
    var x = m.vm[i], isCur = i === m.cur;
    h += locHTML(x, isCur, isCur || i === m.firstLocked);
  }
  h += '</div>';
  var y = window.pageYOffset;
  R.innerHTML = h;
  if (firstPaint){
    firstPaint = false;
    var tgt = m.cur >= 0 ? m.vm[m.cur].l.id : (m.firstLocked >= 0 ? m.vm[m.firstLocked].l.id : null);
    if (tgt && m.cur > 0) setTimeout(function(){ var el = document.getElementById('kjl-' + tgt); if (el) el.scrollIntoView({block: 'start'}); }, 0);
  } else window.scrollTo(0, y);
}

/* ---------- карта: граф регионов, камера, скретч-слой ---------- */
var MAPW = 560, MAPH = 440, PX = 640, PY = 520, KMAX = 1.8;
var CELLS = [[0, 0], [1, 0], [0, -1], [-1, 0], [0, 1], [1, -1], [-1, -1], [-1, 1], [1, 1],
             [2, 0], [-2, 0], [0, -2], [0, 2], [2, -2], [-2, 2], [-2, -2], [2, 2], [2, -1], [-2, 1], [-1, -2], [1, 2], [-2, -1]];
var CAM = {x: 0, y: 0, k: 0.7, init: false}, MV = null, SC = null, MODEL = null, camRaf = 0, MASKS = {};

function ringCells(r){
  var a = [], x, y;
  for (x = -r; x <= r; x++) for (y = -r; y <= r; y++) if (Math.max(Math.abs(x), Math.abs(y)) === r) a.push([x, y]);
  return a.sort(function(p, q){ return Math.atan2(p[1], p[0]) - Math.atan2(q[1], q[0]); });
}
// i-я локация → клетка сетки: сначала крест (В, С, З, Ю), потом диагонали, дальше кольцами — карта растёт во все стороны
function cellOf(i){
  if (i < CELLS.length) return CELLS[i];
  var j = i - CELLS.length, r = 3, c;
  for (;;){ c = ringCells(r); if (j < c.length) return c[j]; j -= c.length; r++; }
}
function parentOf(i){
  var c = cellOf(i), best = 0, bd = 1e9, j, d, p;
  for (j = 0; j < i; j++){ p = cellOf(j); d = Math.pow(p[0] - c[0], 2) + Math.pow(p[1] - c[1], 2); if (d < bd){ bd = d; best = j; } }
  return best;
}
function nodePos(i, n){
  var t = n > 1 ? i / (n - 1) : 0.5;
  return {x: 74 + t * (MAPW - 148), y: 270 + (i % 2 ? 56 : -34) + Math.sin(i * 1.7) * 8};
}
// готовность слов уровня 0…1 (кольцо вокруг кружка); пройденный уровень — 1
function levelProgress(v){
  if (S().done[v.key]) return 1;
  var b = build(), sc = [], lvr = S().lv[v.key], bestP = lvr ? Math.min(0.95, (lvr.best || 0) / 100) : 0;
  function ws(w){ var s = wordState(w)[0]; return s === 'known' ? 1 : (s === 'seen' ? 0.5 : 0); }
  if (v.type === 'k') v.chars.forEach(function(ch){
    var ex = b.kmap[ch].ex; sc.push(ex.length ? ex.reduce(function(s, w){ return s + ws(w); }, 0) / ex.length : 0);
  });
  else v.words.forEach(function(id){ sc.push(ws(b.wmap[id])); });
  return Math.max(bestP, sc.length ? Math.min(0.95, sc.reduce(function(s, x){ return s + x; }, 0) / sc.length) : 0);
}
function ringHTML(p, st){
  var C = 2 * Math.PI * 33;
  return '<svg class="kjm-rg" viewBox="0 0 76 76" aria-hidden="true"><circle class="bg" cx="38" cy="38" r="33"/>' +
    '<circle class="fg" cx="38" cy="38" r="33" stroke-dasharray="' + (C * p).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 38 38)"/></svg>';
}
function meterCompact(kind, g){
  var vocab = kind === 'v';
  var txt = g.ok ? 'Достаточно ✓' : 'Не хватает ' + g.miss + '%';
  if (!g.ok && g.weak.length) txt += ' · слабее всего: ' + g.weak.map(function(r){ return (vocab ? 'урок ' : 'глава ') + r.n + ' (' + Math.round(r.m * 100) + '%)'; }).join(', ');
  return '<div class="kj-m kjm-m' + (g.ok ? ' ok' : '') + '"><div class="kj-mh"><b>' + (vocab ? 'Лексика' : 'Грамматика') + '</b><span>' + g.pct + '% из ' + g.need + '%</span></div>' +
    bar(g.pct, g.need, g.ok) + '<div class="kj-mt">' + esc(txt) + '</div>' +
    (g.ok ? '' : '<button class="btn sm sec" data-kj="go" data-v="' + (vocab ? 'path' : 'gpath') + '">' + (vocab ? 'К лексике' : 'К грамматике') + '</button>') + '</div>';
}
function regionHTML(m, cell, isCur){
  var l = m.l, st = m.state, g = m.g, done = S().done, dpr = Math.min(2, window.devicePixelRatio || 1);
  var left = cell[0] * PX - MAPW / 2, top = cell[1] * PY - MAPH / 2;
  var chip = st === 'done' ? 'Пройдена' : (st === 'open' ? 'Открыта' : (st === 'ready' ? 'Готова' : 'Закрыта'));
  var h = '<section class="kjm-r st-' + st + ' th' + (l.idx % 8) + (isCur ? ' is-cur' : '') + '" id="kjl-' + l.id + '" data-loc="' + l.id + '" style="left:' + left + 'px;top:' + top + 'px;--h:' + l.hue + '">' +
    '<div class="kjm-bg"></div><div class="kjm-big" aria-hidden="true">' + l.icon + '</div>' +
    '<header class="kjm-rh"><span class="kjm-ri">' + l.icon + '</span><span class="kjm-rt"><b>' + esc(l.name) + '</b><small>Урок ' + l.lesson + ' · ' + l.kanji.length + ' кандзи' + (m.dn ? ' · ' + m.dn + '/' + l.levels.length : '') + '</small></span><span class="kj-chip ' + (st === 'ready' ? 'open' : st) + '">' + (st === 'locked' ? '🔒 ' : '') + chip + '</span></header>';
  if (st === 'locked'){
    h += '<div class="kjm-lock"><p>Чтобы появился белый слой, нужно набрать:</p>' + meterCompact('v', g.v) + meterCompact('g', g.g) + '</div>';
  } else {
    var n = l.levels.length, pts = l.levels.map(function(v, i){ return nodePos(i, n); }), prevDone = true, first = true, nodes = '', paths = '';
    h += '<div class="kjm-gl">' + l.kanji.map(function(k){ return '<span>' + k.ch + '</span>'; }).join('') + '</div>';
    l.levels.forEach(function(v, i){
      var d = !!done[v.key], s = d ? 'done' : ((prevDone || DEV()) ? 'open' : 'wait'), cur = !d && (prevDone || DEV()) && isCur && first, p = pts[i];
      if (i) { var q = pts[i - 1], dx = (p.x - q.x) / 2; paths += '<path class="' + (done[l.levels[i - 1].key] ? 'on' : '') + '" d="M' + q.x + ' ' + q.y + ' C' + (q.x + dx) + ' ' + q.y + ' ' + (p.x - dx) + ' ' + p.y + ' ' + p.x + ' ' + p.y + '"/>'; }
      nodes += '<button class="kjm-n ' + s + (cur ? ' cur' : '') + ' t-' + v.type + '" style="left:' + (p.x - 38) + 'px;top:' + (p.y - 38) + 'px" data-kj="lvl" data-k="' + v.key + '"' + (s === 'wait' ? ' aria-disabled="true"' : '') + ' aria-label="' + esc(l.name + ': ' + v.name) + '">' +
        ringHTML(levelProgress(v), s) + '<b>' + esc(v.glyph) + '</b>' + (d ? '<i class="kj-ck">✓</i>' : '') + (s === 'wait' ? '<i class="kj-lk">🔒</i>' : '') +
        '<span class="kjm-nl">' + esc(v.name) + (rec(v.key) ? ' ' + '★'.repeat(rec(v.key).stars || 1) : '') + '</span></button>';
      if (!d && prevDone) first = false;
      prevDone = d;
    });
    h += '<svg class="kjm-pt" viewBox="0 0 ' + MAPW + ' ' + MAPH + '" aria-hidden="true">' + paths + '</svg>' + nodes;
    if (st === 'ready'){
      h += '<canvas class="kjm-scr" width="' + Math.round(MAPW * dpr) + '" height="' + Math.round(MAPH * dpr) + '" data-loc="' + l.id + '" aria-label="Белый слой: сотрите его, чтобы открыть локацию"></canvas>' +
        '<div class="kjm-sh"><span class="kjm-pc">Стёрто 0%</span><button class="btn sm" data-kj="all" data-loc="' + l.id + '">Стереть всё</button></div>';
    }
  }
  return h + '</section>';
}
function rec(key){ return S().done[key]; }
function worldBounds(m, maxVis){
  var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, i, c;
  for (i = 0; i <= maxVis; i++){ c = cellOf(i); x0 = Math.min(x0, c[0] * PX - MAPW / 2); x1 = Math.max(x1, c[0] * PX + MAPW / 2); y0 = Math.min(y0, c[1] * PY - MAPH / 2); y1 = Math.max(y1, c[1] * PY + MAPH / 2); }
  return {x0: x0, x1: x1, y0: y0, y1: y1};
}
function buildWorld(){
  var m = MODEL = model(), vm = m.vm, last = 0, i, h = '', edges = '';
  vm.forEach(function(x, j){ if (x.state !== 'locked') last = j; });
  var maxVis = Math.min(vm.length - 1, last + 1);          // видны открытые области и одна закрытая «следующая»
  for (i = 1; i <= maxVis; i++){
    var a = cellOf(parentOf(i)), b = cellOf(i), on = vm[i].state !== 'locked';
    edges += '<line class="' + (on ? 'on' : '') + '" x1="' + a[0] * PX + '" y1="' + a[1] * PY + '" x2="' + b[0] * PX + '" y2="' + b[1] * PY + '"/>';
  }
  h += '<svg class="kjm-ed" width="1" height="1" aria-hidden="true">' + edges + '</svg>';
  for (i = 0; i <= maxVis; i++) h += regionHTML(vm[i], cellOf(i), i === m.cur);
  var keep = {};
  MV.world.querySelectorAll('canvas.kjm-scr:not(.gone)').forEach(function(c){ keep[c.dataset.loc] = c; });   // частично стёртые слои не сбрасываем
  MV.world.innerHTML = h;
  MV.bounds = worldBounds(m, maxVis); MV.maxVis = maxVis;
  MV.world.querySelectorAll('canvas.kjm-scr').forEach(function(c){
    var old = keep[c.dataset.loc];
    if (old){ c.parentNode.replaceChild(old, c); var pc = old.parentNode.querySelector('.kjm-pc'), mk = MASKS[old.dataset.loc]; if (pc && mk) pc.textContent = 'Стёрто ' + Math.min(100, Math.round(mk.frac / 0.7 * 100)) + '%'; }
    else { paintFrost(c); delete MASKS[c.dataset.loc]; restoreScratch(c); }
  });
  var hud = document.getElementById('kjhud');
  if (hud) hud.innerHTML = '<i>字</i><span><b>' + m.learned + ' / ' + build().total + '</b> кандзи выучено</span>' + (DEV() ? '<em class="kjm-dev">⚠ Тест: всё открыто</em>' : (m.ready ? '<em>Готово к открытию: ' + m.ready + '</em>' : ''));
}
function paintFrost(cv){
  var ctx = cv.getContext('2d'), w = cv.width, h = cv.height, d = w / MAPW, i;
  var g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, 'rgba(255,255,255,.97)'); g.addColorStop(0.5, 'rgba(236,240,255,.96)'); g.addColorStop(1, 'rgba(255,255,255,.97)');
  ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  for (i = 0; i < 160; i++){
    ctx.fillStyle = i % 3 ? 'rgba(210,216,245,.55)' : 'rgba(255,255,255,.9)';
    ctx.beginPath(); ctx.arc(Math.random() * w, Math.random() * h, (1.5 + Math.random() * 5) * d, 0, 6.3); ctx.fill();
  }
  ctx.textAlign = 'center'; ctx.fillStyle = '#6a5ad6';
  ctx.font = '700 ' + (30 * d) + 'px system-ui,sans-serif'; ctx.fillText('Сотрите, чтобы открыть', w / 2, h / 2 - 6 * d);
  ctx.font = (20 * d) + 'px system-ui,sans-serif'; ctx.fillStyle = '#8f86c9'; ctx.fillText('проведите пальцем или мышью', w / 2, h / 2 + 30 * d);
  ctx.font = (16 * d) + 'px system-ui,sans-serif'; ctx.fillText('двумя пальцами или Shift — двигать и масштабировать карту', w / 2, h / 2 + 62 * d);
  ctx.font = (44 * d) + 'px system-ui,sans-serif'; ctx.fillText('✨', w / 2, h / 2 - 64 * d);
}

/* камера */
function measure(){ var r = MV.vp.getBoundingClientRect(); MV.vw = r.width; MV.vh = r.height; MV.left = r.left; MV.top = r.top; }
function kRange(){
  var b = MV.bounds, f = Math.min(MV.vw / (b.x1 - b.x0), MV.vh / (b.y1 - b.y0));
  return [Math.min(0.3, f * 0.9), KMAX];
}
function clampCam(){
  var b = MV.bounds, kr = kRange();
  CAM.k = clamp(CAM.k, kr[0], kr[1]);
  CAM.x = clamp(CAM.x, MV.vw * 0.15 - b.x1 * CAM.k, MV.vw * 0.85 - b.x0 * CAM.k);
  CAM.y = clamp(CAM.y, MV.vh * 0.15 - b.y1 * CAM.k, MV.vh * 0.85 - b.y0 * CAM.k);
}
function applyCam(){ if (!MV) return; clampCam(); MV.world.style.transform = 'translate(' + CAM.x.toFixed(1) + 'px,' + CAM.y.toFixed(1) + 'px) scale(' + CAM.k.toFixed(4) + ')'; }
function zoomAt(f, cx, cy){
  var nk = clamp(CAM.k * f, kRange()[0], KMAX), r = nk / CAM.k;
  CAM.x = cx - (cx - CAM.x) * r; CAM.y = cy - (cy - CAM.y) * r; CAM.k = nk; applyCam();
}
function tweenTo(x, y, k, ms){
  cancelAnimationFrame(camRaf);
  if (!ms){ CAM.x = x; CAM.y = y; CAM.k = k; applyCam(); return; }
  var x0 = CAM.x, y0 = CAM.y, k0 = CAM.k, t0 = performance.now();
  (function step(now){
    var t = clamp((now - t0) / ms, 0, 1), e = 1 - Math.pow(1 - t, 3);
    CAM.x = x0 + (x - x0) * e; CAM.y = y0 + (y - y0) * e; CAM.k = k0 + (k - k0) * e; applyCam();
    if (t < 1) camRaf = requestAnimationFrame(step);
  })(t0);
}
function fitK(w, h){ return clamp(Math.min(MV.vw / w, MV.vh / h), 0.25, 1.1); }
function centerOn(idx, ms){
  var c = cellOf(idx), k = fitK(MAPW + 70, MAPH + 90);
  tweenTo(MV.vw / 2 - c[0] * PX * k, MV.vh / 2 - c[1] * PY * k, k, ms);
}
function fitAll(ms){
  var b = MV.bounds, w = b.x1 - b.x0, h = b.y1 - b.y0, k = clamp(Math.min(MV.vw / (w + 80), MV.vh / (h + 80)), 0.2, 1);
  tweenTo(MV.vw / 2 - (b.x0 + w / 2) * k, MV.vh / 2 - (b.y0 + h / 2) * k, k, ms);
}
function curIndex(){ var m = MODEL; return m.cur >= 0 ? m.cur : (m.firstLocked >= 0 ? m.firstLocked : 0); }

/* скретч */
function scratchPoint(e){
  var r = SC.cv.getBoundingClientRect();
  return {x: (e.clientX - r.left) / r.width * MAPW, y: (e.clientY - r.top) / r.height * MAPH};
}
function scratchStroke(a, b){
  var ctx = SC.cv.getContext('2d'), d = SC.cv.width / MAPW, mc = SC.mctx;
  ctx.globalCompositeOperation = 'destination-out'; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 72 * d;
  ctx.beginPath(); ctx.moveTo(a.x * d, a.y * d); ctx.lineTo(b.x * d, b.y * d); ctx.stroke();
  mc.lineCap = 'round'; mc.lineWidth = 72 * 0.1; mc.strokeStyle = '#000';
  mc.beginPath(); mc.moveTo(a.x * 0.1, a.y * 0.1); mc.lineTo(b.x * 0.1, b.y * 0.1); mc.stroke();
}
function scratchFrac(){
  var d = SC.mctx.getImageData(0, 0, SC.mask.width, SC.mask.height).data, n = 0, i;
  for (i = 3; i < d.length; i += 4) if (d[i] > 100) n++;
  return n / (d.length / 4);
}
var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', scrTimer = 0, scrDirty = false;
function packMask(mk){
  var d = mk.mctx.getImageData(0, 0, mk.mask.width, mk.mask.height).data, n = d.length / 4, s = '', i, j, v;
  for (i = 0; i < n; i += 6){ v = 0; for (j = 0; j < 6; j++) v = v * 2 + ((i + j < n && d[(i + j) * 4 + 3] > 100) ? 1 : 0); s += B64.charAt(v); }
  return s;
}
function persistScratch(id){
  var mk = MASKS[id]; if (!mk || S().opened[id]) return;
  S().scr[id] = {p: Math.round(mk.frac * 1000) / 10, m: packMask(mk)};
  scrDirty = true; clearTimeout(scrTimer);
  scrTimer = setTimeout(flushScratch, 500);
}
function flushScratch(){ clearTimeout(scrTimer); if (scrDirty){ scrDirty = false; if (H) H.save(); } }
function restoreScratch(cv){                           // белый слой + ранее стёртые клетки маски (10×10 единиц карты)
  var id = cv.dataset.loc, sv = S().scr[id]; if (!sv || !sv.m) return;
  var mask = document.createElement('canvas'); mask.width = Math.round(MAPW * 0.1); mask.height = Math.round(MAPH * 0.1);
  var mc = mask.getContext('2d'), ctx = cv.getContext('2d'), d = cv.width / MAPW, w = mask.width, n = w * mask.height, i, j, v, c;
  mc.fillStyle = '#000'; ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#000';
  for (i = 0; i < n; i += 6){
    v = B64.indexOf(sv.m.charAt(i / 6)); if (v < 0) v = 0;
    for (j = 0; j < 6; j++) if (((v >> (5 - j)) & 1) && i + j < n){
      c = i + j; mc.fillRect(c % w, Math.floor(c / w), 1, 1);
      ctx.beginPath(); ctx.arc(((c % w) + 0.5) * 10 * d, (Math.floor(c / w) + 0.5) * 10 * d, 8 * d, 0, 6.3); ctx.fill();
    }
  }
  MASKS[id] = {mask: mask, mctx: mc, frac: (sv.p || 0) / 100};
  var pc = cv.parentNode.querySelector('.kjm-pc'); if (pc) pc.textContent = 'Стёрто ' + Math.min(100, Math.round((sv.p || 0) / 70 * 100)) + '%';
}
function scratchBegin(cv, e){
  var id = cv.dataset.loc, mk = MASKS[id];
  if (!mk){                                        // маска стёртого (мелкий холст) живёт, пока жива карта, и копит все мазки
    var mask = document.createElement('canvas'); mask.width = Math.round(MAPW * 0.1); mask.height = Math.round(MAPH * 0.1);
    mk = MASKS[id] = {mask: mask, mctx: mask.getContext('2d'), frac: 0};
  }
  SC = {cv: cv, id: id, mask: mk.mask, mctx: mk.mctx, last: null, t: 0, frac: mk.frac, rec: mk};
  SC.last = scratchPoint(e); scratchStroke(SC.last, {x: SC.last.x + 0.1, y: SC.last.y});
}
function scratchMove(e){
  var p = scratchPoint(e); scratchStroke(SC.last, p); SC.last = p;
  var now = performance.now();
  if (now - SC.t > 90){
    SC.t = now; SC.frac = SC.rec.frac = scratchFrac();
    var el = SC.cv.parentNode.querySelector('.kjm-pc'); if (el) el.textContent = 'Стёрто ' + Math.min(100, Math.round(SC.frac / 0.7 * 100)) + '%';
    if (SC.frac >= 0.7) { var id = SC.id; SC = null; finishScratch(id); }
  }
}
function finishScratch(id){
  var o = S().opened; if (o[id]) return;
  o[id] = Date.now(); delete S().scr[id]; delete MASKS[id]; scrDirty = false; H.save();
  var el = document.getElementById('kjl-' + id), l = build().locs.filter(function(x){ return x.id === id; })[0];
  if (el){ var cv = el.querySelector('canvas.kjm-scr'), sh = el.querySelector('.kjm-sh'); if (cv) cv.classList.add('gone'); if (sh) sh.classList.add('gone'); el.classList.remove('st-ready'); el.classList.add('st-open'); }
  try { if (H.sfx) H.sfx('ok'); if (H.confetti) H.confetti(36); } catch (e) {}
  if (H.toast && l) H.toast('Открыто: ' + l.name);
  setTimeout(function(){ if (MV && document.body.contains(MV.vp)){ SNAP = H.snapshot(); buildWorld(); applyCam(); } }, 800);
}

/* жесты: один палец/мышь — перемещение, два пальца — масштаб; на белом слое один палец стирает */
function bindMap(){
  var vp = MV.vp, P = {}, g = null;
  function cnt(){ return Object.keys(P).length; }
  function startGesture(){
    var ids = Object.keys(P);
    if (ids.length >= 2){
      var a = P[ids[0]], b = P[ids[1]];
      g = {mode: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, k0: CAM.k, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, x0: CAM.x, y0: CAM.y, moved: true};
      g.wx = (g.mx - MV.left - CAM.x) / CAM.k; g.wy = (g.my - MV.top - CAM.y) / CAM.k;
    } else if (ids.length === 1){
      var p = P[ids[0]]; g = {mode: 'pan', sx: p.x, sy: p.y, x0: CAM.x, y0: CAM.y, moved: g ? g.moved : false};
    }
  }
  function onMove(e){
    if (!P[e.pointerId]) return;
    P[e.pointerId] = {x: e.clientX, y: e.clientY};
    if (SC && g && g.mode === 'scratch'){ scratchMove(e); g.moved = true; return; }
    if (!g) return;
    if (g.mode === 'pinch' && cnt() >= 2){
      var ids = Object.keys(P), a = P[ids[0]], b = P[ids[1]], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      CAM.k = clamp(g.k0 * (Math.hypot(a.x - b.x, a.y - b.y) / g.d0), kRange()[0], KMAX);
      CAM.x = mx - MV.left - g.wx * CAM.k; CAM.y = my - MV.top - g.wy * CAM.k; applyCam(); return;
    }
    if (g.mode === 'pan'){
      var dx = e.clientX - g.sx, dy = e.clientY - g.sy;
      if (!g.moved && Math.abs(dx) + Math.abs(dy) > 6) g.moved = true;
      if (g.moved){ CAM.x = g.x0 + dx; CAM.y = g.y0 + dy; applyCam(); }
    }
  }
  function onUp(e){
    if (!P[e.pointerId]) return;
    var wasTap = g && !g.moved && g.mode !== 'pinch' && (performance.now() - g.t0 < 600), tgt = g && g.target;
    delete P[e.pointerId];
    if (g && g.mode === 'scratch'){ if (SC){ SC.frac = SC.rec.frac = scratchFrac(); var pc = SC.cv.parentNode.querySelector('.kjm-pc'); if (pc) pc.textContent = 'Стёрто ' + Math.min(100, Math.round(SC.frac / 0.7 * 100)) + '%'; if (SC.frac >= 0.7){ var id = SC.id; SC = null; finishScratch(id); } else { persistScratch(SC.id); SC = null; } } }
    if (cnt() === 0){
      window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp);
      vp.classList.remove('drag');
      if (wasTap && tgt) tapAction(tgt);
      g = null;
    } else startGesture();
  }
  vp.addEventListener('pointerdown', function(e){
    if (e.target.closest('.kjm-ctl,.kjm-hud')) return;
    if (e.pointerType === 'mouse' && e.button > 2) return;
    cancelAnimationFrame(camRaf);
    var first = cnt() === 0;
    P[e.pointerId] = {x: e.clientX, y: e.clientY};
    if (first){
      window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', onUp);
      var cv = e.target.closest ? e.target.closest('canvas.kjm-scr') : null;
      if (cv && (e.shiftKey || e.button !== 0)) cv = null;        // Shift / правая / средняя кнопка мыши: тянуть карту, а не стирать
      if (cv){ scratchBegin(cv, e); g = {mode: 'scratch', moved: false, t0: performance.now(), target: null}; }
      else { startGesture(); g.t0 = performance.now(); g.target = e.target; vp.classList.add('drag'); }
    } else {                                    // второй палец: отменяем стирание/перемещение, переходим к масштабу
      if (SC) SC = null;
      startGesture(); vp.classList.add('drag');
    }
  });
  vp.addEventListener('contextmenu', function(e){ e.preventDefault(); });
  vp.addEventListener('wheel', function(e){
    e.preventDefault(); measure();
    zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), e.clientX - MV.left, e.clientY - MV.top);
  }, {passive: false});
  vp.addEventListener('dblclick', function(e){ if (e.target.closest('.kjm-ctl,.kjm-r')) return; measure(); zoomAt(1.5, e.clientX - MV.left, e.clientY - MV.top); });
}
function tapAction(t){
  var el = t.closest ? t.closest('[data-kj]') : null; if (!el) return;
  var a = el.dataset.kj;
  if (a === 'lvl'){
    if (el.getAttribute('aria-disabled') === 'true'){ H.toast && H.toast('Сначала пройдите предыдущий уровень'); return; }
    openSheet(el.dataset.k);
  } else if (a === 'go') H.go(el.dataset.v);
  else if (a === 'all') finishScratch(el.dataset.loc);
}
function paintMap(){
  MASKS = {};
  document.body.classList.add('kj-map');
  R.innerHTML = '<div class="kjm" id="kjmap" tabindex="-1"><div class="kjm-world" id="kjworld"></div>' +
    '<div class="kjm-hud" id="kjhud"></div>' +
    '<div class="kjm-ctl"><button data-kj="zin" aria-label="Приблизить">＋</button><button data-kj="zout" aria-label="Отдалить">－</button>' +
    '<button data-kj="center" aria-label="К текущей локации" title="К текущей локации">◎</button><button data-kj="fit" aria-label="Вся карта" title="Вся карта">⤢</button>' +
    '<button data-kj="how" aria-label="Как это работает" title="Как это работает">?</button><button data-kj="mode" data-v="list" aria-label="Список" title="Список">☰</button></div></div>';
  MV = {vp: document.getElementById('kjmap'), world: document.getElementById('kjworld')};
  measure(); buildWorld(); bindMap();
  if (!CAM.init){ CAM.init = true; centerOn(curIndex(), 0); } else applyCam();
}
function paint(){
  if (!R) return;
  if (mode() === 'map'){ if (window.KanjiWorld){ MV = null; KanjiWorld.paint(worldCtx()); } else paintMap(); }
  else { MV = null; if (window.KanjiWorld) KanjiWorld.stop(); paintList(); }
}

/* ---------- карточка уровня ---------- */
function wordState(w){
  var c = SNAP && SNAP.card ? SNAP.card(w.jp, w.rd) : null;
  if (!c) return ['none', 'нет карточки'];
  if (!c.last) return ['new', 'новое'];
  return c.reps >= 2 && c.interval >= 6 ? ['known', 'знаю'] : ['seen', 'видел'];
}
function wordRow(w){
  var s = wordState(w);
  return '<li class="kj-w"><span class="kj-wj">' + esc(w.jp) + '</span><span class="kj-wr">' + esc(w.rd) + ' <button class="kj-say" data-say="' + esc(w.rd) + '" aria-label="Послушать" title="Послушать">🔊</button></span><span class="kj-wm">' + esc(w.ru) + '</span><em class="ws-' + s[0] + '">' + s[1] + '</em></li>';
}
function sheetHTML(v){
  var b = build(), l = b.locs[v.loc], done = S().done[v.key], body = '';
  if (v.type === 'k'){
    body += '<div class="kj-kg">' + v.chars.map(function(ch){
      var k = b.kmap[ch];
      return '<div class="kj-k"><b data-kj="write" data-ch="' + ch + '" data-chars="' + v.chars.join('') + '" role="button" tabindex="0" title="Как пишется">' + ch + '<i class="kj-pen">✍</i></b><div><span class="kj-km">' + esc(k.mean || '—') + '</span>' +
        (k.on || k.kun ? '<small>' + (k.on ? 'オン: ' + esc(k.on) : '') + (k.on && k.kun ? '<br>' : '') + (k.kun ? 'くん: ' + esc(k.kun) : '') + '</small>' : '') +
        (k.ex.length ? '<small class="kj-ex">' + k.ex.map(function(w){ return esc(w.jp) + ' (' + esc(w.rd) + ') — ' + esc(w.ru); }).join('<br>') + '</small>' : '<small class="muted">слова с ним появятся в следующих локациях</small>') +
        '</div></div>';
    }).join('') + '</div>';
  } else {
    if (v.type === 'f'){
      body += '<div class="kj-prev">' + v.chars.map(function(c){ return '<span>' + c + '</span>'; }).join('') + '</div>' +
        (wordsOpen(l) ? '<p class="kj-note">Локация завершена: <button class="btn sm" data-kj="summary" data-loc="' + l.id + '">📖 Слова и итог локации</button></p>'
                      : '<p class="kj-note">🔒 Общий список слов и итог локации откроются после этого уровня.</p>');
    } else {
      var ws = v.words.map(function(id){ return b.wmap[id]; });
      body += '<ul class="kj-wl">' + ws.map(wordRow).join('') + '</ul>';
    }
    if (v.type === 'f' && v.review.length) body += '<p class="kj-rv"><b>Повторение из прошлых локаций:</b> ' + v.review.join(' ') + '</p>';
    if (v.type === 'w') body += '<p class="muted small">Здесь только слова, которые уже были в лексике Genki и целиком состоят из кандзи, открытых к этой локации.</p>';
  }
  var tasks = (v.type === 'k' ? '<li>Знакомство: чтения и слова</li><li>Порядок черт</li><li>Пишем сами на холсте (обводка, затем по памяти)</li>' : '') + v.tasks.map(function(t){ return '<li>' + esc(TASKS[t.t] || t.t) + ' — ' + t.n + '</li>'; }).join('');
  var st = S(), lvr = st.lv[v.key], run = st.run && st.run.key === v.key && st.run.i > 0 ? st.run : null;
  var foot = done ? '<div class="kj-ok">Пройден ✓ · лучший результат ' + (done.best || 100) + '% · ' + '★'.repeat(done.stars || 1) + '</div>' : '';
  if (lvr){
    var ms = Object.keys(lvr.miss || {}).sort(function(a, b){ return lvr.miss[b] - lvr.miss[a]; }).slice(0, 6);
    foot += '<p class="muted small">Попыток: ' + lvr.n + ' · последний результат: ' + lvr.last + '%' + (ms.length ? ' · чаще всего ошибки: <span class="kj-ms">' + ms.join(' ') + '</span>' : '') + '</p>';
  }
  var go = '<button class="btn" data-kj="start" data-k="' + v.key + '">' + (run ? 'Продолжить (' + run.i + ' из ' + run.total + ')' : (done ? 'Пройти ещё раз' : 'Начать')) + '</button>' +
    (run ? '<button class="btn sec" data-kj="start" data-k="' + v.key + '" data-fresh="1">Заново</button>' : '');
  return '<div class="kj-sheet" role="dialog" aria-modal="true"><div class="kj-sh"><div><b>' + esc(l.name) + ' · ' + esc(v.name) + '</b><small>Урок ' + l.lesson + '</small></div>' +
    '<button class="kj-x" data-kj="close" aria-label="Закрыть">✕</button></div>' + body +
    '<div class="kj-tk"><b>Задания в уровне</b><ul>' + tasks + '</ul><small class="muted">Проходной результат — ' + Math.round(b.cfg.pass * 100) + '%.</small></div>' + foot +
    '<div class="row-f">' + go + '<button class="btn sec" data-kj="close">Закрыть</button></div></div>';
}
function ovEl(){
  if (OV && document.body.contains(OV)) return OV;
  OV = document.createElement('div'); OV.id = 'kjov'; OV.className = 'kj-ov';
  OV.addEventListener('click', function(e){
    if (e.target === OV){ closeSheet(); return; }
    var el = e.target.closest ? e.target.closest('[data-kj]') : null;
    if (!el) return;
    if (el.dataset.kj === 'close') closeSheet();
    else if (el.dataset.kj === 'write'){ if (window.KanjiWrite){ var cs = Array.from(el.dataset.chars || el.dataset.ch); KanjiWrite.open(cs, {start: Math.max(0, cs.indexOf(el.dataset.ch)), info: true, title: 'Как пишется'}); } }
    else if (el.dataset.kj === 'go'){ closeSheet(); H.go(el.dataset.v); }
    else if (el.dataset.kj === 'summary') openSummary(el.dataset.loc);
    else if (el.dataset.kj === 'start'){
      closeSheet();
      if (window.KanjiQuiz) KanjiQuiz.start(el.dataset.k, {fresh: !!el.dataset.fresh}); else if (H.toast) H.toast('Модуль заданий не загрузился (kanji-quiz.js)');
    }
  });
  document.body.appendChild(OV);
  return OV;
}
function openSheet(key){
  var v = findLevel(key); if (!v) return;
  var o = ovEl(); o.innerHTML = sheetHTML(v); o.classList.add('open');
  if (window.KanjiWrite) KanjiWrite.prefetch(v.type === 'k' ? v.chars : (v.type === 'f' ? v.chars.slice(0, 16) : []));
  var bx = o.querySelector('.kj-sheet'); if (bx) bx.scrollTop = 0;
}
function closeSheet(){ if (OV) OV.classList.remove('open'); }
function openHow(){
  var o = ovEl();
  o.innerHTML = '<div class="kj-sheet kj-howsheet" role="dialog" aria-modal="true"><div class="kj-sh"><b>Как открываются локации</b><button class="kj-x" data-kj="close" aria-label="Закрыть">✕</button></div><div class="kj-how">' + howBody() + '</div></div>';
  o.classList.add('open');
}

/* ---------- события ---------- */
function onClick(e){
  var el = e.target.closest ? e.target.closest('[data-kj]') : null; if (!el) return;
  if (el.closest('.kjm-world') && !el.closest('.kw-rdy') && e.detail !== 0) return;          // касания по карте разбирает bindMap (отличает тап от перетаскивания)
  var a = el.dataset.kj;
  if (window.KanjiWorld && KanjiWorld.active() && KanjiWorld.click(a, el)) return;
  if (a === 'words' || a === 'summary'){ openSummary(el.dataset.loc); return; }
  if (a === 'mode'){ S().mode = el.dataset.v; if (window.KanjiWorld) KanjiWorld.stop(); H.save(); firstPaint = true; paint(); return; }
  if (a === 'how'){ openHow(); return; }
  if (MV && ['zin', 'zout', 'center', 'fit'].indexOf(a) >= 0){
    measure();
    if (a === 'zin') zoomAt(1.3, MV.vw / 2, MV.vh / 2); else if (a === 'zout') zoomAt(1 / 1.3, MV.vw / 2, MV.vh / 2);
    else if (a === 'center') centerOn(curIndex(), 450); else fitAll(450);
    return;
  }
  if (a === 'all'){ finishScratch(el.dataset.loc); return; }
  if (a === 'lvl'){
    if (el.getAttribute('aria-disabled') === 'true'){ H.toast && H.toast('Сначала пройдите предыдущий уровень'); return; }
    openSheet(el.dataset.k);
  } else if (a === 'go') H.go(el.dataset.v);
}
document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && OV && OV.classList.contains('open')) closeSheet(); });
window.addEventListener('resize', function(){ if (MV && document.body.contains(MV.vp)){ measure(); applyCam(); } });

/* ---------- публичное API ---------- */
function render(root, hooks){
  H = hooks; R = root; D = window.KJ_DATA || D;
  if (!D){ R.innerHTML = '<div class="panel"><h2>Кандзи</h2><p class="muted">Модуль не загрузился: проверьте, что рядом с index.html лежат data-kanji.js и kanji.js.</p></div>'; return; }
  SNAP = H.snapshot();
  R.onclick = onClick;
  try { paint(); } catch (err){ R.innerHTML = '<div class="panel"><h2>Кандзи</h2><p class="muted">Не удалось построить карту: ' + esc(err && err.message) + '</p></div>'; if (window.console) console.error(err); }
}
function stop(){ if (window.KanjiWorld) KanjiWorld.stop(); flushScratch(); closeSheet(); firstPaint = true; SC = null; MV = null; document.body.classList.remove('kj-map'); }
// Для этапа 2: тренировка вызывает complete(ключ, доля верных ответов 0…1). Возвращает true, если уровень засчитан.
function complete(key, acc){
  var v = findLevel(key); if (!v) return false;
  var a = Math.round(clamp(acc == null ? 1 : acc, 0, 1) * 100);
  if (a < build().cfg.pass * 100) return false;
  var s = S(), rec = s.done[key] || {}, stars = a >= 100 ? 3 : (a >= 90 ? 2 : 1);
  s.done[key] = {ts: Date.now(), best: Math.max(rec.best || 0, a), stars: Math.max(rec.stars || 0, stars), n: (rec.n || 0) + 1};
  H.save();
  if (R && H.snapshot){ SNAP = H.snapshot(); paint(); }
  return true;
}
// Результат попытки: acc 0…1, miss = {chars: [...], words: [id...]}. Попытка и ошибки сохраняются всегда, уровень засчитывается при acc ≥ pass.
function record(key, acc, miss){
  var v = findLevel(key); if (!v) return null;
  var s = S(), C = build().cfg, a = Math.round(clamp(acc, 0, 1) * 100), r = s.lv[key] || {n: 0, best: 0, last: 0, miss: {}}, wasDone = !!s.done[key];
  r.n = (r.n || 0) + 1; r.last = a; r.best = Math.max(r.best || 0, a); r.ts = Date.now(); r.miss = r.miss || {};
  ((miss && miss.chars) || []).forEach(function(ch){ r.miss[ch] = (r.miss[ch] || 0) + 1; });
  s.lv[key] = r;
  var passed = a >= C.pass * 100, stars = a >= 100 ? 3 : (a >= 90 ? 2 : 1);
  if (passed){
    var d = s.done[key] || {};
    s.done[key] = {ts: Date.now(), best: Math.max(d.best || 0, a), stars: Math.max(d.stars || 0, stars), n: (d.n || 0) + 1, sig: v.chars.join('')};
  }
  if (s.run && s.run.key === key) delete s.run;
  H.save();
  var l = build().locs[v.loc], locDone = l.levels.every(function(x){ return !!s.done[x.key]; });
  if (R && H.snapshot){ SNAP = H.snapshot(); paint(); }
  return {passed: passed, a: a, stars: stars, firstTime: passed && !wasDone, locDone: locDone && passed && !wasDone, loc: l};
}
function audit(){
  var b = build(), a = b.audit;
  var r = {kanji: b.total, locations: b.locs.length, words: b.words.length, draftLessons: a.draft, duplicates: a.dups,
           withoutInfo: a.noInfo, withoutExamplesInOwnLocation: a.noExamples,
           perLocation: b.locs.map(function(l){ return {id: l.id, lesson: l.lesson, name: l.name, auto: l.auto, kanji: l.kanji.length, newWords: l.wordsTotal, levels: l.levels.length}; })};
  if (window.console && console.table) console.table(r.perLocation);
  return r;
}
window.Kanji = {
  fx: function(kind, conf){ if (!H) return; try { if (H.sfx) H.sfx(kind); if (conf && H.confetti) H.confetti(conf); } catch (e) {} },
  toast: function(t){ if (H && H.toast) H.toast(t); },
  record: record, noteWrite: noteWrite, openSummary: openSummary, wordsOpen: wordsOpen, state: function(){ return S(); }, save: function(){ if (H) H.save(); }, wordState: function(w){ return wordState(w); },
  render: render, stop: stop, complete: complete, audit: audit, build: build, levelByKey: findLevel,
  gate: function(idx, snap){ return gateOf(build().locs[idx], snap || SNAP); },
  TASKS: TASKS,
  centerOn: function(i){ if (window.KanjiWorld && KanjiWorld.active()) KanjiWorld.centerOn(i); else if (MV){ measure(); centerOn(i, 400); } }, fitAll: function(){ if (window.KanjiWorld && KanjiWorld.active()) KanjiWorld.fitAll(); else if (MV){ measure(); fitAll(400); } },
  debug: {open: function(id){ finishScratch(id); }, pass: function(key){ return complete(key, 1); }, reset: function(){ if (H){ S().done = {}; H.save(); SNAP = H.snapshot(); paint(); } }}
};
})();
