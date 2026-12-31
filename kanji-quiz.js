/* kanji-quiz.js — прохождение кружочков-уровней на вкладке «Кандзи».

   Вопросы строятся из тех же данных, что и карта (Kanji.build()): кандзи, слова из лексики Genki и примеры предложений
   из грамматики Genki (GR). Всё доступное в уровне ограничено уже открытыми кандзи, уроком локации и пройденными ранее локациями.
   Набор заданий уровня берётся из level.tasks (рецепт из kanji.js), поэтому описание в карточке уровня и сами задания совпадают.

   Типы вопросов:
     k2m    кандзи → значение                  m2k   значение → кандзи (среди похожих «ловушек»)
     k2r    кандзи → чтение                    read  чтение кандзи в составе слова (а если слов нет — k2r)
     w2r    чтение слова                       w2m   слово → перевод
     wtrap  правильное написание среди похожих gap   пропущенное кандзи в слове
     sr     чтение слова в предложении из грамматики Genki
     match  соотнесение слов и значений (пары)

   Ход прохождения хранится в state.kj.run ({key, seed, i, total, res[]}): вопросы строятся детерминированно по seed,
   поэтому после перезагрузки страницы уровень можно продолжить с того же вопроса.
   Итог попытки пишет Kanji.record(): статистику (lv), ошибки по кандзи и, при результате ≥ порога, прохождение уровня (done). */
