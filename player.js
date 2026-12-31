/* player.js — раздел «Слушать»: тематические подборки с таймкодами, A-B повтором и паузой для повторения вслух.

   Источники звука (по убыванию надёжности):
     1) аудиофайл + таймкоды (audio/manifest.json) — точные начало/конец каждой реплики, скорость через playbackRate;
     2) голос устройства (speechSynthesis) — таймкоды расчётные (≈), скорость через rate;
     3) только текст — таймер по расчётной длительности (если звука нет совсем).
   Любая ошибка файла/звука автоматически переводит на следующий вариант, воспроизведение не обрывается.

   Формат audio/manifest.json (необязательный файл):
   { "tracks": [
       { "id": "story-1", "src": "audio/story-1.mp3", "segs": [ {"t0": 0.0, "t1": 3.4}, {"t0": 3.9, "t1": 7.2} ] },
       { "id": "my-cafe", "title": "Диалог в кафе", "theme": "food", "src": "audio/cafe.mp3",
         "segs": [ {"jp": "いらっしゃいませ。", "ru": "Добро пожаловать.", "t0": 0, "t1": 2.1} ] } ] }
   Необязательные поля записи: credit (подпись голоса), для своих подборок title, theme (id ситуации), kind (vocab|ex), icon, sub; у реплик ещё rd (чтение), label.
   id у встроенных подборок: story-N (история главы N), ex-N (примеры правил), vocab-N (слова урока N), mix-<тема>.
   Число segs у встроенной подборки должно совпадать с числом реплик, иначе таймкоды игнорируются. */
(function(){
'use strict';

var LS = 'jpsrs.player.v1';
var RATES = [0.6, 0.8, 1, 1.2];
var SIT = [
  {id: 'meet',   icon: '🤝', name: 'Знакомство и семья',   ch: [1, 7]},
  {id: 'food',   icon: '🍜', name: 'Еда и кафе',            ch: [2, 20]},
  {id: 'city',   icon: '🏙', name: 'Город и прогулки',      ch: [4, 11, 19]},
  {id: 'fun',    icon: '🎮', name: 'Досуг и хобби',         ch: [5, 8, 9]},
  {id: 'fest',   icon: '🎎', name: 'Праздники и события',   ch: [3, 6, 14, 22]},
  {id: 'work',   icon: '💼', name: 'Учёба и работа',        ch: [10, 12, 16]},
  {id: 'travel', icon: '✈️', name: 'Путешествия',           ch: [13, 15, 21, 23]},
  {id: 'polite', icon: '🍵', name: 'Вежливость и традиции', ch: [17, 18]}
];
var H = null, R = null;
var S = {built: false, sits: [], tracks: {}, sit: '', tr: null, idx: 0, playing: false, token: 0, rate: 1, repeat: 1, reps: 1, shadow: false,
         ab: null, abT: null, engine: 'tts', audio: null, poll: 0, gapIv: 0, gapSkip: null, gap: null, note: '', segT: 0, loadT: 0, manifest: false, hideRu: false};

function load(){ try { var o = JSON.parse(localStorage.getItem(LS) || '{}'); if (o.rate) S.rate = o.rate; if (o.repeat) S.repeat = o.repeat; S.shadow = !!o.shadow; S.sit = o.sit || ''; S.hideRu = !!o.hideRu; } catch (e) {} }
function savePrefs(){ try { localStorage.setItem(LS, JSON.stringify({rate: S.rate, repeat: S.repeat, shadow: S.shadow, sit: S.sit, hideRu: S.hideRu})); } catch (e) {} }
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]; }); }
function hasTTS(){ return !!(window.speechSynthesis && window.SpeechSynthesisUtterance); }
function mmss(t, dec){ t = Math.max(0, t || 0); var m = Math.floor(t / 60), s = dec ? (t % 60).toFixed(1) : String(Math.floor(t % 60)); return m + ':' + (parseFloat(s) < 10 ? '0' : '') + s; }
function pl(n, a, b, c){ var x = Math.abs(n) % 100, y = x % 10; return (x > 10 && x < 20) ? c : (y > 1 && y < 5 ? b : (y === 1 ? a : c)); }
function moras(s){ return String(s || '').replace(/[ゃゅょャュョぁぃぅぇぉ]/g, '').replace(/[\s、。，．,.!?！？「」]/g, '').length; }
function estDur(seg, rate){ return Math.max(1.1, moras(seg.jp) * 0.15 / (rate || 1) + 0.5); }

