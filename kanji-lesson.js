/* kanji-lesson.js — обучающая часть уровня одного кандзи (до заданий в стиле Duolingo).

   Шаги:  1) знакомство: знак, значение, чтения он/кун, слова;
          2) порядок черт (анимация KanjiWrite);
          3) пишем сами на холсте: сначала «обведи по контуру», потом «по памяти» с подсказкой, очисткой и проверкой каждой черты.
   Проверка черты: пользовательская линия приводится к тем же координатам, что и осевая линия черты (Hanzi Writer, 1024×1024),
   затем сравниваются форма (среднее расстояние), начало/конец и направление. Нет данных черт (нет сети и кэша) — свободное письмо
   с самопроверкой по образцу.
   API: KanjiLesson.mount(host, level, {onDone(), onExit()}); KanjiLesson.unmount() */
(function(){
'use strict';
var CUR = null;

function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); }
function info(ch){ var B = null; try { B = window.Kanji && Kanji.build(); } catch (e) {} return (B && B.kmap[ch]) || {mean: '', on: '', kun: '', ex: []}; }

/* ---------- геометрия сравнения ---------- */
function plen(p){ var L = 0, i; for (i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return L; }
function resample(p, n){
  var L = plen(p), out = [], i, d = 0, k = 1, a, b, seg, target, t;
  if (p.length < 2 || L === 0) { for (i = 0; i < n; i++) out.push(p[0].slice()); return out; }
  out.push(p[0].slice());
  for (i = 1; i < n; i++){
    target = L * i / (n - 1); d = 0; k = 1;
    while (k < p.length){ seg = Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]); if (d + seg >= target) break; d += seg; k++; }
    if (k >= p.length){ out.push(p[p.length - 1].slice()); continue; }
    a = p[k - 1]; b = p[k]; t = seg ? (target - d) / seg : 0; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}
function avgDist(a, b){ var s = 0, i; for (i = 0; i < a.length; i++) s += Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1]); return s / a.length; }
function judge(user, med){
  // возвращает {ok, reason}: reason — 'short' | 'dir' | 'shape'
  var L = plen(user), M = plen(med);
  if (L < 45) return {ok: false, reason: 'short'};
  var u = resample(user, 24), m = resample(med, 24), ur = u.slice().reverse();
  var fwd = avgDist(u, m), rev = avgDist(ur, m);
  var ends = Math.hypot(u[0][0] - m[0][0], u[0][1] - m[0][1]) < 170 && Math.hypot(u[23][0] - m[23][0], u[23][1] - m[23][1]) < 200;
  var ratio = L / Math.max(1, M);
  if (fwd < 95 && ends && ratio > 0.4 && ratio < 1.9) return {ok: true, d: fwd};
  if (rev < 95 && ratio > 0.4 && ratio < 1.9) return {ok: false, reason: 'dir'};
  return {ok: false, reason: 'shape', d: fwd};
}