(function(){
'use strict';

var B = null, SEN = null, SIM = null, KNOWN = null, CUR = null, EL = null, bound = false;
var KRE = /[\u4E00-\u9FFF]/g, ISKANJI = /[\u4E00-\u9FFF]/;

/* ---------- утилиты ---------- */
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); }
function rng(seed){
  var a = seed >>> 0;
  return function(){ a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shuffle(a, rnd){ var r = a.slice(), i, j, t; for (i = r.length - 1; i > 0; i--){ j = Math.floor(rnd() * (i + 1)); t = r[i]; r[i] = r[j]; r[j] = t; } return r; }
function uniq(a){ var m = {}, o = []; a.forEach(function(x){ if (!m[x]){ m[x] = 1; o.push(x); } }); return o; }
function kanjiOf(s){ return uniq(String(s || '').match(KRE) || []); }
function toks(s){ return String(s || '').split('・').map(function(x){ return x.replace(/[()]/g, '').trim(); }).filter(Boolean); }
function kata(s){ return /^[\u30A0-\u30FF]+$/.test(s); }

/* ---------- данные ---------- */
function similar(){
  if (SIM) return SIM;
  SIM = {};
  ((window.KJ_DATA && KJ_DATA.similar) || []).forEach(function(g){
    var cs = Array.from(g);
    cs.forEach(function(c){ SIM[c] = uniq((SIM[c] || []).concat(cs.filter(function(x){ return x !== c; }))); });
  });
  return SIM;
}
function knownJp(){ if (!KNOWN){ KNOWN = {}; B.words.forEach(function(w){ KNOWN[w.jp] = 1; }); } return KNOWN; }
function okWord(w){ return w && w.rd && w.ru && !/[～〜\/\s]/.test(w.jp + w.rd); }
function sentences(){
  if (SEN) return SEN;
  SEN = [];
  (window.GR || []).forEach(function(rs, c){
    rs.forEach(function(r){
      (r[6] || []).forEach(function(e){
        if (!e || !e[0]) return;
        var ts = [];
        String(e[0]).split(/\s+/).forEach(function(t){ if (!t) return; var m = t.split(':'); ts.push({jp: m[0], rd: m[1] || ''}); });
        var jp = ts.map(function(t){ return t.jp; }).join(''), cs = kanjiOf(jp);
        if (cs.length) SEN.push({lesson: c + 1, rule: r[0], jp: jp, ru: e[1] || '', toks: ts, chars: cs});
      });
    });
  });
  return SEN;
}
function ctxFor(lv, seed){
  B = Kanji.build();
  var idx = lv.loc, ak = [], i;
  for (i = 0; i <= idx; i++) B.locs[i].chars.forEach(function(c){ ak.push(c); });
  var lesson = B.locs[idx].lesson;
  var wp = B.words.filter(function(w){ return w.loc <= idx && okWord(w); });
  var sent = sentences().filter(function(s){ return s.lesson <= lesson && s.chars.every(function(c){ return B.kanjiLoc[c] != null && B.kanjiLoc[c] <= idx; }); });
  return {lv: lv, idx: idx, rnd: rng(seed), ak: ak, wp: wp, sent: sent, used: {}};
}
function kinfo(ch){
  var k = B.kmap[ch]; if (!k) return esc(ch);
  return '<b>' + esc(ch) + '</b> — ' + esc(k.mean || '') + (k.on ? ' · オン: ' + esc(k.on) : '') + (k.kun ? ' · くん: ' + esc(k.kun) : '');
}
function winfo(w){
  return '<b>' + esc(w.jp) + '</b> (' + esc(w.rd) + ') — ' + esc(w.ru) + ' <span class="kjq-ls">лексика: урок ' + (w.lesson || '—') + '</span>' +
    '<br>' + w.chars.map(function(c){ var k = B.kmap[c]; return esc(c) + (k && k.mean ? ' ' + esc(k.mean.split(';')[0]) : ''); }).join(' · ');
}
function markJP(jp, ch){ return Array.from(jp).map(function(c){ return c === ch ? '<mark>' + esc(c) + '</mark>' : esc(c); }).join(''); }

/* ---------- ловушки и дистракторы ---------- */
function trapsFor(ch, n, X){
  var out = [], sim = similar()[ch] || [];
  function allowed(c){ return c !== ch && out.indexOf(c) < 0 && (B.kanjiLoc[c] == null || B.kanjiLoc[c] <= X.idx); }
  shuffle(sim, X.rnd).forEach(function(c){ if (out.length < n && allowed(c)) out.push(c); });
  if (out.length < n){
    var near = X.ak.filter(function(c){ return B.kanjiLoc[c] === B.kanjiLoc[ch]; });
    shuffle(near, X.rnd).concat(shuffle(X.ak, X.rnd)).forEach(function(c){ if (out.length < n && allowed(c)) out.push(c); });
  }
  return out;
}
function readingDistractors(rd, chars, X, n, extra){
  var out = [], pool = X.wp.concat(extra || []);
  // чтение, вложенное в ответ или содержащее его («に» и «にまんえん»), и сильно другой длины выдают ответ — берём их в последнюю очередь
  function nest(w){ return w.rd.indexOf(rd) >= 0 || rd.indexOf(w.rd) >= 0; }
  function near(w){ return Math.abs(w.rd.length - rd.length) <= 1; }
  var ok = pool.filter(function(w){ return w.rd !== rd && !nest(w); });
  var share = function(w){ return w.chars.some(function(c){ return chars.indexOf(c) >= 0; }); };
  [shuffle(ok.filter(function(w){ return share(w) && near(w); }), X.rnd), shuffle(ok.filter(near), X.rnd), shuffle(ok.filter(share), X.rnd), shuffle(ok, X.rnd),
   shuffle(pool.filter(function(w){ return w.rd !== rd; }), X.rnd)].forEach(function(list){
    list.forEach(function(w){ if (out.length < n && w.rd !== rd && out.indexOf(w.rd) < 0) out.push(w.rd); });
  });
  return out;
}
function choiceQ(base, correct, wrong, glyph, X){
  var opts = [{h: correct, g: glyph, ok: true}].concat(wrong.map(function(w){ return {h: w, g: glyph, ok: false}; }));
  opts = shuffle(opts, X.rnd);
  base.ty = 'choice'; base.opts = opts; base.ans = opts.findIndex(function(o){ return o.ok; });
  return base.opts.length >= 2 ? base : null;
}

/* ---------- построители вопросов ---------- */
function qK2M(ch, X){
  var k = B.kmap[ch]; if (!k || !k.mean) return null;
  var first = k.mean.split(';')[0].trim();
  var wrong = shuffle(X.ak.filter(function(c){ var m = B.kmap[c]; return c !== ch && m && m.mean && m.mean.split(';')[0].trim() !== first; }), X.rnd)
    .filter(function(c, i, a){ return a.map(function(x){ return B.kmap[x].mean; }).indexOf(B.kmap[c].mean) === i; }).slice(0, 3).map(function(c){ return esc(B.kmap[c].mean); });
  return choiceQ({t: 'k2m', title: 'Что значит это кандзи?', big: esc(ch), k: [ch], w: [], expl: kinfo(ch)}, esc(k.mean), wrong, false, X);
}
function qM2K(ch, X){
  var k = B.kmap[ch]; if (!k || !k.mean) return null;
  return choiceQ({t: 'm2k', title: 'Какое кандзи значит «' + esc(k.mean) + '»?', big: '', k: [ch], w: [], expl: kinfo(ch)}, esc(ch), trapsFor(ch, 3, X).map(esc), true, X);
}
function qK2R(ch, X){
  var k = B.kmap[ch]; if (!k) return null;
  var mine = toks(k.kun).concat(toks(k.on)), ans = toks(k.kun)[0] || toks(k.on)[0]; if (!ans) return null;
  var script = kata(ans), pool = [];
  X.ak.forEach(function(c){ if (c !== ch && B.kmap[c]) toks(B.kmap[c].kun).concat(toks(B.kmap[c].on)).forEach(function(t){ if (kata(t) === script && mine.indexOf(t) < 0 && pool.indexOf(t) < 0) pool.push(t); }); });
  var wrong = shuffle(pool, X.rnd).slice(0, 3).map(esc);
  return choiceQ({t: 'k2r', title: 'Как читается это кандзи?', big: esc(ch), sub: 'выберите одно из его чтений', k: [ch], w: [], expl: kinfo(ch)}, esc(ans), wrong, false, X);
}
function qW2R(w, hl, X){
  var wrong = readingDistractors(w.rd, w.chars, X, 3).map(esc);
  return choiceQ({t: 'w2r', title: 'Как читается слово?', big: hl ? markJP(w.jp, hl) : esc(w.jp), sub: esc(w.ru), k: hl ? [hl] : w.chars, w: [w.id], expl: winfo(w)}, esc(w.rd), wrong, false, X);
}
function qW2M(w, X){
  var wrong = shuffle(X.wp.filter(function(x){ return x.ru !== w.ru; }), X.rnd).filter(function(x, i, a){ return a.map(function(y){ return y.ru; }).indexOf(x.ru) === i; }).slice(0, 3).map(function(x){ return esc(x.ru); });
  return choiceQ({t: 'w2m', title: 'Что значит это слово?', big: esc(w.jp), sub: esc(w.rd), k: w.chars, w: [w.id], expl: winfo(w)}, esc(w.ru), wrong, false, X);
}
function variants(w, X, n){
  var out = [], chars = Array.from(w.jp), pos = [], i, tries = 0;
  chars.forEach(function(c, j){ if (ISKANJI.test(c)) pos.push(j); });
  while (out.length < n && tries++ < 40 && pos.length){
    var p = pos[Math.floor(X.rnd() * pos.length)], tr = trapsFor(chars[p], 3, X), rep = tr[Math.floor(X.rnd() * tr.length)];
    if (!rep) continue;
    var v = chars.slice(0, p).join('') + rep + chars.slice(p + 1).join('');
    if (v !== w.jp && out.indexOf(v) < 0 && !knownJp()[v]) out.push(v);
  }
  if (out.length < n) shuffle(X.wp, X.rnd).forEach(function(x){ if (out.length < n && x.jp !== w.jp && out.indexOf(x.jp) < 0 && x.jp.length === w.jp.length) out.push(x.jp); });
  return out;
}
function qWTrap(w, X){
  var vs = variants(w, X, 3); if (vs.length < 2) return null;
  return choiceQ({t: 'wtrap', title: 'Выберите правильное написание', big: esc(w.rd), sub: esc(w.ru), k: w.chars, w: [w.id], expl: winfo(w)}, esc(w.jp), vs.map(esc), true, X);
}
function qGap(w, ch, X){
  var arr = Array.from(w.jp), p = arr.indexOf(ch); if (p < 0) return null;
  arr[p] = '\u0000';
  var html = arr.map(function(c){ return c === '\u0000' ? '<span class="kjq-gap">＿</span>' : esc(c); }).join('');
  return choiceQ({t: 'gap', title: 'Какое кандзи пропущено?', big: html, sub: esc(w.rd) + ' — ' + esc(w.ru), k: [ch], w: [w.id], expl: winfo(w)}, esc(ch), trapsFor(ch, 3, X).map(esc), true, X);
}
function sentTargets(s, chars){
  return s.toks.filter(function(t){ return t.rd && ISKANJI.test(t.jp) && t.rd.length >= 2 && (!chars || chars.some(function(c){ return t.jp.indexOf(c) >= 0; })); });
}
function qSR(s, tok, X){
  var html = s.toks.map(function(t){ return t === tok ? '<mark>' + esc(t.jp) + '</mark>' : esc(t.jp); }).join('');
  var tw = B.words.filter(function(w){ return w.jp === tok.jp; })[0];
  var cs = kanjiOf(tok.jp);
  var wrong = readingDistractors(tok.rd, cs, X, 3, []).map(esc);
  return choiceQ({t: 'sr', title: 'Как читается выделенное слово?', big: html, sub: esc(s.ru), k: cs, w: tw ? [tw.id] : [],
    expl: '<b>' + esc(tok.jp) + '</b> (' + esc(tok.rd) + ') · грамматика: урок ' + s.lesson + ', «' + esc(s.rule) + '»<br>' +
          s.toks.map(function(t){ return esc(t.jp) + (t.rd ? '（' + esc(t.rd) + '）' : ''); }).join(' ') + '<br>' + esc(s.ru)}, esc(tok.rd), wrong, false, X);
}
function qMatch(ws, X){
  var seen = {}, ps = [];
  ws.forEach(function(w){ if (!seen[w.ru] && ps.length < 4){ seen[w.ru] = 1; ps.push(w); } });
  if (ps.length < 3) return null;
  return {t: 'match', ty: 'match', title: 'Соотнеси слова и значения', pairs: ps.map(function(w){ return {id: w.id, l: w.jp, rd: w.rd, r: w.ru}; }),
    order: shuffle(ps.map(function(w, i){ return i; }), X.rnd), k: uniq([].concat.apply([], ps.map(function(w){ return w.chars; }))), w: ps.map(function(w){ return w.id; }),
    expl: ps.map(winfo).join('<br>')};
}

/* ---------- сборка вопросов уровня по рецепту ---------- */
function buildLevel(lv, seed){
  var X = ctxFor(lv, seed), rnd = X.rnd, qs = [], planned = 0;
  var chars, words;
  if (lv.type === 'k'){ chars = lv.chars.slice(); words = []; }
  else {
    var base = lv.words.map(function(id){ return B.wmap[id]; }).filter(okWord);
    if (lv.type === 'f'){
      var miss = (Kanji.state().lv || {}), mm = {};
      Object.keys(miss).forEach(function(k){ var m = miss[k].miss || {}; Object.keys(m).forEach(function(c){ mm[c] = (mm[c] || 0) + m[c]; }); });
      var rv = lv.review.slice().sort(function(a, b){ return (mm[b] || 0) - (mm[a] || 0); });
      chars = uniq(rv.slice(0, 3).concat(shuffle(lv.chars, rnd)));
      var extra = X.wp.filter(function(w){ return w.chars.some(function(c){ return lv.review.indexOf(c) >= 0; }) && base.indexOf(w) < 0; });
      words = base.concat(shuffle(extra, rnd).slice(0, 4));
    } else { chars = lv.chars.length ? lv.chars.slice() : uniq([].concat.apply([], base.map(function(w){ return w.chars; }))); words = base; }
  }
  function add(q, key){
    if (!q || X.used[key]) return false;
    X.used[key] = 1;
    // vis — кандзи, видимые в вопросе (для подсказки «как пишется»); rev — подсказка выдала бы ответ (кандзи — это и есть ответ)
    q.rev = q.t === 'm2k' || q.t === 'gap' || q.t === 'wtrap';
    q.vis = (q.t === 'w2r' || q.t === 'w2m' || q.t === 'match') ? uniq([].concat.apply([], q.w.map(function(id){ return B.wmap[id] ? B.wmap[id].chars : []; }))) : q.k;
    qs.push(q); return true;
  }
  function exWords(ch){ var k = B.kmap[ch]; return k ? k.ex.filter(okWord) : []; }
  lv.tasks.forEach(function(task){
    var n = task.n, made = 0; planned += n;
    var cands, i, c, w, q;
    if (task.t === 'k2m' || task.t === 'm2k'){
      cands = shuffle(chars, rnd);
      for (i = 0; i < cands.length && made < n; i++) if (add(task.t === 'k2m' ? qK2M(cands[i], X) : qM2K(cands[i], X), task.t + cands[i])) made++;
    } else if (task.t === 'read'){
      cands = shuffle(chars, rnd);
      for (i = 0; i < cands.length && made < n; i++){
        c = cands[i]; var ex = exWords(c);
        q = ex.length ? qW2R(ex[Math.floor(rnd() * ex.length)], c, X) : qK2R(c, X);
        if (add(q, 'read' + c)) made++;
      }
    } else if (task.t === 'w2r' || task.t === 'w2m' || task.t === 'wtrap' || task.t === 'gap'){
      cands = shuffle(words.length ? words : [].concat.apply([], chars.map(exWords)), rnd);
      if (lv.type === 'k') cands = shuffle([].concat.apply([], chars.map(exWords)), rnd);
      for (i = 0; i < cands.length && made < n; i++){
        w = cands[i]; var pool = w.chars.filter(function(x){ return chars.indexOf(x) >= 0; }), tgt = (pool.length ? pool : w.chars)[Math.floor(rnd() * (pool.length || w.chars.length))];
        if (task.t === 'w2r') q = qW2R(w, tgt, X); else if (task.t === 'w2m') q = qW2M(w, X); else if (task.t === 'wtrap') q = qWTrap(w, X); else q = qGap(w, tgt, X);
        if (add(q, task.t + w.id)) made++;
      }
    } else if (task.t === 'sr'){
      cands = shuffle(X.sent, rnd);
      for (i = 0; i < cands.length && made < n; i++){
        var ts = sentTargets(cands[i], chars).filter(function(t){ return !X.used['srt' + t.jp]; }); if (!ts.length) continue;
        var tk = ts[Math.floor(rnd() * ts.length)];
        if (add(qSR(cands[i], tk, X), 'sr' + cands[i].jp)){ X.used['srt' + tk.jp] = 1; made++; }
      }
    } else if (task.t === 'match'){
      var wl = shuffle(words, rnd); q = wl.length >= 3 ? qMatch(wl.slice(0, 6), X) : null;
      if (add(q, 'match' + (q ? q.w.join() : ''))) made++;
    }
  });
  // если чего-то не хватило (мало слов/предложений) — добираем распознаванием кандзи
  var guard = 0, pool2 = shuffle(chars.concat(lv.chars), rnd);
  while (qs.length < (lv.type === 'k' ? 4 : Math.min(planned, 12)) && guard++ < 40 && pool2.length){
    var cc = pool2[guard % pool2.length];
    if (!add(guard % 2 ? qK2M(cc, X) : qM2K(cc, X), 'fill' + guard + cc)) continue;
  }
  return qs;
}

/* ---------- экран ---------- */
function el(){
  if (EL && document.body.contains(EL)) return EL;
  EL = document.createElement('div'); EL.id = 'kjq'; EL.className = 'kjq';
  EL.addEventListener('click', onClick);
  document.body.appendChild(EL);
  if (!bound){ bound = true; document.addEventListener('keydown', onKey); }
  return EL;
}
function isOpen(){ return !!(EL && EL.classList.contains('open')); }
function lvName(lv){ var l = B.locs[lv.loc]; return l.name + ' · ' + lv.name; }
function persistRun(){
  var st = Kanji.state();
  if (CUR.practice){ return; }
  st.run = {key: CUR.lv.key, seed: CUR.seed, i: CUR.i, total: CUR.qs.length, res: CUR.res.slice(), ts: Date.now()};
  Kanji.save();
}
function introChars(lv){
  var cs;
  if (lv.type === 'k') cs = lv.chars.slice();
  else if (lv.type === 'w') cs = uniq([].concat.apply([], lv.words.map(function(id){ return B.wmap[id] ? B.wmap[id].chars : []; }))).slice(0, 12);
  else cs = uniq(lv.review.concat(lv.chars)).slice(0, 16);
  return cs;
}
function intro(){
  var o = el(); o.classList.add('open'); CUR.stage = 'intro';
  if (CUR.lv.type === 'k' && window.KanjiLesson){      // уровень одного кандзи: знакомство → порядок черт → письмо на холсте → задания
    CUR.stage = 'lesson'; var lvKey = CUR.lv.key, me = CUR;
    KanjiLesson.mount(o, CUR.lv, {onWrite: function(r){ if (Kanji.noteWrite) Kanji.noteWrite(lvKey, r); }, onDone: function(){ if (CUR === me){ show(); } }, onExit: function(){ close(); }});
    return;
  }
  var chars = introChars(CUR.lv);
  o.innerHTML = '<div class="kjq-top"><button class="kj-x" data-q="exit" aria-label="Выйти">✕</button><div class="kjq-bar"><i style="width:0"></i></div><span class="kjq-n">письмо</span></div>' +
    '<div class="kjq-nm">' + esc(lvName(CUR.lv)) + '</div><div class="kjq-body"><div class="kjq-t">Как пишутся кандзи этого уровня</div>' +
    '<p class="muted small kjq-it">Посмотрите порядок черт — потом начнутся задания. Во время заданий подсказка всегда под рукой: кнопка ✍ в углу.</p>' +
    '<div id="kjqW"></div></div><div class="kjq-in"><button class="btn" data-q="wstart">К заданиям</button></div>';
  KanjiWrite.view(document.getElementById('kjqW'), chars, {info: true, autoplay: true});
}
function head(){
  var pct = Math.round(CUR.i / CUR.qs.length * 100);
  return '<div class="kjq-top"><button class="kj-x" data-q="exit" aria-label="Выйти">✕</button><div class="kjq-bar"><i style="width:' + pct + '%"></i></div>' +
    '<span class="kjq-n">' + Math.min(CUR.i + 1, CUR.qs.length) + '/' + CUR.qs.length + '</span>' +
    (window.KanjiWrite ? '<button class="kjq-hint" data-q="hint" aria-label="Как пишется (подсказка)" title="Как пишется">✍</button>' : '') + '</div><div class="kjq-nm">' + esc(lvName(CUR.lv)) + (CUR.practice ? ' · повторение ошибок' : '') + '</div>';
}
function show(){
  var o = el(); o.classList.add('open'); CUR.sel = null; CUR.done = false; CUR.m = null; CUR.stage = 'q'; CUR.hinted = CUR.hinted || {};
  if (CUR.i >= CUR.qs.length){ finish(); return; }
  var q = CUR.qs[CUR.i], h = head();
  h += '<div class="kjq-body"><div class="kjq-t">' + q.title + '</div>';
  if (q.ty === 'match'){
    h += '<div class="kjq-mt"><div class="kjq-mc" id="kjqL">' + q.pairs.map(function(p, i){ return '<button class="kjq-mi" data-q="ml" data-i="' + i + '"><b>' + esc(p.l) + '</b><small>' + esc(p.rd) + '</small></button>'; }).join('') + '</div>' +
      '<div class="kjq-mc" id="kjqR">' + q.order.map(function(i){ return '<button class="kjq-mi" data-q="mr" data-i="' + i + '">' + esc(q.pairs[i].r) + '</button>'; }).join('') + '</div></div>';
    CUR.m = {sel: null, ok: {}, errs: 0, left: q.pairs.length};
  } else {
    if (q.big) h += '<div class="kjq-big' + (q.t === 'k2m' || q.t === 'k2r' ? ' k' : '') + '">' + q.big + '</div>';
    if (q.sub) h += '<div class="kjq-sub">' + q.sub + '</div>';
    h += '<div class="kjq-opts' + (q.opts[0].g ? ' g' : '') + '">' + q.opts.map(function(o, i){ return '<button class="kjq-o" data-q="opt" data-i="' + i + '"><kbd>' + (i + 1) + '</kbd><span>' + o.h + '</span></button>'; }).join('') + '</div>';
  }
  h += '</div><div class="kjq-fb" id="kjqFb" hidden></div>';
  o.innerHTML = h;
}
function feedback(ok, q, hintedOk){
  var fb = document.getElementById('kjqFb'); if (!fb) return;
  var sayW = q.w && q.w.length ? B.words.filter(function(x){ return x.id === q.w[0]; })[0] : null;   // кнопка 🔊: чтение слова из вопроса (клип VOICEVOX или голос браузера)
  fb.hidden = false; fb.className = 'kjq-fb ' + (ok ? 'good' : 'bad');
  fb.innerHTML = '<div class="kjq-fh">' + (ok ? 'Верно ✓' : (hintedOk ? 'Верно, но с подсказкой — не засчитано' : 'Неверно')) + '</div><div class="kjq-fx">' + q.expl + '</div>' +
    (sayW ? '<button class="btn sm sec kjq-wb" data-say="' + esc(sayW.rd) + '">🔊 Послушать</button> ' : '') +
    (window.KanjiWrite && q.vis && q.vis.length ? '<button class="btn sm sec kjq-wb" data-q="hint">✍ Как пишется</button> ' : '') + '<button class="btn" data-q="next">' + (CUR.i + 1 >= CUR.qs.length ? 'Показать итог' : 'Дальше') + ' <kbd>Enter</kbd></button>';
  try { Kanji.fx(ok ? 'ok' : 'bad'); } catch (e) {}
}
function answer(i){
  if (CUR.done) return;
  var q = CUR.qs[CUR.i], ok = i === q.ans, hinted = !!CUR.hinted[CUR.i], good = ok && !hinted; CUR.done = true; CUR.res[CUR.i] = good ? 1 : 0;
  EL.querySelectorAll('.kjq-o').forEach(function(b, j){ b.disabled = true; if (j === q.ans) b.classList.add('right'); else if (j === i) b.classList.add('wrong'); });
  CUR.i++; persistRun(); CUR.i--; feedback(good, q, ok && hinted);
}
function matchL(i){
  if (CUR.done || !CUR.m) return;
  CUR.m.sel = i; EL.querySelectorAll('#kjqL .kjq-mi').forEach(function(b, j){ b.classList.toggle('sel', j === i && !b.classList.contains('ok')); });
}
function matchR(i){
  var m = CUR.m, q = CUR.qs[CUR.i]; if (CUR.done || !m || m.sel == null) return;
  var btn = EL.querySelector('#kjqR [data-i="' + i + '"]'), lb = EL.querySelector('#kjqL [data-i="' + m.sel + '"]');
  if (btn.classList.contains('ok')) return;
  if (i === m.sel){
    btn.classList.add('ok'); lb.classList.add('ok'); lb.classList.remove('sel'); m.ok[i] = 1; m.left--; m.sel = null;
    if (m.left === 0){ CUR.done = true; var okAll = m.errs === 0; CUR.res[CUR.i] = okAll ? 1 : 0; CUR.i++; persistRun(); CUR.i--; feedback(okAll, q); }
  } else { m.errs++; btn.classList.add('bad'); lb.classList.add('bad'); try { Kanji.fx('bad'); } catch (e) {} setTimeout(function(){ btn.classList.remove('bad'); lb.classList.remove('bad'); }, 450); }
}
function hint(ok){
  var q = CUR.qs[CUR.i]; if (!q || !window.KanjiWrite) return;
  var chars = (q.vis && q.vis.length ? q.vis : q.k) || [];
  if (!chars.length) return;
  if (q.rev && !CUR.done && !CUR.hinted[CUR.i] && !ok){                    // подсказка раскроет ответ — спрашиваем
    var fb = document.getElementById('kjqFb');
    if (fb){ fb.hidden = false; fb.className = 'kjq-fb warn';
      fb.innerHTML = '<div class="kjq-fh">Подсказка покажет ответ</div><div class="kjq-fx">Если посмотреть, как пишется нужное кандзи, этот вопрос будет засчитан как неверный.</div>' +
        '<button class="btn" data-q="hintok">Показать (не засчитывать)</button> <button class="btn sec" data-q="hintno">Отмена</button>'; }
    return;
  }
  if (ok){ CUR.hinted[CUR.i] = 1; var f2 = document.getElementById('kjqFb'); if (f2 && !CUR.done){ f2.hidden = true; f2.innerHTML = ''; } }
  KanjiWrite.open(chars, {title: 'Как пишется', info: !!CUR.done, autoplay: true});
}
function next(){ if (!CUR.done) return; CUR.i++; show(); }
function finish(){
  var qs = CUR.qs, total = qs.length, good = CUR.res.filter(function(x){ return x === 1; }).length, acc = total ? good / total : 0;
  var wrongQ = qs.filter(function(q, i){ return CUR.res[i] !== 1; });
  var chars = uniq([].concat.apply([], wrongQ.map(function(q){ return q.k; }))), wids = uniq([].concat.apply([], wrongQ.map(function(q){ return q.w; })));
  var r = null, C = Kanji.build().cfg;
  if (!CUR.practice) r = Kanji.record(CUR.lv.key, acc, {chars: chars, words: wids});
  CUR.wrongQ = wrongQ; CUR.result = r;
  var a = Math.round(acc * 100), h = '<div class="kjq-top"><button class="kj-x" data-q="exit" aria-label="Закрыть">✕</button><div class="kjq-bar"><i style="width:100%"></i></div><span class="kjq-n">итог</span></div>';
  h += '<div class="kjq-body kjq-sum"><div class="kjq-nm">' + esc(lvName(CUR.lv)) + '</div><div class="kjq-pct ' + (a >= C.pass * 100 ? 'ok' : 'bad') + '">' + a + '%</div>';
  if (CUR.practice) h += '<p class="kjq-v">Повторение завершено: верно ' + good + ' из ' + total + '. Эти ответы в зачёт уровня не идут.</p>';
  else {
    h += '<div class="kjq-st">' + (r && r.passed ? '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars) : '☆☆☆') + '</div>';
    h += r && r.passed ? '<p class="kjq-v ok">' + (r.firstTime ? 'Уровень пройден!' : 'Уровень уже был пройден — результат обновлён.') + '</p>'
                       : '<p class="kjq-v bad">Для прохождения нужно не меньше ' + Math.round(C.pass * 100) + '%. Попробуйте ещё раз — ошибки ниже.</p>';
    h += '<p class="muted small">Верно ' + good + ' из ' + total + '.</p>';
    if (r && r.locDone) h += '<p class="kjq-v ok">Локация «' + esc(r.loc.name) + '» пройдена! 🎉</p>';
  }
  if (chars.length || wids.length){
    h += '<h4>Над чем поработать</h4><div class="kjq-ml">' + chars.filter(function(c){ return B.kmap[c]; }).map(function(c){ return '<div class="kjq-mk">' + kinfo(c) + '</div>'; }).join('') +
      wids.map(function(id){ var w = B.wmap[id]; return w ? '<div class="kjq-mk">' + winfo(w) + '</div>' : ''; }).join('') + '</div>';
  } else h += '<p class="kjq-v ok">Без ошибок!</p>';
  h += '<div class="row-f">';
  if (wrongQ.length) h += '<button class="btn" data-q="retry">Повторить ошибки (' + wrongQ.length + ')</button>';
  if (!CUR.practice && r && r.passed && CUR.lv.type === 'f') h += '<button class="btn" data-q="summary">📖 Слова и итог локации</button>';
  h += '<button class="btn' + (wrongQ.length ? ' sec' : '') + '" data-q="again">Ещё раз</button><button class="btn sec" data-q="close">К карте</button></div></div>';
  EL.innerHTML = h;
  try {
    if (!CUR.practice && r && r.passed && r.firstTime) Kanji.fx(r.locDone ? 'goal' : 'level', 50);
  } catch (e) {}
}
function close(){
  if (window.KanjiLesson) KanjiLesson.unmount();
  if (window.KanjiWrite) KanjiWrite.close();
  if (EL) EL.classList.remove('open');
  CUR = null;
}
function onClick(e){
  var b = e.target.closest ? e.target.closest('[data-q]') : null; if (!b || !CUR) return;
  var a = b.dataset.q, i = parseInt(b.dataset.i, 10);
  if (a === 'opt') answer(i); else if (a === 'next') next();
  else if (a === 'hint') hint(false); else if (a === 'hintok') hint(true);
  else if (a === 'hintno'){ var fb = document.getElementById('kjqFb'); if (fb && !CUR.done){ fb.hidden = true; fb.innerHTML = ''; } }
  else if (a === 'wstart'){ if (window.KanjiWrite) KanjiWrite.close(); show(); } else if (a === 'ml') matchL(i); else if (a === 'mr') matchR(i);
  else if (a === 'exit' || a === 'close'){ var key = CUR.lv.key, fin = CUR.i >= CUR.qs.length; close(); if (!fin && Kanji.toast) Kanji.toast('Прогресс уровня сохранён — можно продолжить с карты'); }
  else if (a === 'summary'){ var lid = Kanji.build().locs[CUR.lv.loc].id; close(); if (Kanji.openSummary) Kanji.openSummary(lid); }
  else if (a === 'again'){ var k2 = CUR.lv.key; close(); start(k2, {fresh: true, skipIntro: true}); }
  else if (a === 'retry'){ CUR = {lv: CUR.lv, qs: CUR.wrongQ, i: 0, res: [], seed: CUR.seed, practice: true, hinted: {}}; show(); }
}
function onKey(e){
  if (!isOpen() || !CUR) return;
  if (window.KanjiWrite && KanjiWrite.isOpen()) return;
  if (CUR.stage === 'intro'){ if (e.key === 'Escape'){ e.preventDefault(); close(); } else if (e.key === 'Enter'){ e.preventDefault(); if (window.KanjiWrite) KanjiWrite.close(); show(); } return; }
  if (e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); close(); return; }
  if (e.key === 'Enter' || e.key === ' '){ if (CUR.done){ e.preventDefault(); next(); } return; }
  if (/^[1-9]$/.test(e.key) && !CUR.done && CUR.qs[CUR.i] && CUR.qs[CUR.i].ty === 'choice'){ var n = parseInt(e.key, 10) - 1; if (n < CUR.qs[CUR.i].opts.length) answer(n); }
}

/* ---------- запуск ---------- */
function start(key, opt){
  opt = opt || {};
  var lv = Kanji.levelByKey(key); if (!lv) return false;
  var st = Kanji.state(), run = !opt.fresh && st.run && st.run.key === key ? st.run : null;
  var seed = run ? run.seed : (Math.floor(Math.random() * 2147483646) + 1);
  var qs = buildLevel(lv, seed);
  if (qs.length < 4){ if (Kanji.toast) Kanji.toast('Для этого уровня пока мало данных для заданий'); return false; }
  var i = 0, res = [];
  if (run && run.total === qs.length){ i = Math.min(run.i || 0, qs.length); res = (run.res || []).slice(0, qs.length); }
  CUR = {lv: lv, qs: qs, i: i, res: res, seed: seed, practice: false, hinted: {}};
  if (!run || run.total !== qs.length){ if (st.run && st.run.key !== key) delete st.run; persistRun(); }
  if (window.KanjiWrite && i === 0 && !opt.skipIntro) intro(); else show();
  return true;
}
window.KanjiQuiz = {
  start: start, close: close, isOpen: isOpen, build: buildLevel,
  // для автотестов: правильный ответ текущего вопроса
  _peek: function(){ return CUR ? {q: CUR.qs[CUR.i], i: CUR.i, n: CUR.qs.length, done: CUR.done, stage: CUR.stage} : null; }
};
})();