/* ---------- сборка подборок из данных приложения ---------- */
function relayout(t){
  if (t.timed){ t.total = t.segs.length ? (t.segs[t.segs.length - 1].t1 || 0) : 0; return; }
  var x = 0;
  t.segs.forEach(function(s){ s.t0 = x; s.t1 = x + estDur(s, 1); x = s.t1 + 0.3; });
  t.total = x;
}
function build(){
  var d = H.data(), GR = d.grammar || [], ST = d.stories || [], TH = d.themes || [], cards = d.cards || [], plain = H.plain, c;
  S.tracks = {};
  function add(t){ t.segs = t.segs.filter(function(s){ return s.jp; }); if (!t.segs.length) return; t.timed = false; relayout(t); S.tracks[t.id] = t; }
  for (c = 1; c <= 23; c++){
    var th = TH[c - 1] ? TH[c - 1][0] : '';
    var st = ST[c - 1];
    if (st) add({id: 'story-' + c, kind: 'story', ch: c, icon: '📖', title: 'Глава ' + c + ' · ' + (st.t || 'История'), sub: th, segs: st.s.map(function(r){ return {jp: plain(r[0]), ru: r[1]}; })});
    var rules = GR[c - 1] || [];
    add({id: 'ex-' + c, kind: 'ex', ch: c, icon: '🧩', title: 'Глава ' + c + ' · Примеры правил', sub: th, segs: rules.map(function(r){ return {jp: plain(r[2]), ru: r[3], label: r[0]}; })});
  }
  for (c = 0; c <= 23; c++){
    var ws = cards.filter(function(x){ return H.lessonOf(x) === c; }).slice(0, 24);
    add({id: 'vocab-' + c, kind: 'vocab', ch: c, icon: '🔤', title: (c ? 'Урок ' + c : 'Введение') + ' · Слова', sub: 'лексика урока', segs: ws.map(function(w){ return {jp: w.jp, ru: w.meaning, rd: w.reading !== w.jp ? w.reading : ''}; })});
  }
  S.sits = SIT.map(function(s){
    var ids = [];
    s.ch.forEach(function(n){ ['story-', 'ex-', 'vocab-'].forEach(function(p){ if (S.tracks[p + n]) ids.push(p + n); }); });
    if (s.id === 'meet' && S.tracks['vocab-0']) ids.push('vocab-0');
    var mix = {id: 'mix-' + s.id, kind: 'mix', icon: '🎧', title: 'Всё по теме · ' + s.name, sub: 'истории глав подряд', segs: []};
    s.ch.forEach(function(n){ var t = S.tracks['story-' + n]; if (t) mix.segs = mix.segs.concat(t.segs.map(function(x){ return {jp: x.jp, ru: x.ru, label: 'гл. ' + n}; })); });
    mix.segs = mix.segs.slice(0, 40); add(mix);
    if (S.tracks[mix.id]) ids.unshift(mix.id);
    return {id: s.id, icon: s.icon, name: s.name, ids: ids};
  });
  S.built = true;
  if (!S.sit || !S.sits.some(function(x){ return x.id === S.sit; })) S.sit = S.sits[0].id;
}
function attachManifest(m){
  if (!m || !Array.isArray(m.tracks)) return;
  m.tracks.forEach(function(e){
    if (!e || !e.id || !e.src) return;
    var t = S.tracks[e.id];
    if (!t){
      if (!Array.isArray(e.segs) || !e.segs.length) return;
      t = {id: e.id, kind: e.kind === 'vocab' ? 'vocab' : 'file', icon: e.icon || (e.kind === 'vocab' ? '🔤' : (e.kind === 'ex' ? '🧩' : '📀')), title: e.title || e.id, sub: e.sub || 'своя запись', segs: e.segs.map(function(s){ var o = {jp: s.jp || '', ru: s.ru || '', t0: +s.t0, t1: +s.t1}; if (s.rd) o.rd = String(s.rd); if (s.label) o.label = String(s.label); return o; })};
      var sit = S.sits.filter(function(x){ return x.id === e.theme; })[0];
      if (!sit){ sit = S.sits.filter(function(x){ return x.id === 'custom'; })[0]; if (!sit){ sit = {id: 'custom', icon: '📀', name: 'Мои записи', ids: []}; S.sits.push(sit); } }
      sit.ids.push(t.id); S.tracks[t.id] = t;
    } else if (!Array.isArray(e.segs) || e.segs.length !== t.segs.length) return;
    else e.segs.forEach(function(s, i){ t.segs[i].t0 = +s.t0; t.segs[i].t1 = +s.t1; });
    var ok = t.segs.every(function(s){ return isFinite(s.t0) && isFinite(s.t1) && s.t1 > s.t0; });
    if (!ok) return;
    t.src = e.src; t.timed = true; t.credit = e.credit ? String(e.credit) : ''; relayout(t);
  });
}
function fetchManifest(){
  if (S.manifest || !window.fetch) return; S.manifest = true;
  fetch('audio/manifest.json', {cache: 'no-cache'}).then(function(r){ if (!r.ok){ if (r.status >= 500) S.manifest = false; return null; } return r.json().catch(function(){ return null; }); })
    .then(function(m){ if (m){ try { attachManifest(m); } catch (e) {} if (R && !S.tr) paint(); } })
    .catch(function(){ S.manifest = false; });         // нет сети или сбой сервера (5xx): при следующем открытии раздела попробуем снова; 404 повторов не вызывает
}