/* ---------- холст для письма ---------- */
function Pad(host, ch, data, cb){
  var n = data.strokes.length, idx = 0, round = 0, miss = 0, strokeMiss = 0, hints = 0, pts = null, live = null, alive = true;
  var guide = '<g class="kjd-guide"><path d="M512 6V1018M6 512H1018"/><path d="M6 6L1018 1018M1018 6L6 1018" class="d2"/></g>';
  host.innerHTML = '<div class="kjd"><div class="kjd-top"><b class="kjd-r"></b><span class="kjd-c"></span></div>' +
    '<svg class="kjd-svg" viewBox="0 0 1024 1024" role="img" aria-label="Холст: напишите кандзи ' + esc(ch) + '">' + guide +
    '<g transform="translate(0,900) scale(1,-1)"><g class="kjd-ghost"></g><g class="kjd-hint"></g><g class="kjd-ok"></g></g><path class="kjd-live" d=""/></svg>' +
    '<div class="kjd-msg" aria-live="polite"></div>' +
    '<div class="kjd-ct"><button class="btn sm sec" data-d="hint">💡 Подсказка</button><button class="btn sm sec" data-d="clear">🧽 Очистить</button><button class="btn sm sec" data-d="peek">👁 Образец</button></div></div>';
  var svg = host.querySelector('.kjd-svg'), gGhost = svg.querySelector('.kjd-ghost'), gHint = svg.querySelector('.kjd-hint'), gOk = svg.querySelector('.kjd-ok'), lv = svg.querySelector('.kjd-live'), msg = host.querySelector('.kjd-msg'), rl = host.querySelector('.kjd-r'), cn = host.querySelector('.kjd-c');
  function say(t, cls){ msg.textContent = t || ''; msg.className = 'kjd-msg' + (cls ? ' ' + cls : ''); }
  function head(){ rl.textContent = round === 0 ? 'Обведите по контуру' : 'Теперь по памяти'; cn.textContent = 'Черта ' + Math.min(idx + 1, n) + ' из ' + n; }
  function ghost(on){ gGhost.innerHTML = on ? data.strokes.map(function(d, k){ return '<path d="' + d + '" class="' + (k < idx ? 'gd' : '') + '"/>'; }).join('') : ''; }
  function reset(r){
    round = r; idx = 0; strokeMiss = 0; gOk.innerHTML = ''; gHint.innerHTML = ''; lv.setAttribute('d', ''); ghost(round === 0); head();
    say(round === 0 ? 'Ведите линию по серому контуру в нужном порядке и направлении.' : 'Пишите без контура. Если застряли — нажмите «Подсказка».');
  }
  function showHint(){
    if (idx >= n) return; hints++;
    gHint.innerHTML = '<path d="' + data.strokes[idx] + '" class="hl"/>';
    setTimeout(function(){ if (alive) gHint.innerHTML = ''; }, 1600);
  }
  function pt(e){ var r = svg.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 1024, 900 - (e.clientY - r.top) / r.height * 1024]; }
  function line(p){ return p.length ? 'M' + p.map(function(q){ return Math.round(q[0]) + ' ' + Math.round(900 - q[1]); }).join('L') : ''; }
  function wrongOrder(user){ var k, med; for (k = idx + 1; k < n; k++){ med = data.medians[k]; if (judge(user, med).ok) return true; } return false; }
  function finishStroke(){
    var user = pts; pts = null; lv.setAttribute('d', '');
    if (!user || user.length < 2 || idx >= n) return;
    var res = judge(user, data.medians[idx]);
    if (res.reason === 'short') return;
    if (res.ok){
      var p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', data.strokes[idx]); p.setAttribute('class', 'okp'); gOk.appendChild(p);
      idx++; strokeMiss = 0; gHint.innerHTML = ''; if (round === 0) ghost(true); head(); say('');
      if (idx >= n){
        if (round === 0){ say('Отлично! Теперь то же самое по памяти.', 'good'); setTimeout(function(){ if (alive) reset(1); }, 900); }
        else { var stars = miss === 0 && hints === 0 ? 3 : (miss <= 2 ? 2 : 1); say('Готово! ' + '★'.repeat(stars) + ' Ошибок: ' + miss + (hints ? ', подсказок: ' + hints : ''), 'good'); cb({done: true, stars: stars, miss: miss, hints: hints}); }
      }
      return;
    }
    if (round === 1){ miss++; }
    strokeMiss++;
    var other = res.reason === 'shape' && wrongOrder(user);
    say(res.reason === 'dir' ? 'Верная форма, но линия идёт в другую сторону.' : (other ? 'Это другая черта — порядок черт важен.' : 'Не совсем. Попробуйте ещё раз.'), 'bad');
    lv.setAttribute('class', 'kjd-live bad'); setTimeout(function(){ lv.setAttribute('class', 'kjd-live'); }, 300);
    if (strokeMiss >= 3) showHint();
  }
  svg.addEventListener('pointerdown', function(e){ if (idx >= n) return; e.preventDefault(); try { svg.setPointerCapture(e.pointerId); } catch (x) {} pts = [pt(e)]; lv.setAttribute('d', line(pts)); });
  svg.addEventListener('pointermove', function(e){ if (!pts) return; e.preventDefault(); var q = pt(e), l = pts[pts.length - 1]; if (Math.hypot(q[0] - l[0], q[1] - l[1]) > 6){ pts.push(q); lv.setAttribute('d', line(pts)); } });
  ['pointerup', 'pointercancel'].forEach(function(t){ svg.addEventListener(t, function(e){ if (pts){ pts.push(pt(e)); finishStroke(); } }); });
  host.querySelector('.kjd-ct').addEventListener('click', function(e){
    var b = e.target.closest('[data-d]'); if (!b) return; var a = b.dataset.d;
    if (a === 'hint') showHint(); else if (a === 'clear'){ miss += idx > 0 && round === 1 ? 1 : 0; reset(round); }
    else if (a === 'peek'){ ghost(true); hints++; setTimeout(function(){ if (alive && round === 1) ghost(false); }, 1500); }
  });
  reset(0);
  return {destroy: function(){ alive = false; }};
}
// запасной вариант без данных черт: свободное письмо + сверка с образцом
function FreePad(host, ch, cb){
  host.innerHTML = '<div class="kjd"><div class="kjd-top"><b class="kjd-r">Пишем без проверки</b></div><svg class="kjd-svg" viewBox="0 0 1024 1024"><g class="kjd-guide"><path d="M512 6V1018M6 512H1018"/><path d="M6 6L1018 1018M1018 6L6 1018" class="d2"/></g><text class="kjd-sample" x="512" y="800" text-anchor="middle" style="opacity:0">' + esc(ch) + '</text><path class="kjd-live" d=""/></svg>' +
    '<div class="kjd-msg">Нет данных о чертах (нужен интернет при первом показе). Напишите знак и сверьтесь с образцом.</div>' +
    '<div class="kjd-ct"><button class="btn sm sec" data-d="clear">🧽 Очистить</button><button class="btn sm sec" data-d="cmp">👁 Сверить</button><button class="btn sm" data-d="ok">Получилось</button></div></div>';
  var svg = host.querySelector('svg'), sample = svg.querySelector('.kjd-sample'), live = svg.querySelector('.kjd-live'), pts = null, d = '';
  function pt(e){ var r = svg.getBoundingClientRect(); return Math.round((e.clientX - r.left) / r.width * 1024) + ' ' + Math.round((e.clientY - r.top) / r.height * 1024); }
  svg.addEventListener('pointerdown', function(e){ e.preventDefault(); try { svg.setPointerCapture(e.pointerId); } catch (x) {} pts = true; d += 'M' + pt(e); live.setAttribute('d', d); });
  svg.addEventListener('pointermove', function(e){ if (pts){ d += 'L' + pt(e); live.setAttribute('d', d); } });
  ['pointerup', 'pointercancel'].forEach(function(t){ svg.addEventListener(t, function(){ pts = null; }); });
  host.querySelector('.kjd-ct').addEventListener('click', function(e){
    var b = e.target.closest('[data-d]'); if (!b) return; var a = b.dataset.d;
    if (a === 'clear'){ d = ''; live.setAttribute('d', ''); sample.style.opacity = 0; }
    else if (a === 'cmp'){ sample.style.opacity = sample.style.opacity === '0' ? 0.35 : 0; }
    else cb({done: true, stars: 1, miss: 0, hints: 0, free: true});
  });
  return {destroy: function(){}};
}

