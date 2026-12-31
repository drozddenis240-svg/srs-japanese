/* kanji-write.js — правильное написание кандзи: анимация порядка черт.

   Данные: формат Hanzi Writer — для знака {strokes: [контуры черт (SVG path)], medians: [осевая линия каждой черты]},
   система координат 1024×1024 с осью Y вверх (отрисовка: translate(0,900) scale(1,-1)).
   Источники по порядку:
     1) window.KJ_STROKES[знак] — необязательный офлайн-пакет data-strokes.js (создаётся tools/make-strokes.js);
     2) CDN jsDelivr: hanzi-writer-data-jp (японская раскладка черт, данные animCJK / Make Me a Hanzi).
        Service Worker кэширует ответы CDN «кэш сначала», поэтому увиденные знаки потом работают без интернета.
   Если данных нет (нет сети и нет пакета) — показывается крупный знак шрифтом и пояснение; всё остальное продолжает работать.

   Анимация: у каждой черты контур служит маской, а по осевой линии «проводится» толстая линия (stroke-dashoffset),
   поэтому черта вырастает в нужном направлении. Кадры считаются в requestAnimationFrame: можно «Показать заново»
   или идти «Черта за чертой».

   API:  KanjiWrite.view(host, chars, {start, info, autoplay})  — встроенный просмотр (знак + кнопки + чипсы знаков)
         KanjiWrite.open(chars, {start, info, title})           — то же во всплывающем окне
         KanjiWrite.prefetch(chars)                              — тихо подгрузить данные в кэш
         KanjiWrite.isOpen(), KanjiWrite.close()                  */
(function(){
'use strict';

var BASE = 'https://cdn.jsdelivr.net/npm/hanzi-writer-data-jp@0/';
var CACHE = {}, PEND = {}, FAIL = {}, uid = 0, bundleP = null, MODAL = null;
var reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); }
function uniq(a){ var m = {}, o = []; a.forEach(function(x){ if (!m[x]){ m[x] = 1; o.push(x); } }); return o; }

/* ---------- данные ---------- */
function loadBundle(){
  if (bundleP) return bundleP;
  bundleP = new Promise(function(res){
    if (window.KJ_STROKES) return res();
    var s = document.createElement('script'); s.src = 'data-strokes.js?v=1';
    s.onload = s.onerror = function(){ res(); };
    document.head.appendChild(s);
  });
  return bundleP;
}
function load(ch){
  if (CACHE[ch]) return Promise.resolve(CACHE[ch]);
  if (PEND[ch]) return PEND[ch];
  PEND[ch] = loadBundle().then(function(){
    var b = window.KJ_STROKES && window.KJ_STROKES[ch];
    if (b) return b;
    return fetch(BASE + encodeURIComponent(ch) + '.json').then(function(r){ if (!r.ok) throw new Error('http ' + r.status); return r.json(); });
  }).then(function(d){
    if (!d || !d.strokes || !d.medians || d.strokes.length !== d.medians.length) throw new Error('bad data');
    CACHE[ch] = d; delete PEND[ch]; delete FAIL[ch]; return d;
  }, function(e){ delete PEND[ch]; FAIL[ch] = 1; throw e; });
  return PEND[ch];
}
function prefetch(chars){
  var list = uniq(chars || []).filter(function(c){ return !CACHE[c]; }), i = 0;
  (function next(){ if (i >= list.length) return; load(list[i++]).then(next, next); })();
}

/* ---------- геометрия ---------- */
function mlen(m){ var L = 0, i; for (i = 1; i < m.length; i++) L += Math.hypot(m[i][0] - m[i - 1][0], m[i][1] - m[i - 1][1]); return L; }
function extend(m, e){                     // осевая линия чуть короче контура: продлеваем концы, чтобы маска закрыла черту целиком
  if (m.length < 2) return m;
  var a = m[0], b = m[1], y = m[m.length - 1], z = m[m.length - 2], out = m.slice();
  var da = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, dz = Math.hypot(y[0] - z[0], y[1] - z[1]) || 1;
  out.unshift([a[0] + (a[0] - b[0]) / da * e, a[1] + (a[1] - b[1]) / da * e]);
  out.push([y[0] + (y[0] - z[0]) / dz * e, y[1] + (y[1] - z[1]) / dz * e]);
  return out;
}
function pathOf(m){ return 'M' + m.map(function(p){ return p[0] + ' ' + p[1]; }).join(' L'); }
function ease(t){ return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }

/* ---------- одна анимация знака ---------- */
function Writer(stage, ch, data, onTick){
  var id = 'kjw' + (++uid), n = data.strokes.length, med = data.medians.map(function(m){ return extend(m, 36); });
  var lens = med.map(mlen), dur = lens.map(function(l){ return reduce ? 0 : 260 + l * 0.8; }), gap = reduce ? 0 : 200, prog = [], i;
  for (i = 0; i < n; i++) prog.push(0);
  var h = '<svg class="kjw-svg" viewBox="0 0 1024 1024" role="img" aria-label="Порядок черт кандзи ' + esc(ch) + '">' +
    '<g class="kjw-guide"><rect x="6" y="6" width="1012" height="1012" rx="40"/><path d="M512 6V1018M6 512H1018" /><path d="M6 6L1018 1018M1018 6L6 1018" class="d2"/></g>' +
    '<g transform="translate(0,900) scale(1,-1)"><defs>';
  data.strokes.forEach(function(d, k){ h += '<clipPath id="' + id + 'c' + k + '"><path d="' + d + '"/></clipPath>'; });
  h += '</defs><g class="kjw-ghost">' + data.strokes.map(function(d){ return '<path d="' + d + '"/>'; }).join('') + '</g><g>';
  med.forEach(function(m, k){
    h += '<path class="ln" clip-path="url(#' + id + 'c' + k + ')" d="' + pathOf(m) + '" style="stroke-dasharray:' + (lens[k] + 2) + ' ' + (lens[k] + 2) + ';stroke-dashoffset:' + (lens[k] + 2) + ';visibility:hidden"/>';
  });
  h += '</g></g><g class="kjw-nums">';
  data.medians.forEach(function(m, k){ h += '<g class="num" style="opacity:0"><circle cx="' + m[0][0] + '" cy="' + (900 - m[0][1]) + '" r="34"/><text x="' + m[0][0] + '" y="' + (900 - m[0][1] + 13) + '">' + (k + 1) + '</text></g>'; });
  h += '</g></svg>';
  stage.innerHTML = h;
  var lines = stage.querySelectorAll('.ln'), nums = stage.querySelectorAll('.num'), raf = 0, mode = null;
  function setP(k, p){
    prog[k] = p; var L = lens[k] + 2, el = lines[k];
    el.style.strokeDashoffset = (L * (1 - p)).toFixed(1);
    el.style.visibility = p > 0 ? 'visible' : 'hidden';
    el.setAttribute('class', 'ln ' + (p >= 1 ? 'done' : (p > 0 ? 'cur' : '')));
    nums[k].style.opacity = p > 0 ? 1 : 0;
  }
  function done(){ return prog.filter(function(p){ return p >= 1; }).length; }
  function stop(){ cancelAnimationFrame(raf); raf = 0; mode = null; }
  function tick(){ if (onTick) onTick({done: done(), n: n, running: !!mode}); }
  function reset(){ for (var k = 0; k < n; k++) setP(k, 0); }
  function play(){
    stop(); reset();
    var starts = [], t = 0, k;
    for (k = 0; k < n; k++){ starts.push(t); t += dur[k] + gap; }
    var t0 = performance.now(); mode = 'auto';
    (function frame(now){
      var el = now - t0, k2;
      for (k2 = 0; k2 < n; k2++) setP(k2, dur[k2] ? ease(Math.max(0, Math.min(1, (el - starts[k2]) / dur[k2]))) : (el >= starts[k2] ? 1 : 0));
      tick();
      if (el < t) raf = requestAnimationFrame(frame); else { mode = null; tick(); }
    })(t0);
  }
  function step(){
    var wasAuto = mode === 'auto'; stop();
    var k = 0;
    for (k = 0; k < n; k++) if (prog[k] < 1) break;
    if (wasAuto && k < n){ for (var q = k; q < n; q++) setP(q, 0); }       // остановили показ: продолжаем с недорисованной черты
    if (k >= n){ reset(); k = 0; }
    var t0 = performance.now(), d = dur[k]; mode = 'step';
    (function frame(now){
      var p = d ? Math.min(1, (now - t0) / d) : 1; setP(k, ease(p)); tick();
      if (p < 1) raf = requestAnimationFrame(frame); else { mode = null; tick(); }
    })(t0);
  }
  function showAll(){ stop(); for (var k = 0; k < n; k++) setP(k, 1); tick(); }
  return {n: n, play: play, step: step, showAll: showAll, destroy: stop, tick: tick};
}