/* ---------- воспроизведение ---------- */
function clearTimers(){ clearInterval(S.poll); clearInterval(S.gapIv); S.gapSkip = null; S.gap = null; }
function stopAll(){
  S.token++; S.playing = false; clearTimers();
  if (S.audio){ try { S.audio.pause(); } catch (e) {} }
  try { if (H && H.stop) H.stop(); } catch (e) {}
  S.gen0 = H && H.gen ? H.gen() : 0;                  // наша собственная остановка не считается «внешней»
}
function seg(){ return S.tr && S.tr.segs[S.idx]; }
function play(i){
  if (!S.tr) return;
  stopAll();
  if (i != null) S.idx = Math.max(0, Math.min(S.tr.segs.length - 1, i));
  S.playing = true; S.reps = S.repeat; var tk = ++S.token;
  startSeg(tk); upd();
}
function pause(){ stopAll(); upd(); }
function startSeg(tk){
  var s = seg(); if (!s) return end();
  S.gap = null; S.segT = Date.now(); upd(true);
  if (S.engine === 'file') return fileSeg(s, tk);
  if (S.engine === 'tts') return ttsSeg(s, tk);
  textSeg(s, tk);
}
function ttsSeg(s, tk){
  try { if (H.stop) H.stop(); } catch (e) {}
  S.gen0 = H.gen ? H.gen() : 0;                       // запоминаем «поколение» озвучки: если оно сменилось — звук остановили снаружи
  try { H.speak(s.jp, 0.9 * S.rate, function(){ if (tk === S.token) segDone(tk); }, S.idx % 2); }
  catch (e){ S.engine = 'none'; S.note = 'Голос недоступен — текстовый режим.'; textSeg(s, tk); }
}
function textSeg(s, tk){
  var ms = estDur(s, S.rate) * 1000;
  clearInterval(S.poll);
  var t0 = Date.now();
  S.poll = setInterval(function(){ if (tk !== S.token){ clearInterval(S.poll); return; } if (Date.now() - t0 >= ms){ clearInterval(S.poll); segDone(tk); } }, 80);
}
function fileSeg(s, tk){
  var a = S.audio; if (!a) return fallback('Нет аудиофайла');
  a.playbackRate = S.rate;
  if (a.readyState < 1){                             // метаданные ещё не пришли: перемотка до них могла бы не сработать — ждём, а не играем «с нуля»
    var onMeta = function(){ a.removeEventListener('loadedmetadata', onMeta); if (tk === S.token && S.audio === a) fileSeg(s, tk); };
    a.addEventListener('loadedmetadata', onMeta); return;
  }
  try { a.currentTime = s.t0 || 0; } catch (e) {}
  var pr; try { pr = a.play(); } catch (e) { return fallback('Не удалось включить аудиофайл'); }
  if (pr && pr.catch) pr.catch(function(e){
    if (tk !== S.token || (e && e.name === 'AbortError')) return;           // нас же и прервали (пауза, смена реплики) — это не ошибка
    fallback(e && e.name === 'NotAllowedError' ? 'Браузер заблокировал автозапуск звука' : 'Браузер не дал воспроизвести аудиофайл');
  });
  clearInterval(S.poll);
  S.poll = setInterval(function(){
    if (tk !== S.token){ clearInterval(S.poll); return; }
    var ct = a.currentTime;
    if (S.abT && S.abT.b > S.abT.a && ct >= S.abT.b - 0.03){ try { a.currentTime = S.abT.a; } catch (e) {} return; }
    if ((s.t1 != null && ct >= s.t1 - 0.03) || a.ended){ clearInterval(S.poll); try { a.pause(); } catch (e) {} segDone(tk); }
  }, 50);
}
function fallback(msg){
  if (S.engine !== 'file') return;
  S.engine = hasTTS() ? 'tts' : 'none'; S.abT = null;
  S.note = msg + (S.engine === 'tts' ? ' — озвучиваю голосом устройства (тайминги расчётные).' : ' — звука нет, работаю как текстовый тренажёр.');
  if (H.toast) H.toast('Аудиофайл недоступен — продолжаю без него');
  if (S.tr){ S.tr.timed = false; relayout(S.tr); }
  if (S.playing){ clearTimers(); var tk = ++S.token; startSeg(tk); }
  paint();
}
function segDone(tk){
  if (tk !== S.token || !S.playing) return;
  var s = seg();
  var next = function(){
    if (tk !== S.token) return;
    if (S.reps > 1){ S.reps--; return startSeg(tk); }
    advance(tk);
  };
  if (S.shadow && s) shadowGap(s, tk, next); else next();
}
/* пауза «повторите вслух»: длительность ≈ длина реплики; можно пропустить */
function shadowGap(s, tk, cb){
  var dur = Math.max(1.4, estDur(s, S.rate) * 1.15 + 0.4) * 1000, t0 = Date.now();
  S.gap = {t0: t0, dur: dur}; upd(true);
  clearInterval(S.gapIv);
  var fin = function(){ clearInterval(S.gapIv); S.gap = null; S.gapSkip = null; cb(); };
  S.gapSkip = fin;
  S.gapIv = setInterval(function(){ if (tk !== S.token){ clearInterval(S.gapIv); return; } if (Date.now() - t0 >= dur) fin(); else tick(); }, 80);
}
function advance(tk){
  var n = S.idx + 1;
  if (S.ab && S.idx >= S.ab.b) n = S.ab.a;
  if (n >= S.tr.segs.length){ if (S.ab) n = S.ab.a; else return end(); }
  S.idx = n; S.reps = S.repeat; startSeg(tk);
}
function end(){ S.playing = false; S.token++; clearTimers(); if (H.toast) H.toast('Подборка прослушана 🎧'); upd(); }