/* ---------- экран урока ---------- */
function unmount(){
  if (!CUR) return;
  if (CUR.pad) CUR.pad.destroy(); if (CUR.kv && CUR.kv.destroy) CUR.kv.destroy();
  if (CUR.host) CUR.host.removeEventListener('click', CUR.on);
  CUR = null;
}
function mount(host, lv, opt){
  unmount(); opt = opt || {};
  var ch = lv.chars[0], k = info(ch), step = 0, wr = null;
  CUR = {host: host, pad: null, kv: null};
  function stepsBar(){ return '<div class="kls-st">' + ['Знакомство', 'Порядок черт', 'Пишем сами'].map(function(t, i){ return '<span class="' + (i === step ? 'on' : (i < step ? 'ok' : '')) + '">' + (i + 1) + '. ' + t + '</span>'; }).join('') + '</div>'; }
  function frame(inner, foot){
    host.innerHTML = '<div class="kls"><div class="kls-h"><button class="kj-x" data-ls="exit" aria-label="Закрыть">✕</button><b>Кандзи ' + esc(ch) + '</b></div>' + stepsBar() + '<div class="kls-b">' + inner + '</div><div class="kls-f">' + foot + '</div></div>';
  }
  function render(){
    if (CUR.pad){ CUR.pad.destroy(); CUR.pad = null; } if (CUR.kv && CUR.kv.destroy){ CUR.kv.destroy(); CUR.kv = null; }
    if (step === 0){
      var ex = (k.ex || []).map(function(w){ return '<li><b>' + esc(w.jp) + '</b> <small>' + esc(w.rd) + '</small> <button class="kj-say" data-say="' + esc(w.rd) + '" aria-label="Послушать" title="Послушать">🔊</button> — ' + esc(w.ru) + '</li>'; }).join('');
      frame('<div class="kls-big">' + esc(ch) + '</div><div class="kls-mean">' + esc(k.mean || '') + '</div>' +
        '<div class="kls-rd">' + (k.on ? '<span><i>オン</i>' + esc(k.on) + '</span>' : '') + (k.kun ? '<span><i>くん</i>' + esc(k.kun) + '</span>' : '') + '</div>' +
        (ex ? '<h4>Слова с этим кандзи</h4><ul class="kls-ex">' + ex + '</ul>' : '<p class="muted small">Слова с этим кандзи появятся, когда откроются нужные знаки.</p>'),
        '<button class="btn" data-ls="next">Дальше: порядок черт →</button>');
    } else if (step === 1){
      frame('<div class="kls-kv"></div>', '<button class="btn sec" data-ls="back">← Назад</button><button class="btn" data-ls="next">Дальше: пишу сам →</button>');
      if (window.KanjiWrite) CUR.kv = KanjiWrite.view(host.querySelector('.kls-kv'), [ch], {info: false, autoplay: true});
    } else {
      frame('<div class="kls-pad"></div>', '<button class="btn sec" data-ls="back">← Назад</button><button class="btn" data-ls="go" disabled>К заданиям →</button><button class="btn sec" data-ls="skip">Пропустить</button>');
      var padHost = host.querySelector('.kls-pad'), go = host.querySelector('[data-ls=go]'), tok = CUR;
      function done(r){ wr = r; go.disabled = false; go.classList.add('pulse'); if (opt.onWrite) opt.onWrite(r); }
      padHost.innerHTML = '<div class="kjw-load">Загрузка…</div>';
      if (!window.KanjiWrite){ CUR.pad = FreePad(padHost, ch, done); return; }
      KanjiWrite.load(ch).then(function(d){ if (CUR === tok && step === 2) CUR.pad = Pad(padHost, ch, d, done); }, function(){ if (CUR === tok && step === 2) CUR.pad = FreePad(padHost, ch, done); });
    }
  }
  CUR.on = function(e){
    var b = e.target.closest ? e.target.closest('[data-ls]') : null; if (!b) return; var a = b.dataset.ls;
    if (a === 'exit'){ unmount(); if (opt.onExit) opt.onExit(); }
    else if (a === 'next'){ step = Math.min(2, step + 1); render(); } else if (a === 'back'){ step = Math.max(0, step - 1); render(); }
    else if (a === 'go' || a === 'skip'){ if (b.disabled) return; var cb = opt.onDone; unmount(); if (cb) cb(wr); }
  };
  host.addEventListener('click', CUR.on);
  render();
}
window.KanjiLesson = {mount: mount, unmount: unmount, _judge: judge};
})();