/* ---------- просмотр: знак + кнопки + чипсы ---------- */
function infoHTML(ch, opt){
  var B = null; try { B = window.Kanji && Kanji.build(); } catch (e) {}
  var k = B && B.kmap[ch]; if (!k || !opt.info) return '';
  var ex = (k.ex || []).slice(0, 3).map(function(w){ return esc(w.jp) + ' (' + esc(w.rd) + ') — ' + esc(w.ru); }).join('<br>');
  return '<b class="kjw-m">' + esc(k.mean || '') + '</b>' + (k.on || k.kun ? '<small>' + (k.on ? 'オン: ' + esc(k.on) : '') + (k.on && k.kun ? ' · ' : '') + (k.kun ? 'くん: ' + esc(k.kun) : '') + '</small>' : '') +
    (ex ? '<small class="kjw-ex">' + ex + '</small>' : '');
}
function view(host, chars, opt){
  opt = opt || {};
  if (host._kjw) host._kjw.destroy();
  chars = uniq(chars || []);
  var cur = Math.max(0, Math.min(chars.length - 1, opt.start || 0)), writer = null, dead = false, tok = 0;
  host.innerHTML = '<div class="kjw"><div class="kjw-stage"><div class="kjw-load">Загрузка…</div></div>' +
    '<div class="kjw-ct"><button class="btn sm" data-w="replay">↻ Показать заново</button><button class="btn sm sec" data-w="step">Черта за чертой</button><span class="kjw-cnt"></span></div>' +
    '<div class="kjw-info"></div>' +
    (chars.length > 1 ? '<div class="kjw-chips">' + chars.map(function(c, i){ return '<button data-w="go" data-i="' + i + '" class="' + (i === cur ? 'on' : '') + '">' + esc(c) + '</button>'; }).join('') + '</div>' : '') + '</div>';
  var stage = host.querySelector('.kjw-stage'), cnt = host.querySelector('.kjw-cnt'), info = host.querySelector('.kjw-info');
  function setCnt(s){ cnt.textContent = s.n ? (s.done >= s.n && !s.running ? 'Готово: ' + s.n + ' ' + plural(s.n) : 'Черта ' + Math.min(s.n, s.done + (s.running ? 1 : 0)) + ' из ' + s.n) : ''; }
  function plural(n){ var m = n % 100, k = n % 10; return (m > 10 && m < 20) ? 'черт' : (k === 1 ? 'черта' : (k >= 2 && k <= 4 ? 'черты' : 'черт')); }
  function show(i){
    cur = i; var ch = chars[i], my = ++tok; if (writer) writer.destroy(); writer = null; cnt.textContent = '';
    stage.innerHTML = '<div class="kjw-load">Загрузка…</div>';
    info.innerHTML = infoHTML(ch, opt);
    host.querySelectorAll('.kjw-chips button').forEach(function(b, j){ b.classList.toggle('on', j === i); });
    host.classList.remove('kjw-fail');
    load(ch).then(function(d){
      if (dead || my !== tok) return;
      writer = Writer(stage, ch, d, setCnt);
      if (opt.autoplay !== false) setTimeout(function(){ if (!dead && my === tok && writer) writer.play(); }, 250); else writer.showAll();
    }, function(){
      if (dead || my !== tok) return;
      host.classList.add('kjw-fail');
      stage.innerHTML = '<div class="kjw-fb"><b>' + esc(ch) + '</b><small>Анимация не загрузилась: нужен интернет при первом показе знака (дальше он кэшируется) или файл data-strokes.js.</small></div>';
    });
  }
  host.onclick = function(e){
    var b = e.target.closest ? e.target.closest('[data-w]') : null; if (!b || !host.contains(b)) return;
    var a = b.dataset.w;
    if (a === 'replay' && writer) writer.play(); else if (a === 'step' && writer) writer.step();
    else if (a === 'go') show(parseInt(b.dataset.i, 10));
  };
  host._kjw = {destroy: function(){ dead = true; tok++; if (writer) writer.destroy(); host.onclick = null; }, go: show};
  if (chars.length) show(cur);
  prefetch(chars.slice(cur + 1, cur + 4));
  return host._kjw;
}

/* ---------- всплывающее окно ---------- */
function modal(){
  if (MODAL && document.body.contains(MODAL)) return MODAL;
  MODAL = document.createElement('div'); MODAL.id = 'kjw-ov'; MODAL.className = 'kjw-ov';
  MODAL.innerHTML = '<div class="kjw-box" role="dialog" aria-modal="true"><div class="kjw-h"><b class="kjw-t"></b><button class="kj-x" data-w="x" aria-label="Закрыть">✕</button></div><div class="kjw-host"></div></div>';
  MODAL.addEventListener('click', function(e){ if (e.target === MODAL || (e.target.closest && e.target.closest('[data-w=x]'))) close(); });
  document.body.appendChild(MODAL);
  document.addEventListener('keydown', function(e){
    if (e.key === 'Escape' && isOpen()){ e.preventDefault(); e.stopImmediatePropagation(); close(); }
  }, true);
  return MODAL;
}
function open(chars, opt){
  opt = opt || {};
  var m = modal(); m.querySelector('.kjw-t').textContent = opt.title || 'Как пишется';
  m.classList.add('open');
  view(m.querySelector('.kjw-host'), chars, opt);
}
function isOpen(){ return !!(MODAL && MODAL.classList.contains('open')); }
function close(){
  if (!MODAL) return;
  var h = MODAL.querySelector('.kjw-host'); if (h && h._kjw) h._kjw.destroy();
  MODAL.classList.remove('open');
}

window.KanjiWrite = {view: view, open: open, close: close, isOpen: isOpen, prefetch: prefetch, load: load};
})();