function openTrack(id){
  stopAll(); clearTimeout(S.loadT); releaseAudio(S.audio); S.audio = null;
  var t = S.tracks[id]; if (!t) return;
  S.tr = t; S.idx = 0; S.ab = null; S.abT = null; S.note = ''; S.audio = null;
  if (t.src && t.timed){
    var a = new Audio(); a.preload = 'auto'; a.src = t.src; S.audio = a; S.engine = 'file'; S.note = 'Аудиозапись с таймкодами' + (t.credit ? ' · ' + t.credit : '');
    a.addEventListener('error', function(){ if (S.audio === a) fallback('Аудиофайл не открылся'); });
    a.addEventListener('canplay', function(){ clearTimeout(S.loadT); });
    S.loadT = setTimeout(function(){ if (S.audio === a && S.engine === 'file' && a.readyState < 2) fallback('Аудиофайл долго не загружается'); }, 6000);
  } else if (hasTTS()){ S.engine = 'tts'; S.note = 'Голос устройства · тайминги расчётные (≈)'; }
  else { S.engine = 'none'; S.note = 'Звук недоступен на этом устройстве — текстовый режим'; }
  paint();
}
function releaseAudio(a){ if (!a) return; try { a.pause(); a.removeAttribute('src'); a.load(); } catch (e) {} }   // отпускаем загрузку и память
function closeTrack(){ stopAll(); clearTimeout(S.loadT); releaseAudio(S.audio); S.tr = null; S.audio = null; paint(); }

/* ---------- управление ---------- */
function toggle(){ if (!S.tr) return; if (S.playing) pause(); else play(S.idx >= S.tr.segs.length ? 0 : S.idx); }
function step(d){ if (!S.tr) return; var n = Math.max(0, Math.min(S.tr.segs.length - 1, S.idx + d)); if (S.playing) play(n); else { S.idx = n; S.reps = S.repeat; upd(); } }
function setRate(r){
  S.rate = r; savePrefs();
  if (S.audio) S.audio.playbackRate = r;
  upd();
}
function cycleRepeat(){ S.repeat = S.repeat >= 3 ? 1 : S.repeat + 1; S.reps = S.repeat; savePrefs(); upd(); }
function toggleShadow(){ S.shadow = !S.shadow; savePrefs(); if (!S.shadow && S.gapSkip){ var f = S.gapSkip; f(); } upd(); }
function setA(){
  if (!S.tr) return;
  if (S.engine === 'file' && S.audio){ var t = S.audio.currentTime; S.abT = {a: t, b: (S.abT && S.abT.b > t) ? S.abT.b : t}; if (S.ab) S.ab = null; }
  else S.ab = {a: S.idx, b: Math.max(S.idx, S.ab ? S.ab.b : S.idx)};
  upd();
}
function setB(){
  if (!S.tr) return;
  if (S.engine === 'file' && S.audio){ var t = S.audio.currentTime, a = S.abT ? S.abT.a : Math.max(0, t - 3); S.abT = {a: Math.min(a, t), b: Math.max(t, a + 0.3)}; }
  else S.ab = {a: S.ab ? Math.min(S.ab.a, S.idx) : S.idx, b: S.idx};
  upd();
}
function clearAB(){ S.ab = null; S.abT = null; upd(); }
function loopThis(){ if (S.ab && S.ab.a === S.idx && S.ab.b === S.idx) clearAB(); else { S.ab = {a: S.idx, b: S.idx}; S.abT = null; upd(); } }
function seekBar(frac){
  if (!S.tr || !S.tr.total) return;
  var t = frac * S.tr.total, i = 0;
  S.tr.segs.forEach(function(s, k){ if (t >= s.t0) i = k; });
  if (S.playing) play(i); else { S.idx = i; S.reps = S.repeat; upd(); }
}

/* ---------- вид ---------- */
function sitTracks(){ var s = S.sits.filter(function(x){ return x.id === S.sit; })[0] || S.sits[0]; return s; }
function homeHTML(){
  var cur = sitTracks();
  var chips = S.sits.map(function(s){ return '<button class="chip' + (s.id === cur.id ? ' on' : '') + '" data-pl="sit" data-id="' + s.id + '">' + s.icon + ' ' + esc(s.name) + '</button>'; }).join('');
  var list = cur.ids.map(function(id){
    var t = S.tracks[id]; if (!t) return '';
    return '<button class="plr-tr" data-pl="open" data-id="' + id + '"><i>' + t.icon + '</i><span><b>' + esc(t.title) + '</b><small>' + t.segs.length + ' ' + (t.kind === 'vocab' ? pl(t.segs.length, 'слово', 'слова', 'слов') : pl(t.segs.length, 'фраза', 'фразы', 'фраз')) + ' · ' + (t.timed ? '' : '≈') + mmss(t.total) + (t.sub ? ' · ' + esc(t.sub) : '') + '</small></span>' + (t.timed ? '<em>📀 запись</em>' : '') + '</button>';
  }).join('');
  return '<div class="plr" data-keepaudio><div class="plr-head"><h2>🎧 Слушать</h2><p class="muted small">Подборки по жизненным ситуациям. Скорость, повтор реплики, A-B повтор и пауза, чтобы повторять вслух.</p></div>' +
    '<div class="chips plr-sits">' + chips + '</div><div class="plr-tracks">' + list + '</div></div>';
}
function nowHTML(){
  var s = seg(); if (!s) return '';
  return '<div class="plr-jp">' + esc(s.jp) + '</div>' + (s.rd ? '<div class="plr-rd">' + esc(s.rd) + '</div>' : '') +
    (S.hideRu ? '<button class="plr-show" data-pl="ru">Показать перевод</button>' : '<div class="plr-ru" data-pl="ru">' + esc(s.ru) + '</div>') +
    (s.label ? '<div class="plr-lab">' + esc(s.label) + '</div>' : '');
}
function ctlHTML(){
  var n = S.tr.segs.length;
  return '<div class="plr-btns"><button class="plr-b" data-pl="prev" aria-label="Предыдущая реплика">⏮</button>' +
    '<button class="plr-b big" data-pl="toggle" aria-label="' + (S.playing ? 'Пауза' : 'Играть') + '">' + (S.playing ? '⏸' : '▶') + '</button>' +
    '<button class="plr-b" data-pl="next" aria-label="Следующая реплика">⏭</button>' +
    '<button class="plr-b" data-pl="again" aria-label="Повторить реплику">↺</button></div>' +
    '<div class="plr-cnt">' + (S.idx + 1) + ' / ' + n + (S.repeat > 1 && S.playing ? ' · ещё ×' + S.reps : '') + '</div>';
}
function optsHTML(){
  var ab = S.abT ? 'A ' + S.abT.a.toFixed(1) + 'с – B ' + S.abT.b.toFixed(1) + 'с' : (S.ab ? 'A ' + (S.ab.a + 1) + ' – B ' + (S.ab.b + 1) : '');
  return '<div class="plr-row"><span>Скорость</span>' + RATES.map(function(r){ return '<button class="chip' + (S.rate === r ? ' on' : '') + '" data-pl="rate" data-v="' + r + '">×' + r + '</button>'; }).join('') + '</div>' +
    '<div class="plr-row"><button class="chip' + (S.repeat > 1 ? ' on' : '') + '" data-pl="repeat">🔁 Повтор ×' + S.repeat + '</button>' +
    '<button class="chip' + (S.shadow ? ' on' : '') + '" data-pl="shadow">🗣 Повторяю вслух</button>' +
    '<button class="chip' + ((S.ab && S.ab.a === S.idx && S.ab.b === S.idx) ? ' on' : '') + '" data-pl="loop1">⟳ Эту реплику</button></div>' +
    '<div class="plr-row"><button class="chip" data-pl="A">A</button><button class="chip" data-pl="B">B</button><button class="chip" data-pl="abclear">✕</button><span class="plr-ab">' + (ab ? 'Цикл ' + ab : 'A-B повтор: задайте начало и конец') + '</span></div>';
}
function listHTML(){
  return S.tr.segs.map(function(s, i){
    var inAB = S.ab && i >= S.ab.a && i <= S.ab.b;
    return '<li class="plr-seg' + (i === S.idx ? ' on' : '') + (inAB ? ' ab' : '') + '" data-pl="seg" data-i="' + i + '"><time>' + (S.tr.timed ? '' : '≈') + mmss(s.t0) + '</time><span><b>' + esc(s.jp) + '</b>' + (S.hideRu ? '' : '<small>' + esc(s.ru) + '</small>') + '</span></li>';
  }).join('');
}
function playerHTML(){
  var t = S.tr;
  var ticks = t.segs.map(function(s, i){ return '<i class="' + (i === S.idx ? 'on' : '') + '" style="left:' + (t.total ? (s.t0 / t.total * 100).toFixed(2) : 0) + '%"></i>'; }).join('');
  return '<div class="plr" data-keepaudio><div class="plr-head"><button class="btn sec sm" data-pl="close">← Подборки</button><h3>' + esc(t.title) + '</h3></div>' +
    '<div class="plr-note' + (S.engine === 'file' ? ' ok' : '') + '">' + esc(S.note) + '</div>' +
    '<div class="plr-now" id="plr-now">' + nowHTML() + '</div>' +
    '<div class="plr-gap" id="plr-gap" hidden><i></i><button class="btn sec sm" data-pl="gapskip">Готово →</button></div>' +
    '<div class="plr-bar" id="plr-bar" data-pl="bar"><b id="plr-fill"></b>' + ticks + '</div>' +
    '<div class="plr-time" id="plr-time"></div>' +
    '<div class="plr-ctl" id="plr-ctl">' + ctlHTML() + '</div><div class="plr-opts" id="plr-opts">' + optsHTML() + '</div>' +
    '<ol class="plr-list" id="plr-list">' + listHTML() + '</ol></div>';
}
function paint(){ if (!R) return; if (!S.built){ R.innerHTML = '<p class="muted">Загрузка…</p>'; return; } R.innerHTML = S.tr ? playerHTML() : homeHTML(); if (S.tr) tick(); }
/* точечное обновление (без перерисовки всей страницы): структура = true — ещё и список/текущая реплика */
function upd(struct){
  if (!R || !S.tr || !document.getElementById('plr-now')) return;
  var set = function(id, h){ var e = document.getElementById(id); if (e) e.innerHTML = h; };
  set('plr-now', nowHTML()); set('plr-ctl', ctlHTML()); set('plr-opts', optsHTML());
  var li = document.getElementById('plr-list');
  if (li){
    var rows = li.children;
    for (var i = 0; i < rows.length; i++){ rows[i].classList.toggle('on', i === S.idx); rows[i].classList.toggle('ab', !!(S.ab && i >= S.ab.a && i <= S.ab.b)); }
    var on = rows[S.idx]; if (on && on.scrollIntoView && S.playing){ try { on.scrollIntoView({block: 'nearest'}); } catch (e) {} }
  }
  var ticks = document.querySelectorAll('#plr-bar i'); for (var k = 0; k < ticks.length; k++) ticks[k].classList.toggle('on', k === S.idx);
  tick();
}
function curTime(){
  if (!S.tr) return 0;
  var s = seg() || {t0: 0, t1: 0};
  if (S.engine === 'file' && S.audio && S.playing) return S.audio.currentTime;
  var local = S.playing && !S.gap ? Math.min((s.t1 - s.t0), (Date.now() - S.segT) / 1000 * S.rate) : 0;
  return s.t0 + local;
}
var tickIv = 0;
function tick(){
  if (!R || !S.tr) return;
  if (S.playing && S.engine === 'tts' && H.gen && S.gen0 !== H.gen()){ pause(); return; }   // нажали что-то вне плеера — честно показываем паузу
  var t = curTime(), total = S.tr.total || 1;
  var f = document.getElementById('plr-fill'); if (f) f.style.width = Math.min(100, t / total * 100) + '%';
  var tm = document.getElementById('plr-time'); if (tm) tm.textContent = (S.tr.timed ? '' : '≈ ') + mmss(t) + ' / ' + mmss(total);
  var g = document.getElementById('plr-gap');
  if (g){
    if (S.gap){ g.hidden = false; var k = Math.min(1, (Date.now() - S.gap.t0) / S.gap.dur), bar = g.querySelector('i'); if (bar) bar.style.width = (k * 100) + '%'; }
    else g.hidden = true;
  }
}
function startTicker(){ clearInterval(tickIv); tickIv = setInterval(function(){ if (S.tr && S.playing) tick(); }, 200); }

function onClick(e){
  var el = e.target.closest ? e.target.closest('[data-pl]') : null; if (!el || !R.contains(el)) return;
  var a = el.getAttribute('data-pl');
  switch (a){
    case 'sit': S.sit = el.getAttribute('data-id'); savePrefs(); paint(); break;
    case 'open': openTrack(el.getAttribute('data-id')); break;
    case 'close': closeTrack(); break;
    case 'toggle': toggle(); break;
    case 'prev': step(-1); break;
    case 'next': step(1); break;
    case 'again': play(S.idx); break;
    case 'rate': setRate(parseFloat(el.getAttribute('data-v'))); break;
    case 'repeat': cycleRepeat(); break;
    case 'shadow': toggleShadow(); break;
    case 'loop1': loopThis(); break;
    case 'A': setA(); break;
    case 'B': setB(); break;
    case 'abclear': clearAB(); break;
    case 'gapskip': if (S.gapSkip) S.gapSkip(); break;
    case 'seg': play(parseInt(el.getAttribute('data-i'), 10)); break;
    case 'bar': var r = el.getBoundingClientRect(); seekBar((e.clientX - r.left) / Math.max(1, r.width)); break;
    case 'ru': S.hideRu = !S.hideRu; savePrefs(); paint(); break;
  }
}
/* горячие клавиши раздела; true — клавиша обработана */
function key(e){
  if (!S.tr){ return false; }
  var k = e.key;
  if (k === ' ' || e.code === 'Space'){ toggle(); return true; }
  if (k === 'ArrowRight'){ step(1); return true; }
  if (k === 'ArrowLeft'){ step(-1); return true; }
  if (k === 'r' || k === 'R'){ play(S.idx); return true; }
  if (k === 'l' || k === 'L'){ loopThis(); return true; }
  if (k === 's' || k === 'S'){ toggleShadow(); return true; }
  if (k === '[' ){ var i = RATES.indexOf(S.rate); setRate(RATES[Math.max(0, i - 1)]); return true; }
  if (k === ']' ){ var j = RATES.indexOf(S.rate); setRate(RATES[Math.min(RATES.length - 1, j + 1)]); return true; }
  if (k === 'Escape'){ closeTrack(); return true; }
  return false;
}
function render(root, hooks){
  H = hooks; load();
  if (R !== root){ R = root; }
  R.onclick = onClick;
  if (!S.built){ try { build(); } catch (e) { R.innerHTML = '<p class="muted">Не удалось собрать подборки.</p>'; return; } fetchManifest(); }
  startTicker(); paint();
}
window.Player = {render: render, stop: function(){ stopAll(); clearInterval(tickIv); clearTimeout(S.loadT); }, key: key, active: function(){ return !!S.tr; },
                 _state: S, _attach: attachManifest, _build: function(h){ H = h; build(); }};
})();
