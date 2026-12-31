(function(){
'use strict';

/* ============ Константы и встроенная база ============ */
var APP_BUILD = 'v20';
var CR = window.Course || null;   // course.js (необязателен: без него приложение работает по-старому)
var KEY = 'jpsrs.v1';
var VOCAB_VERSION = 3;
var BUILTIN_TAG = /^Genki [12] - (Intro|Lesson \d+)$/;
var MIN = 60000, HOUR = 3600000, DAY = 86400000;
var DEFAULT_TAG = 'Мои слова';
var WD = ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];

/* ============ Утилиты ============ */
function $(s, r){ return (r || document).querySelector(s); }
function esc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}
function uid(){ return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function shuffle(a){
  for (var i = a.length - 1; i > 0; i--){
    var j = Math.floor(Math.random() * (i + 1));
    var t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}
function pad2(n){ return ('0' + n).slice(-2); }
function dayKey(ts){ var d = new Date(ts); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function todayKey(){ return dayKey(Date.now()); }
function keyToDate(k){ var p = k.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
function addDays(k, n){ var d = keyToDate(k); d.setDate(d.getDate() + n); return dayKey(d.getTime()); }
function dayNum(k){ var p = k.split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / DAY); }
function prettyDate(k){
  try { return keyToDate(k).toLocaleDateString('ru-RU', {weekday: 'long', day: 'numeric', month: 'long'}); }
  catch (e) { return k; }
}
var toastQ = [], toastBusy = false;
function toast(msg){
  toastQ.push(msg);
  if (!toastBusy) nextToast();
}
function nextToast(){
  var t = $('#toast');
  if (!toastQ.length){ toastBusy = false; t.classList.remove('show'); return; }
  toastBusy = true;
  t.textContent = toastQ.shift();
  t.classList.add('show');
  setTimeout(nextToast, toastQ.length ? 1500 : 2400);
}
function fmt(ms){
  if (ms < HOUR) return Math.max(1, Math.round(ms / MIN)) + ' мин';
  if (ms < DAY) return Math.round(ms / HOUR) + ' ч';
  var d = ms / DAY;
  if (d < 30) return Math.round(d) + ' дн';
  if (d < 365) return Math.round(d / 30.4) + ' мес';
  return (d / 365).toFixed(1).replace(/\.0$/, '') + ' г';
}

/* ============ Данные ============ */
function mk(jp, reading, meaning, tag, id){
  return {
    id: id || uid(), jp: jp, reading: reading || '', meaning: meaning,
    tag: tag || DEFAULT_TAG,
    interval: 0, ease: 2.5, reps: 0, lapses: 0,
    nextReview: 0, last: 0, created: Date.now()
  };
}
function vocabCards(){
  return VOCAB.entries.map(function(e, i){ return mk(e[1], e[2], e[3], VOCAB.tags[e[0]], 'k' + (i + 1)); });
}
// Переход на словарь по индексу Genki 3-го издания: слова вне индекса без прогресса убираются,
// изученные сохраняются, остальные получают правильный урок.
function migrateVocab(o){
  var map = {};
  VOCAB.entries.forEach(function(e){ map[e[1] + '|' + e[2]] = VOCAB.tags[e[0]]; });
  var removed = 0, retag = 0, kept = [], bykey = {};
  o.cards.forEach(function(c){
    if (!BUILTIN_TAG.test(c.tag)){ kept.push(c); return; }
    var k = c.jp + '|' + c.reading;
    if (!(k in map)){
      if (!c.last){ removed++; return; }
      kept.push(c); return;
    }
    if (c.tag !== map[k]){ c.tag = map[k]; retag++; }
    var ex = bykey[k];
    if (ex){
      if ((c.last || 0) > (ex.last || 0)){ kept[kept.indexOf(ex)] = c; bykey[k] = c; }
      removed++; return;
    }
    bykey[k] = c; kept.push(c);
  });
  o.cards = kept;
  var added = addVocabTo(o.cards);
  return {added: added, removed: removed, retag: retag};
}
// Добавляет в массив cards недостающие слова встроенного словаря. Возвращает число добавленных.
function addVocabTo(cards){
  var keys = {}, ids = {}, added = 0;
  cards.forEach(function(c){ keys[c.jp + '|' + c.reading] = 1; ids[c.id] = 1; });
  vocabCards().forEach(function(c){
    if (keys[c.jp + '|' + c.reading] || ids[c.id]) return;
    cards.push(c); added++;
  });
  return added;
}
function defSettings(){
  return {reviewTag: '', cramTags: [], dailyGoal: 20, direction: 'jp', autoSpeak: false, sound: true, petals: true, lite: 'auto', newLimit: 0, quizCount: 10, ttsMode: 'auto', openAll: false, vib: true, calm: false, theme: 'sakura', swipes: true, portion: 20, course: null, smartQuiz: true};
}
function defPath(){
  return {cleared: {}, bossWon: 0, bossBest: 0, skipTo: 0, master: {}, masterTry: {}, story: {}, v2: false};
}
function defStats(){
  return {days: {}, xp: 0, streak: 0, best: 0, lastDay: '', freezes: 1, ach: {}, bestCombo: 0};
}
// «Кандзи» (схема v2): done — пройденные уровни, opened — открытые локации, scr — частично стёртые слои, lv — статистика попыток,
// run — незавершённый уровень, mode — карта/список. Версии v1 (этапы 1–2) и неполные данные достраиваются без потери прогресса.
function normKj(k){
  var o = (k && typeof k === 'object' && !Array.isArray(k)) ? k : {};
  ['done', 'opened', 'scr', 'lv'].forEach(function(f){ if (!o[f] || typeof o[f] !== 'object' || Array.isArray(o[f])) o[f] = {}; });
  Object.keys(o.done).forEach(function(key){
    var d = o.done[key];
    if (!d || typeof d !== 'object') o.done[key] = {ts: 0, best: 100, stars: 1, n: 1};      // старый формат «просто отмечено»
    else { if (typeof d.best !== 'number') d.best = 100; if (typeof d.stars !== 'number') d.stars = 1; }
  });
  Object.keys(o.scr).forEach(function(id){ var s = o.scr[id]; if (!s || typeof s.m !== 'string' || typeof s.p !== 'number' || o.opened[id]) delete o.scr[id]; });
  if (o.run && (typeof o.run !== 'object' || typeof o.run.key !== 'string' || !Array.isArray(o.run.res))) delete o.run;
  if (o.mode !== 'list' && o.mode !== 'map') delete o.mode;
  o.v = 2;
  return o;
}
function normState(o){
  if (!o || typeof o !== 'object' || !Array.isArray(o.cards)) o = {cards: vocabCards(), vocabVersion: VOCAB_VERSION};
  o.gram = (o.gram && typeof o.gram === 'object' && !Array.isArray(o.gram)) ? o.gram : {};
  if (!o.gram.done || typeof o.gram.done !== 'object') o.gram.done = {};
  o.gp = (o.gp && typeof o.gp === 'object' && !Array.isArray(o.gp)) ? o.gp : {done: {}, furi: 1};
  if (!o.gp.done || typeof o.gp.done !== 'object') o.gp.done = {};
  // «Кандзи»: {done: {ключ уровня: {ts, best, stars, n}}}. Старые сохранения без kj получают пустой.
  o.kj = normKj(o.kj);
  o.settings = Object.assign(defSettings(), o.settings || {});
  // «следовать курсу»: у тех, кто уже учил слова, поведение не меняем (off); у новых пользователей — мягкий режим
  if (o.settings.course == null) o.settings.course = o.cards.some(function(c){ return c && c.last; }) ? 'off' : 'soft';
  o.stats = Object.assign(defStats(), o.stats || {});
  if (!o.stats.days) o.stats.days = {};
  if (!o.stats.ach) o.stats.ach = {};
  o.path = Object.assign(defPath(), o.path || {});
  if (!o.path.cleared) o.path.cleared = {};
  // «надгробия» удалённых карточек (чтобы синхронизация не воскрешала удалённое); хранятся 120 дней
  if (!o.del || typeof o.del !== 'object' || Array.isArray(o.del)) o.del = {};
  var delLim = Date.now() - 120 * DAY; Object.keys(o.del).forEach(function(k){ if (!(o.del[k] > delLim)) delete o.del[k]; });
  o.migrated = null;
  if (o.vocabVersion !== VOCAB_VERSION){
    o.migrated = migrateVocab(o);
    o.vocabVersion = VOCAB_VERSION;
  }
  // подробные логи старше 90 дней не храним (счётчики остаются)
  var lim = dayNum(todayKey()) - 90;
  Object.keys(o.stats.days).forEach(function(k){
    var d = o.stats.days[k];
    if (dayNum(k) < lim){ d.log = []; d.intro = []; }
  });
  return o;
}
function load(){ return normState(Store.readLocal()); }
var state = load();
if (Store.wasCorrupt && Store.wasCorrupt()) setTimeout(function(){ toast('Сохранённые данные были повреждены: копия лежит в браузере под ключом jpsrs.v1_corrupt'); }, 1500);
var LITE = false, gLiteT = 0, MAPCV = true;
function payload(){
  return {cards: state.cards, del: state.del, settings: state.settings, stats: state.stats, path: state.path, gram: state.gram, gp: state.gp, kj: state.kj, vocabVersion: state.vocabVersion};
}
function save(){
  _cpC = null;
  if (!Store.save(payload())) toast('Не удалось сохранить: хранилище браузера недоступно');
}

function byId(id){
  for (var i = 0; i < state.cards.length; i++) if (state.cards[i].id === id) return state.cards[i];
  return null;
}
function allTags(){
  var seen = {}, out = [];
  state.cards.forEach(function(c){ if (!seen[c.tag]){ seen[c.tag] = 1; out.push(c.tag); } });
  out.sort(function(a, b){ return a.localeCompare(b, 'ru', {numeric: true}); });
  return out;
}
function isNew(c){ return !c.last; }

/* ============ Дни, цель, ударный режим ============ */
function getDay(k){
  var d = state.stats.days[k];
  if (!d){ d = state.stats.days[k] = {answered: 0, reviews: 0, ok: 0, fail: 0, xp: 0, goalDone: false, intro: [], log: []}; }
  return d;
}
function peekDay(k){
  return state.stats.days[k] || {answered: 0, reviews: 0, ok: 0, fail: 0, xp: 0, goalDone: false, intro: [], log: []};
}
// Проверка пропущенных дней: заморозки или сброс серии
function checkStreak(){
  var st = state.stats, t = todayKey();
  if (!st.lastDay || !st.streak) return;
  var gap = dayNum(t) - dayNum(st.lastDay) - 1;
  if (gap <= 0) return;
  // Без наказаний: пропущенные дни ничего не обнуляют. «Серия» — это дни практики, она просто ждёт возвращения.
  st.lastDay = addDays(t, -1);
  st.back = {day: t, gap: gap};
  save();
}
function completeGoal(tk){
  var st = state.stats;
  if (st.lastDay === tk) return;
  if (st.lastDay === addDays(tk, -1)) st.streak++; else st.streak = 1;
  st.lastDay = tk;
  if (st.streak > st.best) st.best = st.streak;
  if (st.streak % 7 === 0 && st.freezes < 3) st.freezes++;
}
function level(xp){ return 1 + Math.floor(Math.sqrt(xp / 50)); }
function lvlInfo(xp){
  var L = level(xp), a = 50 * (L - 1) * (L - 1), b = 50 * L * L;
  return {L: L, cur: xp - a, span: b - a, pct: Math.min(100, Math.round((xp - a) / (b - a) * 100))};
}
var TITLES = ['Новичок', 'Ученик', 'Знаток', 'Практик', 'Мастер', 'Сэнсэй', 'Легенда'];
function lvlTitle(L){ return TITLES[Math.min(TITLES.length - 1, Math.floor((L - 1) / 3))]; }

/* ============ Достижения ============ */
function snapshot(){
  var s = {total: state.cards.length, learned: 0, mature: 0, answered: 0, goalDays: 0, lesson: false};
  var tags = {};
  state.cards.forEach(function(c){
    var t = tags[c.tag] || (tags[c.tag] = {n: 0, seen: 0});
    t.n++;
    if (!isNew(c)){ s.learned++; t.seen++; }
    if (c.interval >= 21) s.mature++;
  });
  Object.keys(tags).forEach(function(k){ if (tags[k].n >= 10 && tags[k].seen === tags[k].n) s.lesson = true; });
  var days = state.stats.days;
  Object.keys(days).forEach(function(k){ s.answered += days[k].answered; if (days[k].goalDone) s.goalDays++; });
  var gp = state.gp || {}, gd = Object.keys(gp.done || {}), gs = gp.stars || {};
  s.gRules = gd.filter(function(k){ return !/-[sb]$/.test(k); }).length;
  s.gStories = gd.filter(function(k){ return /-s$/.test(k); }).length;
  s.gBosses = gd.filter(function(k){ return /-b$/.test(k); }).length;
  s.g3 = Object.keys(gs).filter(function(k){ return gs[k] >= 3; }).length;
  s.gListen = Object.keys(gp.listen || {}).length;
  s.lvls = Object.keys((state.path && state.path.cleared) || {}).length;
  s.vStories = Object.keys((state.path && state.path.story) || {}).length;
  s.night = state.stats.nightN || 0; s.early = state.stats.earlyN || 0;
  return s;
}
var ACH = [
  {id: 'first', ic: '👣', sc: 'dawn', tr: 'bronze', h: 'Рассвет пути', t: 'Первый шаг', d: 'Ответить на первую карточку', ok: function(s){ return s.answered >= 1; }},
  {id: 'a100', ic: '🥁', sc: 'dawn', tr: 'bronze', h: 'Барабан такт', t: 'Сотня ударов', d: '100 ответов на карточки', ok: function(s){ return s.answered >= 100; }},
  {id: 'a1000', ic: '🎴', sc: 'sakura', tr: 'silver', h: 'Колода ханафуда', t: 'Тысяча карт', d: '1000 ответов на карточки', ok: function(s){ return s.answered >= 1000; }},
  {id: 'a5000', ic: '🃏', sc: 'night', tr: 'gold', h: 'Тасующий судьбу', t: 'Мастер колоды', d: '5000 ответов на карточки', ok: function(s){ return s.answered >= 5000; }},
  {id: 'goal', ic: '🎯', sc: 'day', tr: 'silver', h: 'Меткий лучник', t: 'В яблочко', d: 'Выполнить цель дня', ok: function(s){ return s.goalDays >= 1; }},
  {id: 'goal7', ic: '🗓', sc: 'day', tr: 'gold', h: 'Семь побед', t: 'Неделя целей', d: 'Выполнить цель дня 7 раз', ok: function(s){ return s.goalDays >= 7; }},
  {id: 'goal30', ic: '📆', sc: 'aurora', tr: 'jade', h: 'Стальная воля', t: 'Месяц дисциплины', d: 'Выполнить цель дня 30 раз', ok: function(s){ return s.goalDays >= 30; }},
  {id: 'w50', ic: '🌱', sc: 'forest', tr: 'bronze', h: 'Росток знаний', t: 'Первые всходы', d: 'Изучить 50 слов', ok: function(s){ return s.learned >= 50; }},
  {id: 'w200', ic: '🎋', sc: 'forest', tr: 'silver', h: 'Шёпот бамбука', t: 'Бамбуковая роща', d: 'Изучить 200 слов', ok: function(s){ return s.learned >= 200; }},
  {id: 'w500', ic: '🌳', sc: 'forest', tr: 'gold', h: 'Древо мудрости', t: 'Кедр тысячи лет', d: 'Изучить 500 слов', ok: function(s){ return s.learned >= 500; }},
  {id: 'w1000', ic: '🏔', sc: 'snow', tr: 'gold', h: 'Взгляд с вершины', t: 'Покоритель хребта', d: 'Изучить 1000 слов', ok: function(s){ return s.learned >= 1000; }},
  {id: 'w1500', ic: '🗻', sc: 'dawn', tr: 'crimson', h: 'Хранитель Фудзи', t: 'Весь Genki', d: 'Изучить 1500 слов', ok: function(s){ return s.learned >= 1500; }},
  {id: 'w1700', ic: '📜', sc: 'temple', tr: 'crimson', h: 'Читающий свитки', t: 'Свиток до конца', d: 'Изучить 1700 слов', ok: function(s){ return s.learned >= 1700; }},
  {id: 'm50', ic: '🧠', sc: 'night', tr: 'silver', h: 'Дзен-разум', t: 'Долгая память', d: '50 слов с интервалом от 21 дня', ok: function(s){ return s.mature >= 50; }},
  {id: 'm300', ic: '💎', sc: 'aurora', tr: 'jade', h: 'Сад из алмазов', t: 'Алмазная память', d: '300 слов с интервалом от 21 дня', ok: function(s){ return s.mature >= 300; }},
  {id: 's3', ic: '🔥', sc: 'dusk', tr: 'bronze', h: 'Искра в ночи', t: 'Три дня подряд', d: 'Ударный режим 3 дня', ok: function(s){ return Math.max(state.stats.streak, state.stats.best) >= 3; }},
  {id: 's7', ic: '🏮', sc: 'dusk', tr: 'silver', h: 'Огни мацури', t: 'Неделя фонарей', d: 'Ударный режим 7 дней', ok: function(s){ return Math.max(state.stats.streak, state.stats.best) >= 7; }},
  {id: 's14', ic: '🎐', sc: 'sea', tr: 'jade', h: 'Звон фурина', t: 'Колокольчик ветра', d: 'Ударный режим 14 дней', ok: function(s){ return Math.max(state.stats.streak, state.stats.best) >= 14; }},
  {id: 's30', ic: '☄', sc: 'night', tr: 'gold', h: 'Небесный гость', t: 'Падающая звезда', d: 'Ударный режим 30 дней', ok: function(s){ return Math.max(state.stats.streak, state.stats.best) >= 30; }},
  {id: 's100', ic: '🌋', sc: 'volcano', tr: 'crimson', h: 'Дыхание Асо', t: 'Вулкан упорства', d: 'Ударный режим 100 дней', ok: function(s){ return Math.max(state.stats.streak, state.stats.best) >= 100; }},
  {id: 's365', ic: '🐲', sc: 'storm', tr: 'crimson', h: 'Небесный змей', t: 'Год дракона', d: 'Ударный режим 365 дней', ok: function(s){ return Math.max(state.stats.streak, state.stats.best) >= 365; }},
  {id: 'xp1k', ic: '⭐', sc: 'day', tr: 'silver', h: 'Звёздная пыль', t: 'Тысяча искр', d: 'Набрать 1000 XP', ok: function(s){ return state.stats.xp >= 1000; }},
  {id: 'xp10k', ic: '🌟', sc: 'aurora', tr: 'gold', h: 'Небесная река', t: 'Млечный путь', d: 'Набрать 10 000 XP', ok: function(s){ return state.stats.xp >= 10000; }},
  {id: 'xp50k', ic: '👑', sc: 'temple', tr: 'crimson', h: 'Император знаний', t: 'Корона Ямато', d: 'Набрать 50 000 XP', ok: function(s){ return state.stats.xp >= 50000; }},
  {id: 'combo20', ic: '⚡', sc: 'storm', tr: 'gold', h: 'Гнев Райдэна', t: 'Гром и молния', d: '20 верных ответов подряд', ok: function(s){ return state.stats.bestCombo >= 20; }},
  {id: 'combo50', ic: '🌪', sc: 'storm', tr: 'crimson', h: 'Око тайфуна', t: 'Вихрь без ошибок', d: '50 верных ответов подряд', ok: function(s){ return state.stats.bestCombo >= 50; }},
  {id: 'lesson', ic: '📘', sc: 'temple', tr: 'bronze', h: 'Последняя страница', t: 'Урок прочитан', d: 'Увидеть все слова урока (от 10 слов)', ok: function(s){ return s.lesson; }},
  {id: 'perfect', ic: '✨', sc: 'sakura', tr: 'gold', h: 'Чистый лист', t: 'Без единой ошибки', d: 'Сессия от 20 карточек без «Снова»', ok: null},
  {id: 'quiz100', ic: '🗡', sc: 'sakura', tr: 'jade', h: 'Меч без трещин', t: 'Безупречный тест', d: 'Тест от 10 вопросов без ошибок', ok: null},
  {id: 'night', ic: '🦉', sc: 'night', tr: 'silver', h: 'Хранитель полуночи', t: 'Ночная сова', d: '20 ответов глубокой ночью', ok: function(s){ return s.night >= 20; }},
  {id: 'early', ic: '🌅', sc: 'dawn', tr: 'silver', h: 'Встречающий солнце', t: 'Ранняя пташка', d: '20 ответов на рассвете (5–8 утра)', ok: function(s){ return s.early >= 20; }},
  {id: 'lv10', ic: '🧭', sc: 'sea', tr: 'bronze', h: 'Компас странника', t: 'Десять привалов', d: 'Пройти 10 уровней лексики', ok: function(s){ return s.lvls >= 10; }},
  {id: 'lv50', ic: '🗺', sc: 'sea', tr: 'gold', h: 'Картограф слов', t: 'Полсотни дорог', d: 'Пройти 50 уровней лексики', ok: function(s){ return s.lvls >= 50; }},
  {id: 'vst1', ic: '🖋', sc: 'forest', tr: 'bronze', h: 'Кисть писаря', t: 'Первая запись', d: 'Пройти историю на пути лексики', ok: function(s){ return s.vStories >= 1; }},
  {id: 'g1', ic: '⛩', sc: 'temple', tr: 'bronze', h: 'Врата правил', t: 'Первое правило', d: 'Пройти первое правило грамматики', ok: function(s){ return s.gRules >= 1; }},
  {id: 'g25', ic: '📖', sc: 'temple', tr: 'silver', h: 'Знаток частиц', t: 'Двадцать пять правил', d: 'Пройти 25 правил грамматики', ok: function(s){ return s.gRules >= 25; }},
  {id: 'g100', ic: '🎓', sc: 'dusk', tr: 'gold', h: 'Наставник частиц', t: 'Сэнсэй грамматики', d: 'Пройти 100 правил грамматики', ok: function(s){ return s.gRules >= 100; }},
  {id: 'g3s', ic: '🌠', sc: 'sakura', tr: 'gold', h: 'Три звезды ханами', t: 'Звёздный урок', d: 'Получить 3 звезды в 10 уроках', ok: function(s){ return s.g3 >= 10; }},
  {id: 'lis1', ic: '🎧', sc: 'night', tr: 'bronze', h: 'Чуткое ухо', t: 'Первая мелодия речи', d: 'Пройти первое аудирование', ok: function(s){ return s.gListen >= 1; }},
  {id: 'lis10', ic: '🔊', sc: 'sea', tr: 'silver', h: 'Слух ласточки', t: 'Десять голосов', d: 'Пройти 10 аудирований', ok: function(s){ return s.gListen >= 10; }},
  {id: 'lis40', ic: '🎼', sc: 'aurora', tr: 'gold', h: 'Абсолютный слух', t: 'Музыка японского', d: 'Пройти 40 аудирований', ok: function(s){ return s.gListen >= 40; }},
  {id: 'st1', ic: '📚', sc: 'forest', tr: 'bronze', h: 'У костра историй', t: 'Первый рассказ', d: 'Пройти первую историю главы', ok: function(s){ return s.gStories >= 1; }},
  {id: 'st8', ic: '🏯', sc: 'dusk', tr: 'silver', h: 'Хранитель преданий', t: 'Восемь историй', d: 'Пройти 8 историй глав', ok: function(s){ return s.gStories >= 8; }},
  {id: 'st23', ic: '🏵', sc: 'temple', tr: 'crimson', h: 'Летописец Японии', t: 'Все истории', d: 'Пройти истории всех 23 глав', ok: function(s){ return s.gStories >= 23; }},
  {id: 'ch1', ic: '🎌', sc: 'day', tr: 'bronze', h: 'Печать главы', t: 'Глава закрыта', d: 'Пройти обобщение первой главы', ok: function(s){ return s.gBosses >= 1; }},
  {id: 'ch12', ic: '🗾', sc: 'sea', tr: 'gold', h: 'Путь с севера на юг', t: 'Половина карты', d: 'Пройти обобщения 12 глав', ok: function(s){ return s.gBosses >= 12; }},
  {id: 'ch23', ic: '🏆', sc: 'aurora', tr: 'crimson', h: 'Конец дороги', t: 'Покоритель Японии', d: 'Пройти обобщения всех 23 глав', ok: function(s){ return s.gBosses >= 23; }},
  {id: 'half', ic: '🥋', sc: 'sea', tr: 'gold', h: 'Врата первого тома', t: 'Genki I пройден', d: 'Пройти все уровни глав 1–12 на карте', ok: function(s){ return pathPassedRange(1, 12); }},
  {id: 'full', ic: '🏯', sc: 'temple', tr: 'crimson', h: 'Хозяин замка', t: 'Genki II пройден', d: 'Пройти все уровни глав 13–23 на карте', ok: function(s){ return pathPassedRange(13, 23); }},
  {id: 'boss', ic: '👹', sc: 'volcano', tr: 'crimson', h: 'Гроза они', t: 'Победитель босса', d: 'Победить босса на карте', ok: function(s){ return !!state.path.bossWon; }}
];
var ASC = {
  dawn: ['#ff9a8b', '#ffd9a0', '#b4506b', '#7a3358', 'sun'], day: ['#4fb6ff', '#c7ecff', '#3f8f6b', '#2d6a52', 'sun'],
  dusk: ['#5b3aa8', '#ff8f6b', '#2b1f5c', '#1a1243', 'sun'], night: ['#0a1138', '#33448c', '#141a47', '#0b1030', 'stars'],
  sakura: ['#ffb3cf', '#ffe4ee', '#c75b8e', '#9c3f71', 'petal'], snow: ['#7fc4ee', '#eaf8ff', '#8fb2d6', '#5f86b5', 'snow'],
  sea: ['#0f8fa6', '#9ae6e0', '#0b5d7a', '#08445c', 'wave'], forest: ['#3aa65a', '#d4f5a8', '#1f6b3a', '#13492a', 'leaf'],
  volcano: ['#2a0a12', '#ff5a2a', '#3a1018', '#1f070c', 'ember'], temple: ['#b8232f', '#ffcc8a', '#6e1020', '#4a0a16', 'sun'],
  storm: ['#1d1f3f', '#6b6fb8', '#101230', '#080a20', 'bolt'], aurora: ['#0b2a4a', '#3be0b0', '#122b55', '#0a1a3a', 'aurora']
};
var ATR = {bronze: ['#f2b07a', '#a8602a'], silver: ['#f4f7fb', '#8e9bb0'], gold: ['#fff0a0', '#d4980f'], jade: ['#b6ffe0', '#1f9d73'], sakura: ['#ffd0e4', '#d6578d'], crimson: ['#ff9aa6', '#b3122e']};
function achArt(a){
  var s = ASC[a.sc] || ASC.dawn, t = ATR[a.tr] || ATR.bronze, id = 'aa' + a.id, d = '', k, P = [[28, 30], [48, 22], [90, 28], [70, 40], [34, 52], [96, 56], [58, 34]];
  var shape = 'M60 6L110 30V90Q110 120 60 136Q10 120 10 90V30Z';
  if (s[4] === 'sun') d = '<circle cx="84" cy="48" r="13" fill="#fff6c8" opacity=".92"/><circle cx="84" cy="48" r="20" fill="#fff6c8" opacity=".25"/>';
  else if (s[4] === 'stars'){ d = '<circle cx="84" cy="40" r="11" fill="#fdf6d0"/><circle cx="89" cy="37" r="10" fill="' + s[0] + '"/>'; for (k = 0; k < P.length; k++) d += '<circle cx="' + P[k][0] + '" cy="' + P[k][1] + '" r="' + (k % 2 ? 1.2 : 1.8) + '" fill="#fff"/>'; }
  else if (s[4] === 'petal'){ for (k = 0; k < P.length; k++) d += '<ellipse cx="' + P[k][0] + '" cy="' + (P[k][1] + 8) + '" rx="3.4" ry="2" fill="#fff" opacity=".85" transform="rotate(' + (k * 40) + ' ' + P[k][0] + ' ' + (P[k][1] + 8) + ')"/>'; }
  else if (s[4] === 'snow'){ for (k = 0; k < P.length; k++) d += '<circle cx="' + P[k][0] + '" cy="' + (P[k][1] + 6) + '" r="' + (k % 2 ? 1.6 : 2.4) + '" fill="#fff"/>'; }
  else if (s[4] === 'wave') d = '<path d="M10 96q12-8 25 0t25 0 25 0 25 0V140H10Z" fill="#7ee0ea" opacity=".55"/><path d="M10 106q12-8 25 0t25 0 25 0 25 0V140H10Z" fill="#0b6b8c" opacity=".6"/>';
  else if (s[4] === 'leaf'){ for (k = 0; k < 5; k++) d += '<ellipse cx="' + P[k][0] + '" cy="' + (P[k][1] + 10) + '" rx="5" ry="2.2" fill="#a6e86b" opacity=".8" transform="rotate(' + (k * 55 - 30) + ' ' + P[k][0] + ' ' + (P[k][1] + 10) + ')"/>'; }
  else if (s[4] === 'ember'){ for (k = 0; k < P.length; k++) d += '<circle cx="' + P[k][0] + '" cy="' + (P[k][1] + 24) + '" r="' + (k % 2 ? 1.3 : 2) + '" fill="#ffb347"/>'; }
  else if (s[4] === 'bolt') d = '<path d="M72 14l-14 28h12l-10 26 22-34H70z" fill="#fff3a0" opacity=".9"/>';
  else if (s[4] === 'aurora') d = '<path d="M10 40q25-26 50 0t50-6V70q-25 26-50 0t-50 6Z" fill="#7dffd0" opacity=".35"/><path d="M10 28q25-20 50 4t50-10" fill="none" stroke="#b3ffe6" stroke-width="3" opacity=".6"/>';
  return '<svg class="aart" viewBox="0 0 120 142" aria-hidden="true"><defs><clipPath id="c' + id + '"><path d="' + shape + '"/></clipPath><linearGradient id="s' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + s[0] + '"/><stop offset="1" stop-color="' + s[1] + '"/></linearGradient><linearGradient id="r' + id + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + t[0] + '"/><stop offset="1" stop-color="' + t[1] + '"/></linearGradient><filter id="f' + id + '" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="3" stdDeviation="2.5" flood-color="#000" flood-opacity=".5"/></filter></defs>' +
    '<g clip-path="url(#c' + id + ')"><rect width="120" height="142" fill="url(#s' + id + ')"/>' + d + '<path d="M0 122L30 80l20 24 26-40 44 58V142H0Z" fill="' + s[2] + '"/><path d="M0 134L40 100l22 20 24-30 34 44V142H0Z" fill="' + s[3] + '"/><ellipse cx="60" cy="70" rx="30" ry="30" fill="#fff" opacity=".13"/></g>' +
    '<path d="' + shape + '" fill="none" stroke="url(#r' + id + ')" stroke-width="7"/><path d="' + shape + '" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1.2" transform="translate(0 0) scale(.96) translate(2.5 3)"/>' +
    '<text class="aem" x="60" y="84" text-anchor="middle" font-size="44" filter="url(#f' + id + ')">' + a.ic + '</text>' +
    '<circle cx="60" cy="8" r="6" fill="url(#r' + id + ')" stroke="#fff" stroke-opacity=".6"/></svg>';
}
var achQ = [], achBusy = false;
function achPop(a, delay){
  achQ.push({a: a, w: delay || 0});
  if (!achBusy) achNext();
}
function achNext(){
  var q = achQ.shift(), el = document.getElementById('achpop');
  if (!q){ achBusy = false; if (el) el.classList.remove('show'); return; }
  achBusy = true;
  if (!el){ el = document.createElement('div'); el.id = 'achpop'; document.body.appendChild(el); }
  setTimeout(function(){
    el.innerHTML = '<div class="apart">' + achArt(q.a) + '</div><div class="aptx"><small>Новое достижение</small><b>' + esc(q.a.t) + '</b><span>' + esc(q.a.h) + '</span></div>';
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    sfx('ach'); try { if (typeof confetti === 'function') confetti(50); } catch (e) {}
    setTimeout(achNext, 3600);
  }, q.w);
}
function achCheckNow(delay){
  var list = checkAch();
  if (list.length){ save(); list.forEach(function(a, i){ achPop(a, i === 0 ? (delay || 0) : 0); }); }
}
function unlock(id){
  if (state.stats.ach[id]) return null;
  for (var i = 0; i < ACH.length; i++) if (ACH[i].id === id){ state.stats.ach[id] = Date.now(); return ACH[i]; }
  return null;
}
function checkAch(){
  var s = snapshot(), out = [];
  ACH.forEach(function(a){
    if (a.ok && !state.stats.ach[a.id] && a.ok(s)){ state.stats.ach[a.id] = Date.now(); out.push(a); }
  });
  return out;
}

/* ============ Звук, озвучка, эффекты ============ */
var actx = null, mbus = null, lastSfx = {}, userTouched = false;
document.addEventListener('pointerdown', function(){ userTouched = true; }, {capture: true, passive: true});
function audio(){
  if (!actx){
    actx = new (window.AudioContext || window.webkitAudioContext)();
    var comp = actx.createDynamicsCompressor(), master = actx.createGain(), dl = actx.createDelay(0.5), fb = actx.createGain(), wet = actx.createGain();
    master.gain.value = 0.9; dl.delayTime.value = 0.13; fb.gain.value = 0.28; wet.gain.value = 0.2;
    master.connect(comp); comp.connect(actx.destination);
    master.connect(dl); dl.connect(fb); fb.connect(dl); dl.connect(wet); wet.connect(comp);
    mbus = master;
  }
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
function tone(freq, start, dur, type, vol, o){
  o = o || {};
  var t0 = actx.currentTime + start, osc = actx.createOscillator(), g = actx.createGain(), f;
  osc.type = type || 'sine'; osc.frequency.setValueAtTime(freq, t0);
  if (o.slide) osc.frequency.exponentialRampToValueAtTime(o.slide, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol || 0.15, t0 + (o.atk || 0.012));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  if (o.lp){ f = actx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; osc.connect(f); f.connect(g); } else osc.connect(g);
  g.connect(mbus || actx.destination);
  osc.start(t0); osc.stop(t0 + dur + 0.05);
}
function pluck(f, s, d, v){ d = d || 0.35; v = v || 0.14; tone(f, s, d, 'triangle', v, {lp: 3200, atk: 0.006}); tone(f * 2, s, d * 0.5, 'sine', v * 0.35, {atk: 0.004}); }
function bell(f, s, d, v){ d = d || 0.8; v = v || 0.1; tone(f, s, d, 'sine', v, {atk: 0.008}); tone(f * 2.76, s, d * 0.45, 'sine', v * 0.25, {atk: 0.004}); tone(f * 5.4, s, d * 0.2, 'sine', v * 0.1, {atk: 0.004}); }
function whoosh(s, d, v, f0, f1){
  var n = Math.floor(actx.sampleRate * d), buf = actx.createBuffer(1, n, actx.sampleRate), data = buf.getChannelData(0), i;
  for (i = 0; i < n; i++) data[i] = Math.random() * 2 - 1;
  var src = actx.createBufferSource(), bp = actx.createBiquadFilter(), g = actx.createGain(), t0 = actx.currentTime + s;
  src.buffer = buf; bp.type = 'bandpass'; bp.Q.value = 1.1;
  bp.frequency.setValueAtTime(f0, t0); bp.frequency.exponentialRampToValueAtTime(f1, t0 + d);
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(v, t0 + d * 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  src.connect(bp); bp.connect(g); g.connect(mbus || actx.destination); src.start(t0);
}
// гамма «ё»: D E G A B — мягкая японская пентатоника
var PEN = [587.3, 659.3, 784, 880, 987.8, 1174.7, 1318.5, 1568, 1760, 1975.5];
var BUZZ = {ok: [12], bad: [30, 50, 30], tap: [6], nav: [9], open: [14], close: [8], page: [5], lock: [22, 40, 22], unlock: [14, 30, 24], ach: [20, 40, 20, 40, 70], goal: [20, 30, 20, 30, 80], level: [20, 30, 20, 30, 80], star: [12]};
function buzz(kind){
  if (state.settings.vib === false || !userTouched) return;
  try { if (navigator.vibrate && BUZZ[kind]) navigator.vibrate(BUZZ[kind]); } catch (e) {}
}
var sfxStamp = 0;
function sfx(kind, arg){
  sfxStamp = performance.now();
  var now = Date.now();
  if ((kind === 'open' || kind === 'close' || kind === 'nav' || kind === 'page') && lastSfx[kind] && now - lastSfx[kind] < 140) return;
  lastSfx[kind] = now;
  buzz(kind);
  if (!state.settings.sound || !userTouched) return;
  try {
    audio();
    if (kind === 'ok'){ pluck(PEN[2], 0, 0.3, 0.13); pluck(PEN[5], 0.08, 0.4, 0.13); }
    else if (kind === 'bad'){ tone(196, 0, 0.28, 'triangle', 0.16, {slide: 140, lp: 700}); }
    else if (kind === 'tap'){ pluck(PEN[4], 0, 0.12, 0.07); }
    else if (kind === 'nav'){ whoosh(0, 0.2, 0.05, 500, 1800); pluck(PEN[1], 0.05, 0.25, 0.07); pluck(PEN[3], 0.12, 0.3, 0.06); }
    else if (kind === 'open'){ whoosh(0, 0.3, 0.06, 300, 2400); bell(PEN[5], 0.1, 0.8, 0.06); bell(PEN[7], 0.18, 0.8, 0.04); }
    else if (kind === 'close'){ whoosh(0, 0.22, 0.045, 2000, 350); pluck(PEN[2], 0, 0.15, 0.07); pluck(PEN[0], 0.08, 0.22, 0.06); }
    else if (kind === 'page'){ whoosh(0, 0.16, 0.03, 900, 2200); }
    else if (kind === 'lock'){ tone(170, 0, 0.1, 'square', 0.05, {lp: 500}); tone(140, 0.11, 0.14, 'square', 0.05, {lp: 450}); }
    else if (kind === 'unlock'){ [0, 2, 3, 5, 7].forEach(function(k, i){ bell(PEN[k], i * 0.08, 0.9, 0.07); }); whoosh(0, 0.4, 0.05, 400, 3000); }
    else if (kind === 'star'){ bell(PEN[Math.min(9, 3 + (arg || 0))], 0, 1, 0.1); }
    else if (kind === 'level'){ [2, 3, 5, 7].forEach(function(k, i){ pluck(PEN[k], i * 0.1, 0.45, 0.12); }); bell(PEN[8], 0.45, 1.2, 0.07); }
    else if (kind === 'goal'){ [0, 2, 3, 5, 7, 8].forEach(function(k, i){ pluck(PEN[k], i * 0.09, 0.5, 0.12); }); bell(PEN[8], 0.55, 1.4, 0.08); }
    else if (kind === 'ach'){ [2, 3, 5, 7, 9].forEach(function(k, i){ bell(PEN[k], i * 0.1, 1.2, 0.08); }); pluck(PEN[0], 0, 0.8, 0.1); whoosh(0.05, 0.5, 0.05, 500, 3500); }
  } catch (e) {}
}
// мягкие звуки для любых окон: следим за классом open
try {
  new MutationObserver(function(list){
    list.forEach(function(m){
      var t = m.target;
      if (!t.classList || !(t.classList.contains('modal') || t.id === 'gpov' || t.id === 'mstov')) return;
      var was = /(^|\s)open(\s|$)/.test(m.oldValue || ''), nowO = t.classList.contains('open');
      if (!was && nowO) sfx('open'); else if (was && !nowO) sfx('close');
    });
  }).observe(document.body, {subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true});
} catch (e) {}
// звук нажатия на ЛЮБОЙ кнопке, вкладке, карточке, переключателе — если обработчик сам не сыграл звук
document.addEventListener('click', function(e){
  var t = e.target, el = t && t.closest ? t.closest('button,[data-act],[data-view],a[href],summary,select,label,input[type=checkbox],input[type=radio],[role=button],.gopt,.opt,.gchip,.gbub,.gnw,.node,.pbanner,.gsat,.gmain') : null;
  if (!el || el.disabled) return;
  var t0 = performance.now();
  setTimeout(function(){ if (sfxStamp < t0) sfx('tap'); }, 0);
}, true);
var ttsVoices = [], ttsUtt = null, ttsAudio = null, gSeq = 0;
function loadVoices(){
  try { ttsVoices = window.speechSynthesis.getVoices() || []; } catch (e) { ttsVoices = []; }
}
if ('speechSynthesis' in window){
  loadVoices();
  try { window.speechSynthesis.addEventListener('voiceschanged', loadVoices); }
  catch (e) { try { window.speechSynthesis.onvoiceschanged = loadVoices; } catch (e2) {} }
}
function jaVoice(){
  var best = null;
  for (var i = 0; i < ttsVoices.length; i++){
    var v = ttsVoices[i];
    if (/^ja([-_]|$)/i.test(v.lang || '')){
      if (!best) best = v;
      if (/google|kyoko|nanami|haruka|o-ren|otoya/i.test(v.name || '')){ best = v; break; }
    }
  }
  return best;
}
function hasSynth(){ return 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'; }
function ttsText(c){
  var t = String(c.reading || c.jp || '').split('/')[0].replace(/[～〜（）()…\.＋]/g, '').trim();
  if (!t) t = String(c.jp || '').replace(/[～〜（）()…\.＋]/g, '').trim();
  return t;
}
function ttsFailMsg(){
  toast('Не удалось озвучить. Установите японский голос в системе (Настройки → Язык и речь) или включите онлайн-озвучку в «Данные → Настройки».');
}
function speakSystem(text, onFail){
  var ss = window.speechSynthesis, done = false, started = false, tok = ++gSeq;
  function fail(){
    if (done || tok !== gSeq) return; done = true;
    try { ss.cancel(); } catch (e) {}
    if (onFail) onFail();
  }
  try {
    var u = new SpeechSynthesisUtterance(text);
    u.lang = 'ja-JP'; u.rate = 0.9; u.volume = 1;
    var v = jaVoice(); if (v) u.voice = v;
    u.onstart = function(){ started = true; };
    u.onerror = function(ev){ if (ev && (ev.error === 'canceled' || ev.error === 'interrupted')) return; fail(); };
    ttsUtt = u; // держим ссылку, иначе Chrome может сборщиком мусора оборвать озвучку
    try { ss.cancel(); } catch (e) {}
    // запуск только если за 60 мс никто не начал другую озвучку: иначе фразы вставали в очередь и читались подряд
    setTimeout(function(){ if (tok !== gSeq) return; try { ss.resume(); } catch (e) {} try { ss.speak(u); } catch (e) { fail(); } }, 60);
    setTimeout(function(){ if (!started && !done && tok === gSeq) fail(); }, 2400);
  } catch (e) { fail(); }
}
function speakOnline(text, onFail){
  var tok = ++gSeq;
  try {
    if (ttsAudio){ try { ttsAudio.pause(); } catch (e) {} }
    var a = new Audio('https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=ja&q=' + encodeURIComponent(text));
    ttsAudio = a;
    a.onerror = function(){ if (tok === gSeq && onFail) onFail(); };
    var p = a.play();
    if (p && p.catch) p.catch(function(){ if (tok === gSeq && onFail) onFail(); });
  } catch (e) { if (onFail) onFail(); }
}
// режимы: auto — системный голос, при неудаче онлайн; system — только системный; online — только онлайн
function speak(text, keep, noWord){
  text = String(text || '').trim();
  if (!text) return;
  if (!keep) gListenStop(); // любая новая озвучка сначала гасит прежнюю (и цепочки историй)
  if (!noWord){ var wu = gWordUrl(text); if (wu){ gSpeakClip(wu, text, 1, null, null, function(){ speak(text, true, true); }); return; } }
  var mode = state.settings.ttsMode || 'auto';
  if (mode === 'online'){ speakOnline(text, ttsFailMsg); return; }
  if (!hasSynth()){
    if (mode === 'system') ttsFailMsg(); else speakOnline(text, ttsFailMsg);
    return;
  }
  if (mode === 'system'){ speakSystem(text, ttsFailMsg); return; }
  if (ttsVoices.length && !jaVoice()){
    speakOnline(text, function(){ speakSystem(text, ttsFailMsg); });
    return;
  }
  speakSystem(text, function(){ speakOnline(text, ttsFailMsg); });
}
function speakCard(c){ if (c) speak(ttsText(c)); }
function ttsStatusText(){
  loadVoices();
  var v = jaVoice();
  var modes = {auto: 'авто', system: 'системный', online: 'онлайн'};
  return 'Режим: ' + (modes[state.settings.ttsMode] || 'авто') + '. Синтез речи в браузере: ' + (hasSynth() ? 'есть' : 'нет') +
    '. Голосов: ' + ttsVoices.length + ', японский: ' + (v ? v.name : 'не найден') + '.';
}
function popXP(n){
  var el = document.createElement('div');
  el.className = 'xppop'; el.textContent = '+' + n + ' XP';
  document.body.appendChild(el);
  setTimeout(function(){ if (el.parentNode) el.parentNode.removeChild(el); }, 1000);
}
var confettiOn = false;
function confetti(n){
  var cv = $('#confetti'); if (!cv) return;
  var ctx = cv.getContext('2d'); if (!ctx) return;
  cv.width = window.innerWidth; cv.height = window.innerHeight;
  var cols = ['#ff9f2e', '#7c9cff', '#5bc489', '#ffd166', '#ef6b6b', '#5aa9e6'];
  var ps = [];
  for (var i = 0; i < n; i++){
    ps.push({x: Math.random() * cv.width, y: -20 - Math.random() * cv.height * 0.4, vx: (Math.random() - 0.5) * 4,
      vy: 2 + Math.random() * 4, s: 5 + Math.random() * 6, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3,
      c: cols[Math.floor(Math.random() * cols.length)]});
  }
  var start = Date.now();
  if (confettiOn) return;
  confettiOn = true;
  (function frame(){
    ctx.clearRect(0, 0, cv.width, cv.height);
    var alive = false;
    ps.forEach(function(p){
      p.x += p.vx; p.y += p.vy; p.vy += 0.05; p.r += p.vr;
      if (p.y < cv.height + 20) alive = true;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
      ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore();
    });
    if (alive && Date.now() - start < 4500) requestAnimationFrame(frame);
    else { ctx.clearRect(0, 0, cv.width, cv.height); confettiOn = false; }
  })();
}

/* ============ SRS (SM-2-подобный) ============ */
function calc(c, g, now){
  now = now || Date.now();
  var ease = c.ease || 2.5, interval = c.interval || 0, reps = c.reps || 0, lapses = c.lapses || 0, days;
  if (g === 0){
    return {interval: 0, ease: Math.max(1.3, ease - 0.2), reps: 0, lapses: lapses + 1, due: now + MIN};
  }
  if (reps === 0){
    days = [0, 0.5, 1, 4][g];
  } else if (reps === 1){
    days = [0, Math.max(1, Math.round(interval * 1.2)), 6, 8][g];
  } else {
    var h = Math.max(1, Math.round(interval * 1.2));
    var gd = Math.max(h + 1, Math.round(interval * ease));
    var ed = Math.max(gd + 1, Math.round(interval * ease * 1.4));
    days = [0, h, gd, ed][g];
  }
  var ne = ease;
  if (g === 1) ne = Math.max(1.3, ease - 0.15);
  if (g === 3) ne = Math.min(4, ease + 0.15);
  return {interval: days, ease: ne, reps: reps + 1, lapses: lapses, due: now + days * DAY};
}
function newLeft(){
  var lim = state.settings.newLimit;
  if (!lim || lim < 1) return Infinity;
  return Math.max(0, lim - peekDay(todayKey()).intro.length);
}
function tagMatch(c, t){
  if (!t || (Array.isArray(t) && !t.length)) return true;
  if (t.ids) return !!t.ids[c.id];
  return Array.isArray(t) ? t.indexOf(c.tag) >= 0 : c.tag === t;
}
var _cpC = null, _cpBusy = false;
/* сколько уроков «освоено»: глава грамматики пройдена (босс/обобщение) или глава пути лексики пройдена */
function courseProgress(){
  if (_cpC !== null) return _cpC;
  if (_cpBusy) return 0;
  _cpBusy = true;
  var g = 0, l = 0, gd = (state.gp && state.gp.done) || {}, c;
  for (c = 0; c < 23; c++) if (gd[c + '-b']) g = c + 1;
  try { var ch = pathInfo().chapters; for (c = 0; c < ch.length; c++) if (ch[c].all) l = c + 1; } catch (e) {}
  _cpBusy = false;
  return (_cpC = Math.max(g, l));
}
function courseMode(){ return CR ? (state.settings.course || 'off') : 'off'; }
function dueList(tag){
  var now = Date.now(), idx = {};
  state.cards.forEach(function(c, i){ idx[c.id] = i; });
  var list = state.cards.filter(function(c){
    return tagMatch(c, tag) && c.nextReview <= now;
  });
  list.sort(function(a, b){
    var na = isNew(a) ? 1 : 0, nb = isNew(b) ? 1 : 0;
    if (na !== nb) return na - nb;
    if (na) return idx[a.id] - idx[b.id];
    return a.nextReview - b.nextReview;
  });
  var cm = courseMode();
  if (cm !== 'off') return CR.order(list, {limit: CR.limit(courseProgress(), cm), newLeft: newLeft()});
  var left = newLeft();
  if (left === Infinity) return list;
  return list.filter(function(c){ if (!isNew(c)) return true; if (left > 0){ left--; return true; } return false; });
}

/* ============ Учёт ответов ============ */
function newSess(){ return {answered: 0, ok: 0, xp: 0, combo: 0, best: 0, start: Date.now(), missed: []}; }
var XPG = [2, 5, 10, 12];
function xpFor(mode, g, wasNew){
  if (mode === 2) return g > 0 ? 8 : 1;
  var x = XPG[g];
  if (wasNew && g > 0) x += 5;
  if (mode === 1) x = Math.max(1, Math.round(x / 2));
  return x;
}
// mode: 0 - повторение SRS, 1 - практика, 2 - тест
function record(c, g, mode, wasNew, sess){
  var st = state.stats, tk = todayKey(), d = getDay(tk), lvBefore = level(st.xp), msgs = [];
  d.answered++;
  var _hr = new Date().getHours(); if (_hr >= 23 || _hr < 5) st.nightN = (st.nightN || 0) + 1; else if (_hr >= 5 && _hr < 8) st.earlyN = (st.earlyN || 0) + 1;
  if (mode === 0){
    d.reviews++;
    if (!wasNew){ if (g > 0) d.ok++; else d.fail++; }
    if (wasNew && d.intro.indexOf(c.id) < 0) d.intro.push(c.id);
  }
  d.log.push([c.id, g, Date.now(), mode]);
  var xp = xpFor(mode, g, wasNew);
  if (g > 0){
    sess.combo++;
    if (sess.combo > st.bestCombo) st.bestCombo = sess.combo;
    if (sess.combo > sess.best) sess.best = sess.combo;
    if (sess.combo % 5 === 0){ xp += 10; msgs.push('🔥 Комбо ×' + sess.combo + '! +10 XP'); }
  } else sess.combo = 0;
  d.xp += xp; st.xp += xp; sess.xp += xp; sess.answered++;
  if (g > 0) sess.ok++;
  var res = {xp: xp, msgs: msgs, levelUp: level(st.xp) > lvBefore, goal: false, ach: []};
  if (!d.goalDone && d.answered >= state.settings.dailyGoal){
    d.goalDone = true; completeGoal(tk); res.goal = true;
  }
  res.ach = checkAch();
  return res;
}
function afterRecord(res, good){
  popXP(res.xp);
  sfx(good ? 'ok' : 'bad');
  res.msgs.forEach(function(m){ toast(m); });
  if (res.levelUp){ toast('⭐ Новый уровень: ' + level(state.stats.xp) + ' — ' + lvlTitle(level(state.stats.xp))); setTimeout(function(){ sfx('level'); }, 250); }
  res.ach.forEach(function(a){ achPop(a); });
  if (res.ach.length || res.levelUp) confetti(70);
  if (res.goal) setTimeout(celebrateGoal, 400);
}
function celebrateGoal(){
  var st = state.stats, d = peekDay(todayKey());
  sfx('goal'); confetti(170);
  var extra = (st.streak % 7 === 0 && st.freezes <= 3) ? '<p class="small" style="color:var(--easy)">🔥 Уже ' + st.streak + ' дней практики — отличный ритм!</p>' : '';
  $('#celBox').innerHTML =
    '<div class="big">🎯</div><h2>Цель дня выполнена!</h2>' +
    '<div class="st">🔥 ' + st.streak + ' ' + plural(st.streak, 'день', 'дня', 'дней') + ' подряд</div>' +
    '<p class="muted">Сегодня: ' + d.answered + ' ' + plural(d.answered, 'ответ', 'ответа', 'ответов') + ', +' + d.xp + ' XP</p>' + extra +
    '<div class="row-f" style="justify-content:center;margin-top:14px"><button class="btn fire big" data-act="closeCel">Продолжить</button></div>';
  $('#celebrate').classList.add('open');
}
function plural(n, a, b, c){
  n = Math.abs(n) % 100; var m = n % 10;
  if (n > 10 && n < 20) return c;
  if (m > 1 && m < 5) return b;
  if (m === 1) return a;
  return c;
}
function endSession(sess){
  if (!sess || sess.ended) return;
  sess.ended = true;
  if (sess.answered >= 20 && sess.ok === sess.answered){
    var a = unlock('perfect');
    if (a){ achPop(a); confetti(90); save(); }
  }
}

function gvar(r){ return [[r[2], r[3], r[4], r[5]]].concat(r[6] || []).map(function(v){ return [r[0], r[1], v[0], v[1], v[2], v[3] || r[5]]; }); }
function gKey(c){ return GKX[GKEY[c]] && BGI[GKX[GKEY[c]]] ? GKX[GKEY[c]] : GIMG[GKEY[c]]; }
var GIMG = {hanami:"hanami",school:"school",metro:"metro",shinkansen:"shinkansen",torii:"torii",matsuri:"matsuri",neko:"neko",bamboo:"bamboo",dojo:"dojo",castle:"castle",ninja:"ninja",fuji:"fuji",yokai:"yokai"};
var SCN_IMG = {day:"palm",pagoda:"fujipagoda",crossroads:"okinawa2",city:"naha",bow:"office",coins:"officework",plane:"sunsetclouds",stars:"bluenight",seasons:"animecoast",sunset:"fujistreet",boss:"skyline",torii:"torii",lantern:"lantern",matsuri:"festival",castle:"castle",train:"shinkansen",sakura:"hanami",dojo:"dojo",fuji:"fuji",spooky:"mist"};
var GT = [["Манга-кафе","📚",335,"petal"],["Аниме-студия","🎬",265,"star"],["Метро Токио","🚇",200,"none"],["Neo-Tokyo 2077","🌃",290,"neon"],["Снежный Хоккайдо","⛄",195,"snow"],["Онсэн в горах","♨",20,"steam"],["Додзё карате","🥋",10,"none"],["Рамен-ятай","🍜",30,"steam"],["Замок самурая","🏯",350,"none"],["Аркада 90-х","🕹",300,"neon"],["Ханами","🌸",330,"petal"],["Нэко-кафе","🐱",40,"star"],["Ночной мацури","🏮",15,"star"],["Школьный фестиваль","🎪",170,"none"],["Бамбуковый лес","🎋",140,"petal"],["Синкансэн","🚄",215,"none"],["Мир ёкаев","👻",270,"star"],["Деревня ниндзя","🥷",230,"none"],["Офис сарариман","💼",210,"neon"],["Чайная церемония","🍵",100,"steam"],["Окинава и море","🌊",185,"none"],["Космо-мех","🤖",250,"neon"],["Фудзи на рассвете","🗻",345,"snow"]];
var GW = 7000, GH = 6600, GSH = ['circle','hex','star','diamond'], gpan = {x: 0, y: 0}, gq = null, gnf = false, gMoved = false;
var GN = []; GR.forEach(function(rs, i){ rs.forEach(function(r, j){ GN.push({id: i + '-' + j, c: i, r: j, t: 'r', k: j}); }); GN.push({id: i + '-s', c: i, t: 's', k: rs.length}); GN.push({id: i + '-b', c: i, t: 'b', k: rs.length + 1}); });
function gnTitle(n){ return n.t === 'b' ? 'Обобщение главы' : (n.t === 's' ? 'История: ' + GSTORIES[n.c].t : GR[n.c][n.r][0]); }
var GOFF = [[-185, 55], [-65, -70], [65, 55], [185, -45]];
function gpS(){ if (!state.gp) state.gp = {done: {}, furi: 1}; if (!state.gp.done) state.gp.done = {}; return state.gp; }
function gsh(a){ return a.map(function(x){ return [Math.random(), x]; }).sort(function(p, q){ return p[0] - q[0]; }).map(function(p){ return p[1]; }); }
function gtk(s){ return s.split(' ').map(function(t){ return t.split(':'); }); }
function ghira(x){ return x.replace(/[\u30A1-\u30F6]/g, function(c){ return String.fromCharCode(c.charCodeAt(0) - 0x60); }); }
function grb(t){ return (t[1] && gpS().furi && !gnf) ? '<ruby>' + t[0] + '<rt>' + ghira(t[1]) + '</rt></ruby>' : t[0]; }
function gsent(s){ return gtk(s).map(grb).join(''); }
/* метаданные слов (data-vocab-meta.js): бейдж части речи и пример на обороте карточки */
function vmeta(c){ return (window.VOCAB_META && c && VOCAB_META[c.jp + '|' + c.reading]) || null; }
function posCls(p){ return /^гл/.test(p) ? 'v' : (/прил/.test(p) ? 'a' : (/^сущ|^мест/.test(p) ? 'n' : 'o')); }
function vsent(s){ try { return gsent(s); } catch (e) { return esc(s.split(' ').map(function(t){ return t.split(':')[0]; }).join('')); } }
function vexReveal(){   // липкая панель оценок не должна закрывать пример: при необходимости чуть прокручиваем
  var v = document.querySelector('.vex'), bar = document.querySelector('.actions'); if (!v || !bar) return;
  var d = v.getBoundingClientRect().bottom - bar.getBoundingClientRect().top + 12;
  if (d > 0) window.scrollBy({top: d, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth'});
}
function vmetaHTML(c){
  var m = vmeta(c); if (!m) return '';
  return (m.pos ? '<div class="posrow"><span class="pos pos-' + posCls(m.pos) + '">' + esc(m.pos) + '</span></div>' : '') +
    (m.exJp ? '<div class="vex"><div class="vex-jp">' + vsent(m.exJp) + '</div>' + (m.exRu ? '<div class="vex-ru">' + esc(m.exRu) + '</div>' : '') + '</div>' : '');
}
var GCW = 1250, GCH = 580;

var GORD = [10, 7, 2, 19, 4, 5, 6, 11, 8, 12, 13, 14, 15, 23, 16, 17, 0, 9, 18, 1, 3, 20, 22];
GT.push(['Врата Инари', '⛩️', 8, 'star']); GSK.push('chamfer');
GT = GORD.map(function(i){ return GT[i]; }); GSK = GORD.map(function(i){ return GSK[i]; });
var GKEY = ['hanami', 'ramen', 'metro', 'tea', 'snow', 'onsen', 'dojo', 'neko', 'castle', 'matsuri', 'school', 'bamboo', 'shinkansen', 'torii', 'yokai', 'ninja', 'manga', 'arcade', 'office', 'anime', 'neon', 'okinawa', 'fuji'];
GSK[GKEY.indexOf('shinkansen')] = 'capsule'; GSK[GKEY.indexOf('ninja')] = 'chamfer';
var GPERM = [4,1,9,0,6,10,5,16,17,19,20,18,2,22,12,15,3,13,11,7,8,14,21]; GT = GPERM.map(function(i){ return GT[i]; }); GSK = GPERM.map(function(i){ return GSK[i]; }); GKEY = GPERM.map(function(i){ return GKEY[i]; });
var GEMOK = {hanami: '🌸🍡🍵🧺🎑🐦', ramen: '🍜🥢🏮🍥🥟🍶', metro: '🚇🚉🎫🗺️🚦🕘', tea: '🍵🍡🎍🪭🏺🌿', snow: '⛄❄️🎿🌲🦌🧣', onsen: '♨️🍶🐒🍁🧖🪨', dojo: '🥋🥊🏆🎌🔔💪', neko: '🐱🐾🐟🧶🥛😸', castle: '🏯⚔️🛡️🏹🎎🌕', matsuri: '🏮🎆🍧🎏🥁🎐', school: '🎪🎈🎒🎤🏫📣', bamboo: '🎋🐼🍃🦋🎍🌿', shinkansen: '🚄🚉🍱🗻🌬️🎫', torii: '⛩️🦊🍂🕯️🔔🎐', yokai: '👻🦊🌙🎭🕯️👹', ninja: '🥷🌙🗡️🏮🍃💨', manga: '📚✏️💥📖🖋️⚡', arcade: '🕹️👾🎮🪙🎰🔊', office: '💼📊☕🖇️🗂️📱', anime: '🎬🎞️🎨⭐📽️✨', neon: '🌃🛸💿🔮⚡🌧️', okinawa: '🌊🐠🐚🏝️🐢🌺', fuji: '🗻🌅🌸🦢🌤️🎍'};
var GEMO = GKEY.map(function(k){ return GEMOK[k]; });
function gEmoji(s){ return s.match(/\p{Extended_Pictographic}(\uFE0F|\u200D\p{Extended_Pictographic})*/gu) || []; }
var GKX = {manga:'bleach',anime:'studio',neon:'cyber',arcade:'shinjuku',matsuri:'nightstreet',office:'office',okinawa:'okinawa',fuji:'fujipagoda',school:'atelier'};
function gPhoto(c){ return BGI[GKX[GKEY[c]]] || BGI[GIMG[GKEY[c]]] || ''; }
Object.assign(GKX, {hanami:'meadow', ramen:'ramen', metro:'train2', tea:'tea', snow:'cabin', onsen:'onsen', ninja:'samurai', shinkansen:'shin2', okinawa:'animecoast', fuji:'fujisnow'});
Object.assign(SCN_IMG, {day:'meadow', crossroads:'snownight', city:'shinjuku', bow:'tea', coins:'atelier', train:'shin2', bowl:'ramen', castle:'samurai', seasons:'animecoast', fuji:'fujisnow', boss:'samurai'});
Object.assign(GKX, {matsuri:'fest2', onsen:'onsen2', dojo:'inkfight', castle:'castle2', yokai:'yokai2', arcade:'arcade2', neon:'neon2', torii:'shrine'});
Object.assign(SCN_IMG, {lantern:'fest2', matsuri:'fireworks', gift:'fireworks', pagoda:'sensoji', castle:'castle2', spooky:'yokai2', dojo:'inkfight', day:'palm', sunset:'inkbridge', torii:'shrine', family:'cabin', hands:'otaku', salon:'tea', waterfall:'shrine', steps:'stairs'});
Object.assign(GKX, {metro:'platform', arcade:'arcade3', neko:'cafecat', school:'schoolfest', ninja:'konoha', office:'officework2', torii:'inari'});
Object.assign(GKX, {dojo:'dojo2', okinawa:'okinawa3', anime:'studio3', snow:'snow2', arcade:'arcade5', office:'office3', onsen:'onsen3'});
Object.assign(GKX, {dojo:'dojo3', yokai:'yokai3', torii:'torii3'});
Object.assign(SCN_IMG, {torii:'tunnel', matsuri:'fireworks2', gift:'fireworks2'});
// уникальные баннеры глав лексики (без повторов и без отсутствующих картинок)
Object.assign(SCN_IMG, {gift:'matsuri', salon:'onsen2', waterfall:'mist'});
function gPat(c, w, h){ var u = gPhoto(c); return u ? '<pattern id="gp' + c + '" patternUnits="userSpaceOnUse" width="' + w + '" height="' + h + '"><image href="' + u + '" width="' + w + '" height="' + h + '" preserveAspectRatio="xMidYMid slice"/></pattern><radialGradient id="gs' + c + '" cx=".5" cy=".5" r=".75"><stop offset=".55" stop-color="#05071a" stop-opacity=".05"/><stop offset="1" stop-color="#05071a" stop-opacity=".55"/></radialGradient>' : ''; }
function gShade(c, w, h){ var d = gshape(c, w, h); return '<path d="' + d + '" fill="#080a22" opacity=".42"/><path d="' + d + '" fill="url(#gs' + c + ')"/>'; }
function gscene(c, w, h, hue){
  var key = GKEY[c], y0 = h * 0.7, o = '', k, i, seed = c * 97 + 13, A = 'hsl(' + hue + ',100%,72%)';
  function rnd(n){ var v = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v); }
  function f0(v){ return (+v).toFixed(0); }
  function P(d, f, op, x){ return '<path d="' + d + '" fill="' + f + '"' + (op != null ? ' opacity="' + op + '"' : '') + (x || '') + '/>'; }
  function R(x, y, a, b, f, op, r){ return '<rect x="' + f0(x) + '" y="' + f0(y) + '" width="' + f0(a) + '" height="' + f0(b) + '" fill="' + f + '"' + (op != null ? ' opacity="' + op + '"' : '') + (r ? ' rx="' + r + '"' : '') + '/>'; }
  function C(x, y, r, f, op){ return '<circle cx="' + f0(x) + '" cy="' + f0(y) + '" r="' + (+r).toFixed(1) + '" fill="' + f + '"' + (op != null ? ' opacity="' + op + '"' : '') + '/>'; }
  function E(x, y, rx, ry, f, op){ return '<ellipse cx="' + f0(x) + '" cy="' + f0(y) + '" rx="' + f0(rx) + '" ry="' + f0(ry) + '" fill="' + f + '"' + (op != null ? ' opacity="' + op + '"' : '') + '/>'; }
  function S(d, col, sw, op){ return '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="' + sw + '" stroke-linecap="round" stroke-linejoin="round"' + (op != null ? ' opacity="' + op + '"' : '') + '/>'; }
  function T(x, y, s, f, txt, op, rot){ return '<text x="' + f0(x) + '" y="' + f0(y) + '" font-size="' + s + '" fill="' + f + '" text-anchor="middle" font-weight="900"' + (op != null ? ' opacity="' + op + '"' : '') + (rot ? ' transform="rotate(' + rot + ' ' + f0(x) + ' ' + f0(y) + ')"' : '') + '>' + txt + '</text>'; }
  function D(a){ return 'rgba(6,4,20,' + a + ')'; }
  function sky(a, b){ o += '<defs><linearGradient id="gs' + c + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + a + '"/><stop offset="1" stop-color="' + b + '"/></linearGradient></defs>' + '<rect width="' + w + '" height="' + h + '" fill="url(#gs' + c + ')"/>'; }
  function stars(n){ for (k = 0; k < n; k++) o += C(rnd(k) * w, rnd(k + 40) * h * 0.5, 1 + rnd(k + 9) * 1.6, '#fff', .75); }
  function hills(col, op, base, amp, ph){ var d = 'M0,' + h + ' L0,' + base; for (k = 0; k <= 16; k++) d += ' L' + f0(k / 16 * w) + ',' + f0(base - amp * Math.sin(k * .7 + ph) - rnd(k + ph) * amp * .5); o += P(d + ' L' + w + ',' + h + 'Z', col, op); }
  function star4(x, y, r, f, op, rot){ return '<path transform="rotate(' + (rot || 0) + ' ' + f0(x) + ' ' + f0(y) + ')" d="M' + f0(x) + ',' + f0(y - r) + ' L' + f0(x + r * .28) + ',' + f0(y - r * .28) + ' L' + f0(x + r) + ',' + f0(y) + ' L' + f0(x + r * .28) + ',' + f0(y + r * .28) + ' L' + f0(x) + ',' + f0(y + r) + ' L' + f0(x - r * .28) + ',' + f0(y + r * .28) + ' L' + f0(x - r) + ',' + f0(y) + ' L' + f0(x - r * .28) + ',' + f0(y - r * .28) + 'Z" fill="' + f + '" opacity="' + (op == null ? 1 : op) + '"/>'; }
  function pine(x, y, s, f){ return P('M' + f0(x) + ',' + f0(y - s * 2.2) + ' L' + f0(x + s * .7) + ',' + f0(y - s * .9) + ' H' + f0(x + s * .35) + ' L' + f0(x + s) + ',' + f0(y) + ' H' + f0(x - s) + ' L' + f0(x - s * .35) + ',' + f0(y - s * .9) + ' H' + f0(x - s * .7) + 'Z', f) + R(x - 3, y, 6, s * .4, '#4a2e1a'); }
  function lantern(x, y, r, col){ return S('M' + f0(x) + ',' + f0(y - r * 1.6) + ' V' + f0(y - r), '#222', 2) + E(x, y, r * .8, r, col, .95) + R(x - r * .5, y - r - 3, r, 5, '#2a1a10') + R(x - r * .5, y + r - 2, r, 5, '#2a1a10') + '<path d="M' + f0(x - r * .6) + ',' + f0(y - r * .3) + ' H' + f0(x + r * .6) + ' M' + f0(x - r * .7) + ',' + f0(y + r * .3) + ' H' + f0(x + r * .7) + '" stroke="rgba(0,0,0,.35)" stroke-width="2"/>'; }
  function cat(x, y, s, f){ return E(x, y, s, s * 1.1, f) + C(x, y - s * 1.3, s * .75, f) + P('M' + f0(x - s * .7) + ',' + f0(y - s * 1.7) + ' L' + f0(x - s * .55) + ',' + f0(y - s * 2.5) + ' L' + f0(x - s * .1) + ',' + f0(y - s * 1.95) + 'Z M' + f0(x + s * .7) + ',' + f0(y - s * 1.7) + ' L' + f0(x + s * .55) + ',' + f0(y - s * 2.5) + ' L' + f0(x + s * .1) + ',' + f0(y - s * 1.95) + 'Z', f) + S('M' + f0(x + s * .9) + ',' + f0(y + s * .5) + ' q' + f0(s * 1.4) + ',' + f0(s * .2) + ' ' + f0(s * .8) + ',' + f0(-s * 1.2), f, s * .35) + C(x - s * .28, y - s * 1.35, s * .12, '#ffe36a') + C(x + s * .28, y - s * 1.35, s * .12, '#ffe36a'); }
  function ninja(x, y, s, rot){ return '<g transform="rotate(' + rot + ' ' + f0(x) + ' ' + f0(y) + ')" fill="#05050f"><circle cx="' + f0(x) + '" cy="' + f0(y - s * 1.6) + '" r="' + f0(s * .5) + '"/><rect x="' + f0(x - s * .45) + '" y="' + f0(y - s * 1.1) + '" width="' + f0(s * .9) + '" height="' + f0(s * 1.3) + '" rx="' + f0(s * .3) + '"/><path d="M' + f0(x - s * .4) + ',' + f0(y - s * .9) + ' L' + f0(x - s * 1.3) + ',' + f0(y - s * 1.5) + ' L' + f0(x - s * 1.2) + ',' + f0(y - s * 1.1) + ' L' + f0(x - s * .3) + ',' + f0(y - s * .5) + 'Z M' + f0(x + s * .4) + ',' + f0(y - s * .9) + ' L' + f0(x + s * 1.3) + ',' + f0(y - s * .4) + ' L' + f0(x + s * 1.2) + ',' + f0(y - s * .1) + ' L' + f0(x + s * .3) + ',' + f0(y - s * .4) + 'Z M' + f0(x - s * .4) + ',' + f0(y + s * .1) + ' L' + f0(x - s * .9) + ',' + f0(y + s * 1.2) + ' L' + f0(x - s * .5) + ',' + f0(y + s * 1.2) + ' L' + f0(x) + ',' + f0(y + s * .2) + 'Z M' + f0(x + s * .4) + ',' + f0(y + s * .1) + ' L' + f0(x + s * 1.1) + ',' + f0(y + s * .9) + ' L' + f0(x + s * .7) + ',' + f0(y + s * 1.1) + ' L' + f0(x) + ',' + f0(y + s * .2) + 'Z"/></g>' + S('M' + f0(x - s * .5) + ',' + f0(y - s * 1.7) + ' q' + f0(-s * 1.2) + ',' + f0(-s * .1) + ' ' + f0(-s * 1.8) + ',' + f0(s * .5), '#c8232c', s * .2); }
  o = '<defs><clipPath id="gcp' + c + '"><path d="' + gshape(c, w, h) + '"/></clipPath></defs><g clip-path="url(#gcp' + c + ')" class="gsc">';
  if (key === 'hanami'){
    sky('#f6a8c8', '#ffe8f0'); o += C(w * .8, h * .2, 36, '#fff6dc', .85); hills('#f0a0c0', .6, y0 - 10, 40, 1); hills('#8fd08a', 1, y0 + 20, 16, 2);
    for (i = 0; i < 3; i++){ var tx = w * (.16 + i * .34), ty = y0 - 40; o += P('M' + f0(tx - 12) + ',' + h + ' L' + f0(tx - 5) + ',' + f0(ty) + ' L' + f0(tx + 5) + ',' + f0(ty) + ' L' + f0(tx + 12) + ',' + h + 'Z', '#5a3340') + S('M' + f0(tx) + ',' + f0(ty) + ' q-40,-26 -70,-30 M' + f0(tx) + ',' + f0(ty) + ' q42,-24 72,-34', '#5a3340', 7);
      for (k = 0; k < 11; k++) o += C(tx + (rnd(i * 20 + k) - .5) * 150, ty - 40 - rnd(i * 20 + k + 5) * 70, 26 + rnd(k + i) * 26, ['#ff9fc2', '#ffc2d8', '#ff80ab', '#ffd6e4'][k % 4], .92); }
    for (k = 0; k < 28; k++) o += E(rnd(k + 70) * w, y0 - 80 + rnd(k + 90) * 160, 5, 3, '#ffd0e0', .85);
    o += P('M' + f0(w * .36) + ',' + f0(y0 + 46) + ' l150,-6 l16,40 l-170,8Z', '#e8405f', .95); for (k = 0; k < 5; k++) o += R(w * .36 + 12 + k * 28, y0 + 48 + (k % 2) * 14, 12, 12, '#fff', .9); o += C(w * .46, y0 + 52, 9, '#fff', .95) + C(w * .5, y0 + 56, 7, '#ffb36b', .95);
  } else if (key === 'ramen'){
    sky('#150a2a', '#5a1a2a'); stars(10); o += C(w * .82, h * .18, 26, '#ffe9b0', .8); hills(D(.45), 1, y0 - 24, 14, 3);
    var sx = w * .22, sw = w * .56; o += R(sx, y0 - 4, sw, 60, '#4a2a18'); o += P('M' + f0(sx - 14) + ',' + f0(y0 - 70) + ' H' + f0(sx + sw + 14) + ' L' + f0(sx + sw) + ',' + f0(y0 - 40) + ' H' + f0(sx) + 'Z', '#a8202c'); o += R(sx, y0 - 40, sw, 10, '#7a121c');
    for (k = 0; k < 4; k++){ o += R(sx + 8 + k * (sw - 16) / 4, y0 - 30, (sw - 16) / 4 - 6, 36, '#f0e6d2', .95); o += T(sx + 8 + k * (sw - 16) / 4 + (sw - 16) / 8 - 3, y0 - 4, 20, '#a8202c', ['ラ', 'ー', 'メ', 'ン'][k]); }
    o += E(w * .5, y0 + 12, 46, 14, '#f6efe0') + P('M' + f0(w * .5 - 46) + ',' + f0(y0 + 12) + ' q46,52 92,0Z', '#e8dcc6') + E(w * .5, y0 + 12, 38, 8, '#e6a23a'); for (k = 0; k < 3; k++) o += S('M' + f0(w * .5 - 18 + k * 18) + ',' + f0(y0 - 6) + ' q12,-24 0,-44 t0,-40', '#fff', 6, .22);
    o += S('M0,' + f0(h * .12) + ' Q' + f0(w * .5) + ',' + f0(h * .3) + ' ' + w + ',' + f0(h * .12), '#222', 2); for (k = 1; k < 9; k++){ var lx = k / 9 * w; o += C(lx, h * .12 + 4 * Math.sin(k) + (1 - Math.pow(Math.abs(k / 4.5 - 1), 2)) * h * .13, 6, '#ffd46a', .95); } o += lantern(w * .1, h * .3, 22, '#d8242c') + lantern(w * .9, h * .3, 22, '#d8242c') + R(0, y0 + 40, w, h, D(.5));
  } else if (key === 'metro'){
    sky('#0e1730', '#2a4170'); var vx = w / 2, vy = y0 - 16; for (k = 1; k <= 7; k++) o += '<ellipse cx="' + f0(vx) + '" cy="' + f0(vy) + '" rx="' + f0(w * .46 * k / 7) + '" ry="' + f0(h * .44 * k / 7) + '" fill="none" stroke="' + A + '" stroke-width="' + (1 + k * .5).toFixed(1) + '" opacity="' + (.12 + k * .06).toFixed(2) + '"/>';
    o += P('M' + f0(vx - 40) + ',' + f0(vy) + ' L' + f0(w * .14) + ',' + h + ' H' + f0(w * .86) + ' L' + f0(vx + 40) + ',' + f0(vy) + 'Z', D(.5)); o += S('M' + f0(vx - 14) + ',' + f0(vy) + ' L' + f0(w * .3) + ',' + h + ' M' + f0(vx + 14) + ',' + f0(vy) + ' L' + f0(w * .7) + ',' + h, '#c8d4e8', 4, .8);
    for (k = 1; k < 9; k++){ var yy = vy + Math.pow(k / 8, 1.8) * (h - vy); o += S('M' + f0(vx - (yy - vy) * .52) + ',' + f0(yy) + ' H' + f0(vx + (yy - vy) * .52), '#5a4a3a', 3, .8); }
    o += '<defs><radialGradient id="gh' + c + '"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>' + C(vx - 16, vy, 44, 'url(#gh' + c + ')') + C(vx + 16, vy, 44, 'url(#gh' + c + ')'); o += R(0, h - 30, w, 8, '#ffd23a', .9) + R(w * .06, h * .12, 130, 44, '#16a05a', .95, 6) + T(w * .06 + 65, h * .12 + 30, 22, '#fff', '銀座駅') + R(w * .72, h * .16, 110, 38, '#e85a2a', .95, 6) + T(w * .72 + 55, h * .16 + 27, 20, '#fff', '出口');
  } else if (key === 'tea'){
    sky('#d8c8a0', '#a89060'); o += R(w * .08, h * .1, w * .84, h * .58, '#f2e8d0', 1, 4); for (k = 0; k <= 6; k++) o += S('M' + f0(w * .08 + k * w * .84 / 6) + ',' + f0(h * .1) + ' V' + f0(h * .68), '#6a4a2a', 4); for (k = 0; k <= 4; k++) o += S('M' + f0(w * .08) + ',' + f0(h * .1 + k * h * .58 / 4) + ' H' + f0(w * .92), '#6a4a2a', 3);
    o += R(w * .36, h * .14, w * .28, h * .5, '#b9d8a8', 1) + hillsClip(); function hillsClip(){ return S('M' + f0(w * .4) + ',' + f0(h * .64) + ' q10,-120 -2,-190 M' + f0(w * .47) + ',' + f0(h * .64) + ' q10,-140 0,-200 M' + f0(w * .55) + ',' + f0(h * .64) + ' q-8,-120 4,-190', '#3a7a3a', 7) + C(w * .6, h * .25, 22, '#fff6c8', .9); }
    o += P('M0,' + f0(h * .68) + ' H' + w + ' V' + h + ' H0Z', '#c9a468') + P('M0,' + f0(h * .8) + ' H' + w + ' M' + f0(w * .33) + ',' + f0(h * .68) + ' V' + h + ' M' + f0(w * .66) + ',' + f0(h * .68) + ' V' + h, 'none', 1, ' stroke="#8a6a38" stroke-width="3"');
    o += R(w * .26, h * .74, w * .48, 18, '#5a3a22') + R(w * .3, h * .74 + 18, 10, 30, '#5a3a22') + R(w * .7 - 10, h * .74 + 18, 10, 30, '#5a3a22') + E(w * .44, h * .73, 34, 9, '#6a8a3a') + P('M' + f0(w * .44 - 34) + ',' + f0(h * .73) + ' q34,46 68,0Z', '#2a5a32') + E(w * .44, h * .73, 28, 5, '#9ad060') + R(w * .84, h * .14, 54, 150, '#f6eed8', 1, 3) + T(w * .84 + 27, h * .14 + 84, 54, '#222', '茶') + C(w * .12, h * .85, 18, '#7a7a80') + C(w * .17, h * .88, 12, '#8a8a90');
  } else if (key === 'snow'){
    sky('#24407a', '#bcd8f0'); o += S('M0,' + f0(h * .22) + ' Q' + f0(w * .3) + ',' + f0(h * .05) + ' ' + f0(w * .55) + ',' + f0(h * .2) + ' T' + w + ',' + f0(h * .12), '#6dffb0', 26, .22); stars(14);
    o += P('M0,' + f0(y0) + ' L' + f0(w * .16) + ',' + f0(y0 - 140) + ' L' + f0(w * .3) + ',' + f0(y0 - 50) + ' L' + f0(w * .48) + ',' + f0(y0 - 190) + ' L' + f0(w * .7) + ',' + f0(y0 - 60) + ' L' + f0(w * .86) + ',' + f0(y0 - 120) + ' L' + w + ',' + f0(y0) + ' V' + h + ' H0Z', '#5a78a8') + P('M' + f0(w * .16) + ',' + f0(y0 - 140) + ' l-28,56 l16,-8 l12,14 l12,-14 l14,10Z M' + f0(w * .48) + ',' + f0(y0 - 190) + ' l-38,76 l22,-10 l16,18 l16,-18 l22,12Z M' + f0(w * .86) + ',' + f0(y0 - 120) + ' l-26,52 l14,-6 l12,12 l12,-12 l12,8Z', '#fff');
    for (k = 0; k < 9; k++) o += pine(w * (.05 + k * .11) + rnd(k) * 20, y0 + 30 + (k % 3) * 14, 26 + rnd(k + 3) * 16, '#1f4a3a') + P('M' + f0(w * (.05 + k * .11) + rnd(k) * 20) + ',' + f0(y0 + 30 + (k % 3) * 14 - 60) + ' l-12,22 h24Z', '#fff', .9);
    o += P('M0,' + f0(y0 + 50) + ' Q' + f0(w * .3) + ',' + f0(y0 + 20) + ' ' + f0(w * .6) + ',' + f0(y0 + 50) + ' T' + w + ',' + f0(y0 + 40) + ' V' + h + ' H0Z', '#f2f8ff'); var sm = w * .72, sy = y0 + 60; o += C(sm, sy, 30, '#fff') + C(sm, sy - 42, 22, '#fff') + C(sm - 7, sy - 46, 2.5, '#222') + C(sm + 7, sy - 46, 2.5, '#222') + P('M' + f0(sm) + ',' + f0(sy - 40) + ' l16,3 l-16,3Z', '#ff8a2a') + R(sm - 22, sy - 26, 44, 8, '#e8405a', 1, 3); for (k = 0; k < 38; k++) o += C(rnd(k + 5) * w, rnd(k + 55) * h, 1.5 + rnd(k) * 2.2, '#fff', .8);
  } else if (key === 'onsen'){
    sky('#3a2a60', '#e08a7a'); o += C(w * .78, h * .24, 40, '#ffd9a0', .8); hills('#6a4a8a', .8, y0 - 40, 60, 4); hills('#3a2a5a', .9, y0 - 6, 26, 6);
    o += E(w * .5, y0 + 56, w * .34, 54, '#2a1a2a') + E(w * .5, y0 + 54, w * .32, 46, '#58d8d0', .95) + E(w * .42, y0 + 44, 50, 9, '#fff', .35) + E(w * .6, y0 + 62, 40, 7, '#fff', .28);
    for (k = 0; k < 14; k++){ var ra = k / 14 * 6.283, rx2 = w * .34 * Math.cos(ra), ry2 = 54 * Math.sin(ra); o += C(w * .5 + rx2, y0 + 56 + ry2, 14 + rnd(k) * 14, ['#6a6a78', '#585866', '#7a7a88'][k % 3]); }
    for (k = 0; k < 7; k++) o += S('M' + f0(w * .22 + k * w * .09) + ',' + f0(y0 + 30) + ' q16,-30 0,-60 t0,-70', '#fff', 8, .2);
    for (k = 0; k < 10; k++) o += R(w * .04 + k * 14, h * .62 + (k % 2) * 4, 8, 90, '#8a6a3a', .95, 3); o += S('M' + f0(w * .04) + ',' + f0(h * .7) + ' H' + f0(w * .04 + 140), '#5a4020', 4) + R(w * .84, y0 + 20, 36, 34, '#a8742a', 1, 5) + S('M' + f0(w * .84) + ',' + f0(y0 + 20) + ' q18,-26 36,0', '#5a3a14', 4);
  } else if (key === 'dojo'){
    sky('#3a2414', '#6a4024'); for (k = 0; k < 14; k++) o += S('M' + f0(k * w / 13) + ',0 V' + f0(y0), 'rgba(0,0,0,.25)', 3);
    o += R(w * .38, h * .08, w * .24, h * .46, '#f4ead0', 1, 3) + R(w * .38, h * .08, w * .24, 10, '#2a1a10') + R(w * .38, h * .54 - 10, w * .24, 10, '#2a1a10') + T(w * .5, h * .38, 120, '#1a1a1a', '武') + R(w * .08, h * .14, 24, h * .3, '#e8e0d0', 1, 3) + T(w * .08 + 12, h * .34, 32, '#c8202a', '空') + R(w * .86, h * .14, 24, h * .3, '#e8e0d0', 1, 3) + T(w * .86 + 12, h * .34, 32, '#c8202a', '手');
    o += P('M0,' + f0(y0) + ' H' + w + ' V' + h + ' H0Z', '#c8984e'); for (k = -6; k <= 6; k++) o += S('M' + f0(w / 2 + k * 18) + ',' + f0(y0) + ' L' + f0(w / 2 + k * 90) + ',' + h, 'rgba(90,50,14,.5)', 2); o += S('M0,' + f0(y0 + 40) + ' H' + w + ' M0,' + f0(y0 + 100) + ' H' + w, 'rgba(90,50,14,.5)', 2);
    o += S('M' + f0(w * .18) + ',' + f0(y0 - 80) + ' L' + f0(w * .3) + ',' + f0(y0 + 10) + ' M' + f0(w * .3) + ',' + f0(y0 - 80) + ' L' + f0(w * .18) + ',' + f0(y0 + 10), '#e8c890', 9) + R(w * .64, y0 + 20, 150, 44, '#1a1a1a', 1, 4) + R(w * .64, y0 + 32, 150, 8, '#f0f0f0') + R(w * .78, y0 - 10, 90, 12, '#d8202a', 1, 3) + C(w * .84, y0 - 4, 6, '#fff');
  } else if (key === 'neko'){
    sky('#2a2040', '#5a3a6a'); o += R(w * .56, h * .08, w * .34, h * .4, '#15102c', 1, 14) + C(w * .8, h * .2, 26, '#fff1c0', .95); for (k = 0; k < 6; k++) o += C(w * .58 + rnd(k) * w * .3, h * .1 + rnd(k + 9) * h * .34, 1.6, '#fff', .8); o += S('M' + f0(w * .73) + ',' + f0(h * .08) + ' V' + f0(h * .48) + ' M' + f0(w * .56) + ',' + f0(h * .28) + ' H' + f0(w * .9), '#8a6a3a', 5);
    o += R(w * .05, h * .52, w * .5, 12, '#7a5028') + R(w * .05, h * .52 + 12, w * .5, 6, '#5a3a1c') + cat(w * .15, h * .52, 22, '#15101e') + cat(w * .4, h * .52, 18, '#f0b070') + C(w * .28, h * .52 - 10, 11, '#ff6a9a') + R(0, y0 + 14, w, h, '#6a4a2e'); for (k = 0; k < 8; k++) o += S('M0,' + f0(y0 + 30 + k * 18) + ' H' + w, 'rgba(0,0,0,.2)', 2);
    o += cat(w * .68, y0 + 46, 30, '#e8e8f0') + cat(w * .3, y0 + 62, 26, '#6a6a7a') + C(w * .46, y0 + 70, 14, '#ff5a8a') + S('M' + f0(w * .46) + ',' + f0(y0 + 70) + ' q30,20 60,-4', '#ff5a8a', 3); for (k = 0; k < 6; k++){ var px2 = w * .8 + k * 10, py2 = y0 + 40 + (k % 2) * 18; o += C(px2, py2, 4, '#ffd0e0', .6) + C(px2 - 5, py2 - 7, 2, '#ffd0e0', .6) + C(px2 + 5, py2 - 7, 2, '#ffd0e0', .6); }
  } else if (key === 'castle'){
    sky('#f2a860', '#6a4a8a'); o += C(w * .78, h * .26, 44, '#fff0c0', .9); hills('#5a3a6a', .6, y0 - 30, 40, 2); o += P('M0,' + f0(y0 + 40) + ' H' + w + ' V' + h + ' H0Z', '#2a5a8a', .9) + E(w * .5, y0 + 70, w * .3, 8, '#ffd890', .3);
    var cx0 = w * .5; o += P('M' + f0(cx0 - 150) + ',' + f0(y0 + 40) + ' L' + f0(cx0 - 128) + ',' + f0(y0 - 14) + ' H' + f0(cx0 + 128) + ' L' + f0(cx0 + 150) + ',' + f0(y0 + 40) + 'Z', '#8a8a96');
    var tiers = [[120, 52], [92, 48], [66, 44], [40, 40]], ty2 = y0 - 14; tiers.forEach(function(q, n){ o += R(cx0 - q[0] / 2, ty2 - q[1], q[0], q[1], '#f4f0e8') + R(cx0 - q[0] / 2 + 8, ty2 - q[1] + 14, 10, 14, '#3a3a50') + R(cx0 + q[0] / 2 - 18, ty2 - q[1] + 14, 10, 14, '#3a3a50') + P('M' + f0(cx0 - q[0] / 2 - 22) + ',' + f0(ty2 - q[1]) + ' Q' + f0(cx0) + ',' + f0(ty2 - q[1] - 26) + ' ' + f0(cx0 + q[0] / 2 + 22) + ',' + f0(ty2 - q[1]) + ' Q' + f0(cx0 + q[0] / 2 + 4) + ',' + f0(ty2 - q[1] + 8) + ' ' + f0(cx0) + ',' + f0(ty2 - q[1] + 8) + ' Q' + f0(cx0 - q[0] / 2 - 4) + ',' + f0(ty2 - q[1] + 8) + ' ' + f0(cx0 - q[0] / 2 - 22) + ',' + f0(ty2 - q[1]) + 'Z', '#4a4a5a'); ty2 -= q[1] + 6; });
    o += P('M' + f0(cx0 - 20) + ',' + f0(ty2) + ' L' + f0(cx0) + ',' + f0(ty2 - 24) + ' L' + f0(cx0 + 20) + ',' + f0(ty2) + 'Z', '#c8a030'); for (k = 0; k < 6; k++) o += pine(w * (k % 2 ? .08 + k * .03 : .92 - k * .03), y0 + 36, 24, '#1a3a2a');
  } else if (key === 'matsuri'){
    sky('#120f36', '#43185a'); stars(8); var cols = ['#ff5a8a', '#ffd23a', '#5ad8ff', '#8aff6a']; [[.2, .26, 60], [.52, .2, 74], [.8, .3, 54]].forEach(function(q, n){ var bx = q[0] * w, by = q[1] * h; for (k = 0; k < 18; k++){ var ang = k / 18 * 6.283; o += S('M' + f0(bx + Math.cos(ang) * q[2] * .3) + ',' + f0(by + Math.sin(ang) * q[2] * .3) + ' L' + f0(bx + Math.cos(ang) * q[2]) + ',' + f0(by + Math.sin(ang) * q[2]), cols[n], 3, .9) + C(bx + Math.cos(ang) * q[2], by + Math.sin(ang) * q[2], 3, cols[(n + 1) % 4], .9); } o += C(bx, by, 8, '#fff', .8); });
    o += P('M0,' + f0(y0 + 8) + ' H' + w + ' V' + h + ' H0Z', D(.55)); for (k = 0; k < 4; k++){ var bx2 = k / 4 * w + 12, bw2 = w / 4 - 24; o += R(bx2, y0 + 24, bw2, 56, '#3a1a2a') + P('M' + f0(bx2 - 8) + ',' + f0(y0 + 24) + ' H' + f0(bx2 + bw2 + 8) + ' L' + f0(bx2 + bw2) + ',' + f0(y0 - 2) + ' H' + f0(bx2) + 'Z', k % 2 ? '#e8e0d0' : '#d8242c'); for (i = 0; i < 5; i++) o += R(bx2 + i * bw2 / 5, y0 - 2, bw2 / 10, 26, k % 2 ? '#d8242c' : '#e8e0d0', .9); o += E(bx2 + bw2 / 2, y0 + 52, 12, 8, '#ffd070'); }
    o += S('M0,' + f0(h * .08) + ' Q' + f0(w * .5) + ',' + f0(h * .26) + ' ' + w + ',' + f0(h * .08), '#222', 2); for (k = 1; k < 8; k++){ var lt = k / 8; o += lantern(lt * w, h * .08 + 4 * lt * (1 - lt) * h * .72 + 14, 14, k % 2 ? '#ff4a5a' : '#ffb03a'); } o += C(w * .5, y0 + 90, 28, '#a8242c') + R(w * .5 - 28, y0 + 76, 56, 8, '#f0d890', .9);
  } else if (key === 'school'){
    sky('#6cc8f4', '#e8f6ff'); for (k = 0; k < 3; k++) o += E(rnd(k + 5) * w, h * .12 + k * 28, 60, 12, '#fff', .8); o += R(w * .12, y0 - 90, w * .76, 100, '#f6f0e0') + R(w * .12, y0 - 100, w * .76, 12, '#8a4a3a');
    for (i = 0; i < 3; i++) for (k = 0; k < 9; k++) o += R(w * .15 + k * w * .08, y0 - 80 + i * 30, 26, 18, '#7ab8e8', .95); o += R(w * .44, y0 - 160, w * .12, 70, '#f6f0e0') + P('M' + f0(w * .43) + ',' + f0(y0 - 160) + ' L' + f0(w * .5) + ',' + f0(y0 - 196) + ' L' + f0(w * .57) + ',' + f0(y0 - 160) + 'Z', '#8a4a3a') + C(w * .5, y0 - 132, 17, '#fff') + S('M' + f0(w * .5) + ',' + f0(y0 - 144) + ' V' + f0(y0 - 132) + ' H' + f0(w * .5 + 9), '#222', 3);
    for (k = 0; k < 3; k++){ var tx2 = w * (.06 + k * .44); for (i = 0; i < 6; i++) o += C(tx2 + rnd(k * 9 + i) * 70 - 20, y0 - 40 - rnd(k * 9 + i + 3) * 40, 22, ['#ff9fc2', '#ffc2d8', '#ff80ab'][i % 3], .95); o += R(tx2 + 12, y0 - 30, 8, 60, '#6a3a3a'); }
    o += R(0, y0 + 10, w, h, '#a8d870'); o += '<ellipse cx="' + f0(w / 2) + '" cy="' + f0(y0 + 80) + '" rx="' + f0(w * .46) + '" ry="40" fill="none" stroke="#fff" stroke-width="5" opacity=".7"/>' + S('M0,' + f0(h * .06) + ' Q' + f0(w * .5) + ',' + f0(h * .22) + ' ' + w + ',' + f0(h * .06), '#444', 2); for (k = 1; k < 10; k++){ var ft = k / 10; o += P('M' + f0(ft * w) + ',' + f0(h * .06 + 4 * ft * (1 - ft) * h * .64) + ' l12,0 l-6,18Z', ['#ff5a5a', '#ffd23a', '#5ab8ff', '#7ad870'][k % 4]); } for (k = 0; k < 5; k++) o += C(w * (.12 + k * .19), h * .34 + (k % 2) * 30, 15, ['#ff5a8a', '#ffd23a', '#5ad8ff', '#8aff6a', '#c87aff'][k], .9) + S('M' + f0(w * (.12 + k * .19)) + ',' + f0(h * .34 + (k % 2) * 30 + 15) + ' q-6,30 4,60', '#fff', 1.5, .7); o += R(w * .36, y0 + 28, w * .28, 34, '#c8202a', 1, 4) + T(w * .5, y0 + 54, 22, '#fff', '文化祭');
  } else if (key === 'bamboo'){
    sky('#d8ecb4', '#5aa070'); for (k = 0; k < 5; k++) o += P('M' + f0(w * (.1 + k * .2)) + ',0 L' + f0(w * (.18 + k * .2)) + ',0 L' + f0(w * (.06 + k * .2)) + ',' + h + ' L' + f0(w * (-.04 + k * .2)) + ',' + h + 'Z', '#fff', .13);
    for (i = 0; i < 3; i++) for (k = 0; k < 16; k++){ var bx3 = (k + rnd(i * 20 + k)) / 16 * w, tw3 = 6 + i * 4, gc = ['#8ac48a', '#4a9a5a', '#2a6a3a'][i]; o += R(bx3, 0, tw3, h, gc, .55 + i * .2, 3); for (var nd = 0; nd < 6; nd++) o += R(bx3 - 1, nd * 80 + rnd(k + nd + i) * 30, tw3 + 2, 3, 'rgba(0,30,10,.4)'); if (k % 3 === 0) o += S('M' + f0(bx3 + tw3) + ',' + f0(60 + rnd(k) * 120) + ' q30,-16 54,6 M' + f0(bx3 + tw3) + ',' + f0(60 + rnd(k) * 120) + ' q26,-2 44,26', '#3a8a4a', 4, .85); }
    o += P('M0,' + f0(y0 + 30) + ' Q' + f0(w * .5) + ',' + f0(y0 - 20) + ' ' + w + ',' + f0(y0 + 30) + ' V' + h + ' H0Z', '#8a7a5a') + R(w * .46, y0 - 30, 40, 60, '#8a8a90', 1, 4) + R(w * .44, y0 - 42, 44, 14, '#a8a8b0', 1, 4) + E(w * .5, y0 + 40, w * .4, 20, '#fff', .25);
  } else if (key === 'shinkansen'){
    sky('#8cd4ff', '#f0f8ff'); o += P('M' + f0(w * .1) + ',' + f0(y0 - 10) + ' L' + f0(w * .46) + ',' + f0(y0 - 220) + ' L' + f0(w * .82) + ',' + f0(y0 - 10) + 'Z', '#4a5a9a') + P('M' + f0(w * .39) + ',' + f0(y0 - 176) + ' L' + f0(w * .46) + ',' + f0(y0 - 220) + ' L' + f0(w * .53) + ',' + f0(y0 - 176) + ' l-10,8 l-8,-8 l-8,8Z', '#fff'); for (k = 0; k < 3; k++) o += E(rnd(k + 8) * w, h * .15 + k * 30, 50, 11, '#fff', .85);
    for (k = 0; k < 8; k++) o += P('M0,' + f0(y0 + k * 8) + ' H' + w + ' V' + f0(y0 + k * 8 + 8) + ' H0Z', k % 2 ? '#7ac86a' : '#9ad87a', .95); o += R(0, y0 + 40, w, 16, '#9a9aa6') + S('M0,' + f0(y0 + 38) + ' H' + w, '#555', 3); for (k = 0; k < 7; k++) o += R(k * w / 6 - 8, y0 + 56, 16, h, '#8a8a96');
    o += P('M' + f0(w * .06) + ',' + f0(y0 + 34) + ' H' + f0(w * .78) + ' Q' + f0(w * .92) + ',' + f0(y0 + 34) + ' ' + f0(w * .96) + ',' + f0(y0 + 22) + ' Q' + f0(w * .9) + ',' + f0(y0 - 4) + ' ' + f0(w * .78) + ',' + f0(y0 - 6) + ' H' + f0(w * .06) + 'Z', '#f6f8ff') + R(w * .06, y0 + 6, w * .88, 8, '#1a78d8') + R(w * .06, y0 + 14, w * .88, 3, '#e8d82a'); for (k = 0; k < 12; k++) o += R(w * .1 + k * w * .055, y0 - 2, 26, 11, '#2a3a5a', .9, 3); o += S('M0,' + f0(y0 - 30) + ' H' + f0(w * .5) + ' M0,' + f0(y0 + 52) + ' H' + f0(w * .4) + ' M0,' + f0(y0 + 62) + ' H' + f0(w * .3), '#fff', 3, .6);
  } else if (key === 'torii'){
    sky('#2a0e1c', '#8a2a2a'); o += C(w / 2, y0 - 70, 50, '#ffc890', .4); for (k = 0; k < 7; k++) o += pine(w * (k / 6), y0 + 20, 34 + rnd(k) * 16, '#12080e'); o += P('M' + f0(w * .44) + ',' + f0(y0 - 6) + ' L' + f0(w * .1) + ',' + h + ' H' + f0(w * .9) + ' L' + f0(w * .56) + ',' + f0(y0 - 6) + 'Z', '#6a3a2a');
    for (i = 8; i >= 0; i--){ var sc = .12 + Math.pow(i / 8, 1.5) * .0 + (1 - i / 8) * .78, gy = y0 - 4 + (1 - i / 8) * (h - y0 + 20), gw = w * .36 * sc, gh = h * .5 * sc; o += R(w / 2 - gw / 2, gy - gh, 7 * sc + 3, gh, '#e8412a') + R(w / 2 + gw / 2 - 7 * sc - 3, gy - gh, 7 * sc + 3, gh, '#e8412a') + R(w / 2 - gw / 2 - 14 * sc, gy - gh - 6 * sc, gw + 28 * sc, 9 * sc + 3, '#c8281a') + R(w / 2 - gw / 2 + 4, gy - gh + 20 * sc, gw - 8, 6 * sc + 2, '#a8200e'); o += '<rect x="' + f0(w / 2 - gw / 2 - 14 * sc) + '" y="' + f0(gy - gh - 12 * sc) + '" width="' + f0(gw + 28 * sc) + '" height="' + f0(5 * sc + 1) + '" fill="#222" opacity=".85"/>'; }
    o += E(w / 2, y0 + 4, 120, 18, '#ffb070', .25); for (k = 0; k < 6; k++) o += lantern(w * (k % 2 ? .06 : .94), h * (.2 + (k >> 1) * .22), 12, '#ffb03a');
  } else if (key === 'yokai'){
    sky('#0e0626', '#3a1250'); stars(12); o += C(w / 2, h * .3, 76, '#f6e8b0', .9) + C(w / 2 + 20, h * .26, 14, 'rgba(180,150,90,.35)') + C(w / 2 - 22, h * .34, 10, 'rgba(180,150,90,.3)'); o += P('M' + f0(w * .56) + ',' + f0(h * .36) + ' l6,-24 l8,10 l8,-10 l6,24 q-14,10 -28,0Z', '#05020c');
    hills(D(.6), 1, y0, 24, 5); o += S('M' + f0(w * .12) + ',' + h + ' q-6,-120 14,-190 m-14,100 q-40,-30 -60,-44 m60,-14 q30,-40 56,-50', '#05020c', 7); o += R(w * .78, y0 - 90, 7, 100, '#8a1a24') + R(w * .92 - 7, y0 - 90, 7, 100, '#8a1a24') + R(w * .75, y0 - 96, w * .2, 9, '#a8202c');
    o += P('M' + f0(w * .22) + ',' + f0(y0 + 40) + ' q0,-70 36,-70 q36,0 36,70 q-12,-12 -24,0 t-24,0 t-24,0Z', '#fff', .6) + C(w * .22 + 24, y0 - 8, 4, '#222') + C(w * .22 + 48, y0 - 8, 4, '#222') + E(w * .22 + 36, y0 + 8, 7, 9, '#222');
    o += lantern(w * .62, y0 - 30, 28, '#d8242c') + C(w * .62 - 9, y0 - 36, 6, '#fff') + C(w * .62 - 9, y0 - 36, 2.5, '#111') + C(w * .62 + 9, y0 - 36, 6, '#fff') + C(w * .62 + 9, y0 - 36, 2.5, '#111') + P('M' + f0(w * .62 - 10) + ',' + f0(y0 - 14) + ' q10,30 20,0Z', '#ff6a8a'); for (k = 0; k < 7; k++) o += P('M' + f0(w * (.1 + k * .13)) + ',' + f0(y0 - 60 - rnd(k) * 60) + ' q-10,16 0,24 q10,-8 0,-24Z', '#6ad8ff', .9) + C(w * (.1 + k * .13), y0 - 40 - rnd(k) * 60, 12, 'rgba(100,220,255,.18)'); o += E(w * .4, y0 + 40, w * .5, 18, '#fff', .12) + E(w * .7, y0 + 70, w * .4, 14, '#fff', .1);
  } else if (key === 'ninja'){
    sky('#070a22', '#2a2f5e'); stars(14); o += C(w * .72, h * .26, 70, '#fff0c4', .95) + C(w * .7, h * .22, 12, 'rgba(200,170,110,.35)'); o += P('M' + f0(w * .5) + ',' + f0(h * .3) + ' q40,-14 90,0 q50,-12 120,10 v14 h-260Z', '#1a1f46', .8);
    var px = w * .18; o += R(px - 30, y0 - 20, 60, 70, '#0a0a1c'); [[100, 34], [76, 30], [54, 26]].forEach(function(q, n){ var yy2 = y0 - 20 - n * 38; o += P('M' + f0(px - q[0] / 2) + ',' + f0(yy2) + ' Q' + f0(px) + ',' + f0(yy2 - q[1]) + ' ' + f0(px + q[0] / 2) + ',' + f0(yy2) + ' Q' + f0(px + q[0] / 2 - 10) + ',' + f0(yy2 + 10) + ' ' + f0(px) + ',' + f0(yy2 + 6) + ' Q' + f0(px - q[0] / 2 + 10) + ',' + f0(yy2 + 10) + ' ' + f0(px - q[0] / 2) + ',' + f0(yy2) + 'Z', '#0a0a1c'); });
    o += P('M0,' + f0(y0 + 20) + ' H' + w + ' V' + h + ' H0Z', '#0a0a1c'); for (k = 0; k < 9; k++) o += P('M' + f0(w * .3 + k * w * .08) + ',' + f0(y0 + 30) + ' q16,-22 32,0 v20 h-32Z', '#14143a');
    o += ninja(w * .72, h * .26, 20, -25) + ninja(w * .46, y0 + 28, 20, 0) + ninja(w * .86, y0 + 40, 16, 8);
    [[.3, .22, 14, 20], [.58, .4, 12, 50], [.9, .5, 13, 10], [.12, .45, 11, 70], [.62, y0 / h - .02, 12, 0]].forEach(function(q){ o += '<g transform="rotate(' + q[3] + ' ' + f0(w * q[0]) + ' ' + f0(h * q[1]) + ')">' + star4(w * q[0], h * q[1], q[2], '#cfd6e6', 1, 0) + C(w * q[0], h * q[1], 2.5, '#222') + '</g>'; });
    for (k = 0; k < 6; k++) o += R(w * (.02 + k * .03), 0, 9, h, 'rgba(10,50,40,.55)', null, 3); o += C(w * .48, y0 + 40, 16, '#fff', .25) + C(w * .52, y0 + 32, 12, '#fff', .2);
  } else if (key === 'manga'){
    sky('#f6f6f6', '#dcdcdc'); o += '<defs><pattern id="gdt' + c + '" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="2.2" fill="#000" opacity=".55"/></pattern></defs>';
    var pn = [[.04, .06, .46, .4, 0], [.52, .06, .44, .22, 1], [.52, .31, .44, .3, 2], [.04, .5, .3, .42, 3], [.38, .66, .58, .26, 4]];
    pn.forEach(function(q, n){ var x = q[0] * w, y = q[1] * h, ww = q[2] * w, hh = q[3] * h; o += R(x, y, ww, hh, '#fff', 1) + '<g>'; if (q[4] === 0){ for (k = 0; k < 44; k++){ var ang2 = k / 44 * 6.283; o += S('M' + f0(x + ww / 2 + Math.cos(ang2) * 26) + ',' + f0(y + hh / 2 + Math.sin(ang2) * 26) + ' L' + f0(x + ww / 2 + Math.cos(ang2) * ww) + ',' + f0(y + hh / 2 + Math.sin(ang2) * ww), '#000', 1.6, .85); } o += star4(x + ww / 2, y + hh / 2, 36, '#fff', 1, 0) + T(x + ww / 2, y + hh / 2 + 12, 34, '#d8202a', 'ドン', 1, -8); }
      if (q[4] === 1){ o += R(x, y, ww, hh, '#000') + P('M' + f0(x + ww * .1) + ',' + f0(y + hh * .6) + ' L' + f0(x + ww * .3) + ',' + f0(y + hh * .1) + ' L' + f0(x + ww * .45) + ',' + f0(y + hh * .5) + ' L' + f0(x + ww * .6) + ',' + f0(y + hh * .05) + ' L' + f0(x + ww * .75) + ',' + f0(y + hh * .55) + ' L' + f0(x + ww * .92) + ',' + f0(y + hh * .2) + ' L' + f0(x + ww * .9) + ',' + f0(y + hh * .9) + ' H' + f0(x + ww * .1) + 'Z', '#fff') + T(x + ww * .5, y + hh * .8, 26, '#000', 'ゴゴゴ', 1, 3); }
      if (q[4] === 2){ o += R(x, y, ww, hh, 'url(#gdt' + c + ')') + C(x + ww * .5, y + hh * .5, 34, '#fff') + C(x + ww * .43, y + hh * .46, 5, '#000') + C(x + ww * .57, y + hh * .46, 5, '#000') + S('M' + f0(x + ww * .4) + ',' + f0(y + hh * .62) + ' q' + f0(ww * .1) + ',12 ' + f0(ww * .2) + ',0', '#000', 3) + P('M' + f0(x + 14) + ',' + f0(y + 14) + ' h60 v30 h-30 l-12,12 v-12 h-18Z', '#fff', 1, ' stroke="#000" stroke-width="2.5"') + T(x + 44, y + 36, 18, '#000', '！？'); }
      if (q[4] === 3){ o += R(x, y, ww, hh, '#111') + P('M' + f0(x + ww * .5) + ',' + f0(y + hh * .12) + ' L' + f0(x + ww * .64) + ',' + f0(y + hh * .46) + ' L' + f0(x + ww * .98) + ',' + f0(y + hh * .5) + ' L' + f0(x + ww * .7) + ',' + f0(y + hh * .68) + ' L' + f0(x + ww * .8) + ',' + f0(y + hh * .96) + ' L' + f0(x + ww * .5) + ',' + f0(y + hh * .78) + ' L' + f0(x + ww * .2) + ',' + f0(y + hh * .96) + ' L' + f0(x + ww * .3) + ',' + f0(y + hh * .68) + ' L' + f0(x + ww * .02) + ',' + f0(y + hh * .5) + ' L' + f0(x + ww * .36) + ',' + f0(y + hh * .46) + 'Z', '#d8202a') + T(x + ww * .5, y + hh * .56, 30, '#fff', '必殺'); }
      if (q[4] === 4){ for (k = 0; k < 18; k++) o += P('M' + f0(x + k * ww / 18) + ',' + f0(y) + ' l' + f0(ww / 36) + ',0 l-' + f0(ww / 12) + ',' + f0(hh) + ' h-' + f0(ww / 36) + 'Z', '#000', .9); o += R(x + ww * .3, y + hh * .25, ww * .4, hh * .5, '#fff') + T(x + ww * .5, y + hh * .6, 34, '#000', 'ババババ', 1, -4); }
      o += '</g><rect x="' + f0(x) + '" y="' + f0(y) + '" width="' + f0(ww) + '" height="' + f0(hh) + '" fill="none" stroke="#000" stroke-width="5"/>'; });
  } else if (key === 'arcade'){
    sky('#0a0620', '#241050'); o += P('M0,' + f0(y0 + 20) + ' H' + w + ' V' + h + ' H0Z', '#12082e'); for (k = -8; k <= 8; k++) o += S('M' + f0(w / 2 + k * 14) + ',' + f0(y0 + 20) + ' L' + f0(w / 2 + k * 90) + ',' + h, '#ff3df0', 1.6, .55); for (k = 1; k < 6; k++) o += S('M0,' + f0(y0 + 20 + Math.pow(k / 5, 1.7) * (h - y0)) + ' H' + w, '#3df0ff', 1.6, .5);
    var nc = ['#ff3df0', '#3df0ff', '#ffe23a', '#7aff5a', '#ff7a3a']; for (i = 0; i < 5; i++){ var ax = w * (.02 + i * .195), aw = w * .17, ay = y0 - 150, col = nc[i]; o += P('M' + f0(ax) + ',' + f0(y0 + 50) + ' V' + f0(ay + 30) + ' L' + f0(ax + 8) + ',' + f0(ay) + ' H' + f0(ax + aw - 8) + ' L' + f0(ax + aw) + ',' + f0(ay + 30) + ' V' + f0(y0 + 50) + 'Z', '#1a0f3a', 1, ' stroke="' + col + '" stroke-width="3"') + R(ax + 8, ay + 4, aw - 16, 22, col, .9, 3) + T(ax + aw / 2, ay + 21, 14, '#0a0620', ['GAME', 'COIN', 'FIGHT', 'RACE', 'SHOOT'][i]) + R(ax + 12, ay + 40, aw - 24, 70, '#04041a', 1, 4) + R(ax + 14, ay + 42, aw - 28, 66, col, .22, 3);
      if (i % 2 === 0){ for (k = 0; k < 15; k++) if ([1, 3, 5, 6, 8, 9, 11, 13].indexOf(k) >= 0 || k % 5 === 2) o += R(ax + aw / 2 - 25 + (k % 5) * 10, ay + 58 + Math.floor(k / 5) * 10, 8, 8, col); } else { o += P('M' + f0(ax + aw / 2) + ',' + f0(ay + 50) + ' l18,26 h-36Z', col) + R(ax + aw / 2 - 3, ay + 76, 6, 14, col); }
      o += R(ax + 6, ay + 118, aw - 12, 18, '#2a1a5a', 1, 3) + C(ax + aw * .3, ay + 127, 5, '#fff') + S('M' + f0(ax + aw * .3) + ',' + f0(ay + 127) + ' v-10', '#fff', 2) + C(ax + aw * .6, ay + 127, 4.5, col) + C(ax + aw * .78, ay + 127, 4.5, '#ffe23a'); o += E(ax + aw / 2, y0 + 56, aw * .6, 5, col, .25); }
    for (k = 0; k < 9; k++) o += C(rnd(k + 4) * w, y0 + 70 + rnd(k) * 60, 8, '#ffd23a', .9) + T(rnd(k + 4) * w, y0 + 74 + rnd(k) * 60, 9, '#a87a00', '¥');
  } else if (key === 'office'){
    sky('#7894c8', '#f6d8b0'); o += C(w * .74, y0 - 30, 46, '#fff2c8', .85); var xx = 0; while (xx < w){ var bw = 30 + rnd(xx) * 36, bh = 70 + rnd(xx + 3) * 150, by = y0 + 24 - bh; o += R(xx, by, bw, h - by, 'rgba(24,32,64,' + (.45 + rnd(xx + 7) * .25).toFixed(2) + ')'); for (var wy = by + 8; wy < h - 20; wy += 14) for (var wx = xx + 5; wx < xx + bw - 7; wx += 9) if (rnd(wx * 3 + wy) > .45) o += R(wx, wy, 5, 7, '#ffe8a0', .75); xx += bw + 4; }
    o += P('M' + f0(w * .1) + ',' + f0(y0 + 24) + ' L' + f0(w * .15) + ',' + f0(y0 - 160) + ' L' + f0(w * .2) + ',' + f0(y0 + 24) + 'Z', '#e8402a', .95) + S('M' + f0(w * .15) + ',' + f0(y0 - 190) + ' V' + f0(y0 - 160), '#e8402a', 3); for (k = 1; k < 5; k++) o += S('M' + f0(w * (.103 + k * .01)) + ',' + f0(y0 - 10 - k * 28) + ' H' + f0(w * (.197 - k * .01)), '#fff', 2.5);
    o += R(0, y0 + 24, w, h, D(.35)); var mx = w * .62; o += C(mx, y0 + 18, 15, '#10101c') + R(mx - 20, y0 + 32, 40, 74, '#10101c', 1, 10) + P('M' + f0(mx - 4) + ',' + f0(y0 + 34) + ' l4,24 l4,-24Z', '#d8202a') + R(mx + 22, y0 + 74, 34, 26, '#6a3a1a', 1, 4) + S('M' + f0(mx + 28) + ',' + f0(y0 + 74) + ' q10,-14 20,0', '#222', 3) + R(mx - 14, y0 + 100, 10, 40, '#10101c') + R(mx + 4, y0 + 100, 10, 40, '#10101c'); o += C(w * .86, h * .14, 24, '#fff', .95) + S('M' + f0(w * .86) + ',' + f0(h * .14 - 14) + ' V' + f0(h * .14) + ' L' + f0(w * .86 + 9) + ',' + f0(h * .14 + 5), '#222', 3);
  } else if (key === 'anime'){
    sky('#2a1a5a', '#ff7ab0'); for (k = 0; k < 3; k++) o += P('M' + f0(w * (.2 + k * .3)) + ',0 L' + f0(w * (.2 + k * .3) - 70) + ',' + h + ' H' + f0(w * (.2 + k * .3) + 70) + 'Z', '#fff', .1);
    o += '<g transform="rotate(-8 ' + f0(w / 2) + ' ' + f0(h * .3) + ')">' + R(-20, h * .24, w + 40, 80, '#0a0a14') + (function(){ var s = ''; for (var q = 0; q < 26; q++) s += R(q * 30 + 6, h * .24 + 6, 14, 10, '#f6f6ff', .9, 2) + R(q * 30 + 6, h * .24 + 64, 14, 10, '#f6f6ff', .9, 2); for (q = 0; q < 8; q++) s += R(q * 100 + 20, h * .24 + 20, 84, 40, ['#ff9a6a', '#6ad8ff', '#c87aff', '#ffd23a'][q % 4], .85, 3); return s; })() + '</g>';
    o += '<g transform="rotate(5 ' + f0(w * .3) + ' ' + f0(h * .55) + ')">' + R(w * .08, h * .5, w * .38, h * .3, '#ffe8c0', 1, 6) + C(w * .3, h * .62, 28, '#ff6a4a') + P('M' + f0(w * .08) + ',' + f0(h * .8) + ' L' + f0(w * .22) + ',' + f0(h * .66) + ' L' + f0(w * .32) + ',' + f0(h * .74) + ' L' + f0(w * .46) + ',' + f0(h * .62) + ' V' + f0(h * .8) + 'Z', '#3a5a9a') + '</g>';
    o += '<g transform="rotate(-6 ' + f0(w * .7) + ' ' + f0(h * .6) + ')">' + R(w * .54, h * .46, w * .38, h * .34, '#1a1a3a', 1, 6) + star4(w * .73, h * .63, 40, '#ffe23a', 1, 0) + C(w * .6, h * .54, 3, '#fff') + C(w * .86, h * .72, 3, '#fff') + '</g>';
    o += R(w * .06, h * .84, 110, 56, '#111', 1, 4) + R(w * .06, h * .84, 110, 14, '#f6f6f6') + T(w * .06 + 55, h * .84 + 42, 18, '#fff', 'ACTION') + P('M' + f0(w * .8) + ',' + f0(h * .84) + ' h110 q10,0 10,10 v26 q0,10 -10,10 h-60 l-14,16 v-16 h-36 q-10,0 -10,-10 v-26 q0,-10 10,-10Z', '#fff', 1) + T(w * .8 + 55, h * .84 + 36, 22, '#d8202a', '！！'); for (k = 0; k < 8; k++) o += star4(rnd(k + 2) * w, rnd(k + 22) * h * .9, 6 + rnd(k) * 10, '#ffe9a0', .9, 0);
  } else if (key === 'neon'){
    sky('#0a0620', '#4a0a5a'); stars(8); var xx2 = 0; while (xx2 < w){ var bw2 = 22 + rnd(xx2) * 34, bh2 = 90 + rnd(xx2 + 3) * 200, by2 = y0 + 30 - bh2, nc2 = rnd(xx2 + 11) > .5 ? '#ff3df0' : '#3df0ff'; o += R(xx2, by2, bw2, h - by2, '#0e0a2a', .95) + '<rect x="' + f0(xx2) + '" y="' + f0(by2) + '" width="' + f0(bw2) + '" height="' + f0(h - by2) + '" fill="none" stroke="' + nc2 + '" stroke-width="1.6" opacity=".8"/>'; for (var wy2 = by2 + 8; wy2 < y0 + 20; wy2 += 12) for (var wx2 = xx2 + 4; wx2 < xx2 + bw2 - 6; wx2 += 8) if (rnd(wx2 * 5 + wy2) > .55) o += R(wx2, wy2, 4, 6, nc2, .85); xx2 += bw2 + 5; }
    o += R(w * .56, h * .12, 150, 60, '#150a34', 1, 6) + '<rect x="' + f0(w * .56) + '" y="' + f0(h * .12) + '" width="150" height="60" rx="6" fill="none" stroke="#3df0ff" stroke-width="3"/>' + T(w * .56 + 75, h * .12 + 42, 34, '#ff3df0', '東京') + S('M' + f0(w * .1) + ',' + f0(h * .22) + ' h40 l12,-8 h24', '#ffe23a', 4) + P('M' + f0(w * .3) + ',' + f0(h * .3) + ' l30,-6 l8,6 l-38,8Z', '#fff', .9) + C(w * .3 + 8, h * .3 + 5, 3, '#ff3df0');
    o += R(0, y0 + 30, w, h, '#0a0620'); for (k = -9; k <= 9; k++) o += S('M' + f0(w / 2 + k * 12) + ',' + f0(y0 + 30) + ' L' + f0(w / 2 + k * 80) + ',' + h, '#3df0ff', 1.4, .5); for (k = 1; k < 5; k++) o += S('M0,' + f0(y0 + 30 + Math.pow(k / 4, 1.7) * (h - y0 - 30)) + ' H' + w, '#ff3df0', 1.5, .5); for (k = 0; k < 40; k++) o += S('M' + f0(rnd(k) * w) + ',' + f0(rnd(k + 30) * h) + ' l-5,16', '#9ad8ff', 1.2, .4);
  } else if (key === 'okinawa'){
    sky('#ffa86a', '#ff6a8a'); o += C(w * .5, y0 - 16, 46, '#fff2c0', .95) + E(w * .5, y0 + 24, 36, 5, '#fff2c0', .6) + E(w * .5, y0 + 40, 60, 5, '#fff2c0', .35); for (k = 0; k < 3; k++) o += E(rnd(k + 8) * w, h * .12 + k * 30, 54, 11, '#fff', .55);
    o += R(0, y0 - 6, w, h, '#18b0b8') + R(0, y0 + 30, w, h, '#0f8aa0', .9); for (k = 0; k < 18; k++) o += S('M' + f0(rnd(k) * w) + ',' + f0(y0 + 6 + rnd(k + 5) * 80) + ' q8,-6 16,0 t16,0', '#fff', 2, .5); o += P('M0,' + f0(y0 + 84) + ' Q' + f0(w * .3) + ',' + f0(y0 + 54) + ' ' + f0(w * .6) + ',' + f0(y0 + 80) + ' T' + w + ',' + f0(y0 + 66) + ' V' + h + ' H0Z', '#f6dca0') + S('M0,' + f0(y0 + 84) + ' Q' + f0(w * .3) + ',' + f0(y0 + 54) + ' ' + f0(w * .6) + ',' + f0(y0 + 80) + ' T' + w + ',' + f0(y0 + 66), '#fff', 5, .8);
    o += P('M' + f0(w * .18) + ',' + f0(y0 - 30) + ' L' + f0(w * .22) + ',' + f0(y0 - 30) + ' L' + f0(w * .2) + ',' + f0(y0 - 80) + 'Z', '#fff') + R(w * .19, y0 - 100, 3, 74, '#4a2a1a') + P('M' + f0(w * .12) + ',' + f0(y0 - 26) + ' H' + f0(w * .3) + ' L' + f0(w * .27) + ',' + f0(y0 - 14) + ' H' + f0(w * .15) + 'Z', '#8a4a2a');
    [[.78, 120], [.9, 90]].forEach(function(q, n){ var tx = q[0] * w, ty = h - 20; o += S('M' + f0(tx) + ',' + f0(ty) + ' q' + (n ? -20 : 24) + ',-' + f0(q[1] * .5) + ' ' + (n ? -6 : 8) + ',-' + f0(q[1]), '#6a4a2a', 9); for (k = 0; k < 6; k++){ var ang3 = -2.6 + k * .5 + (n ? .3 : 0); o += S('M' + f0(tx + (n ? -6 : 8)) + ',' + f0(ty - q[1]) + ' q' + f0(Math.cos(ang3) * 46) + ',' + f0(Math.sin(ang3) * 36 - 14) + ' ' + f0(Math.cos(ang3) * 70) + ',' + f0(Math.sin(ang3) * 30 + 22), '#2a8a4a', 7); } o += C(tx + 6, ty - q[1] + 8, 5, '#6a3a1a') + C(tx - 4, ty - q[1] + 10, 5, '#6a3a1a'); });
  } else if (key === 'fuji'){
    sky('#ff9a6a', '#ffe8c0'); o += C(w * .26, h * .3, 44, '#fff6d0', .95); for (k = 0; k < 3; k++) o += E(rnd(k + 8) * w, h * .14 + k * 30, 66, 10, '#fff', .6);
    o += P('M' + f0(w * .1) + ',' + f0(y0 + 10) + ' Q' + f0(w * .3) + ',' + f0(y0 - 20) + ' ' + f0(w * .44) + ',' + f0(y0 - 190) + ' L' + f0(w * .58) + ',' + f0(y0 - 190) + ' Q' + f0(w * .7) + ',' + f0(y0 - 20) + ' ' + f0(w * .92) + ',' + f0(y0 + 10) + 'Z', '#3a4a8a') + P('M' + f0(w * .44) + ',' + f0(y0 - 190) + ' L' + f0(w * .58) + ',' + f0(y0 - 190) + ' L' + f0(w * .64) + ',' + f0(y0 - 130) + ' l-18,-14 l-10,24 l-12,-20 l-14,22 l-14,-12Z', '#fff'); o += P('M' + f0(w * .1) + ',' + f0(y0 + 10) + ' Q' + f0(w * .3) + ',' + f0(y0 - 20) + ' ' + f0(w * .44) + ',' + f0(y0 - 190) + ' L' + f0(w * .5) + ',' + f0(y0 - 190) + ' Q' + f0(w * .4) + ',' + f0(y0 - 30) + ' ' + f0(w * .32) + ',' + f0(y0 + 10) + 'Z', '#2a3a78', .6);
    hills('#2a2a5a', .8, y0 + 8, 10, 2); o += R(0, y0 + 10, w, h, '#7aa0d8', .9); o += P('M' + f0(w * .1) + ',' + f0(y0 + 14) + ' Q' + f0(w * .3) + ',' + f0(y0 + 44) + ' ' + f0(w * .44) + ',' + f0(y0 + 200) + ' L' + f0(w * .58) + ',' + f0(y0 + 200) + ' Q' + f0(w * .7) + ',' + f0(y0 + 44) + ' ' + f0(w * .92) + ',' + f0(y0 + 14) + 'Z', '#3a4a8a', .35); for (k = 0; k < 10; k++) o += S('M' + f0(rnd(k) * w) + ',' + f0(y0 + 20 + rnd(k + 9) * 90) + ' h' + f0(20 + rnd(k) * 30), '#fff', 2, .4);
    o += S('M' + f0(w * .02) + ',' + f0(h * .1) + ' q60,10 120,50 M' + f0(w * .06) + ',' + f0(h * .13) + ' q30,-4 70,-24', '#5a3340', 6); for (k = 0; k < 14; k++) o += C(w * .04 + rnd(k) * 130, h * .1 + rnd(k + 8) * 70, 11 + rnd(k + 2) * 8, ['#ff9fc2', '#ffc2d8', '#ff80ab'][k % 3], .95); for (k = 0; k < 4; k++) o += S('M' + f0(w * (.62 + k * .07)) + ',' + f0(h * (.22 + (k % 2) * .06)) + ' q8,-8 16,0 q8,-8 16,0', '#fff', 3, .9); for (k = 0; k < 9; k++) o += S('M' + f0(w * (.04 + k * .03)) + ',' + h + ' q2,-40 -4,-80', '#3a6a3a', 3, .8);
  }
  var em = [];
  em.forEach(function(e, i2){ var side = i2 % 2, px2 = 8 + rnd(i2 * 5 + 1) * 84, py2 = side ? 80 + rnd(i2 + 7) * 12 : 6 + rnd(i2 + 11) * 14, sz = 24 + rnd(i2 + 21) * 18;
    o += '<text class="gf" x="' + f0(px2 / 100 * w) + '" y="' + f0(py2 / 100 * h) + '" font-size="' + f0(sz) + '" text-anchor="middle" opacity=".8" style="animation-delay:-' + (i2 * 1.3).toFixed(1) + 's">' + e + '</text>'; });
  return o + '</g>';
}
function gnum(c){ return GR[c].length + 2; }
function gsize(c){ var n = gnum(c), nar = GNAR[GSK[c]] ? 1 : 0; return {w: Math.max(560, 90 * (n - 1) + 240) + nar * 120, h: (n > 5 ? 500 : 440) + nar * 60}; }
GW = GEO.W; GH = GEO.H;
var ART = {
  pine:'<path d="M50 4L72 36H60L80 62H64L88 90H12L36 62H20L40 36H28Z"/><rect x="45" y="88" width="10" height="10"/>',
  cloud:'<path d="M20 72a16 16 0 0 1 4-31a22 22 0 0 1 42-6a18 18 0 0 1 14 37Z"/><path d="M30 60q10-8 22-2" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="3"/>',
  mount:'<path d="M0 94L32 32L50 56L68 22L100 94Z"/><path d="M32 32L40 46L32 42L24 46ZM68 22L77 40L68 35L59 40Z" fill="#fff" fill-opacity=".6"/>',
  fuji:'<path d="M0 94L38 20H62L100 94Z"/><path d="M38 20H62L69 34L58 29L50 38L42 29L31 34Z" fill="#fff" fill-opacity=".65"/><path d="M20 94L44 52M80 94L56 52" stroke="#000" stroke-opacity=".12" stroke-width="3"/>',
  torii:'<path d="M2 18Q50 30 98 18V30Q50 42 2 30Z"/><rect x="16" y="40" width="68" height="6"/><rect x="22" y="30" width="9" height="66"/><rect x="69" y="30" width="9" height="66"/><rect x="42" y="30" width="16" height="10"/>',
  pagoda:'<rect x="48" y="0" width="4" height="12"/><path d="M30 24L50 10L70 24Z"/><rect x="38" y="24" width="24" height="9"/><path d="M20 46L50 30L80 46Z"/><rect x="33" y="46" width="34" height="10"/><path d="M10 68L50 48L90 68Z"/><rect x="26" y="68" width="48" height="11"/><path d="M0 94L50 72L100 94Z"/>',
  lantern:'<rect x="40" y="0" width="20" height="7"/><rect x="48" y="7" width="4" height="9"/><ellipse cx="50" cy="52" rx="29" ry="36"/><path d="M24 40H76M22 52H78M24 64H76" stroke="#000" stroke-opacity=".25" fill="none" stroke-width="2.4"/><rect x="38" y="86" width="24" height="9"/>',
  sakura:'<g transform="translate(50 50)"><ellipse cy="-21" rx="13" ry="21"/><ellipse cy="-21" rx="13" ry="21" transform="rotate(72)"/><ellipse cy="-21" rx="13" ry="21" transform="rotate(144)"/><ellipse cy="-21" rx="13" ry="21" transform="rotate(216)"/><ellipse cy="-21" rx="13" ry="21" transform="rotate(288)"/><circle r="6" fill="#ffd45e"/></g>',
  branch:'<path d="M0 92Q30 72 50 54T100 6" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path d="M42 60Q48 40 62 34M66 30Q70 14 84 10" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="26" cy="76" r="8"/><circle cx="50" cy="46" r="9"/><circle cx="68" cy="26" r="8"/><circle cx="90" cy="12" r="7"/><circle cx="58" cy="62" r="6"/><circle cx="38" cy="52" r="6"/><circle cx="80" cy="36" r="5"/>',
  bamboo:'<rect x="12" y="0" width="13" height="100" rx="3"/><rect x="44" y="0" width="13" height="100" rx="3"/><rect x="76" y="0" width="13" height="100" rx="3"/><path d="M10 26H27M10 62H27M42 14H59M42 48H59M42 82H59M74 34H91M74 72H91" stroke="#000" stroke-opacity=".3" stroke-width="3"/><path d="M25 22Q50 8 64 24Q44 32 25 22ZM57 56Q82 42 97 58Q76 66 57 56Z"/>',
  wave:'<g fill="none" stroke="currentColor" stroke-width="5"><path d="M6 84a44 44 0 0 1 88 0"/><path d="M20 84a30 30 0 0 1 60 0"/><path d="M34 84a16 16 0 0 1 32 0"/></g>',
  koi:'<path d="M8 50Q34 20 66 40Q80 46 92 34L84 50L92 66Q80 54 66 60Q34 80 8 50Z"/><circle cx="24" cy="46" r="3.4" fill="#000" fill-opacity=".5"/><path d="M42 40Q48 50 42 60M52 38Q58 50 52 62" fill="none" stroke="#000" stroke-opacity=".22" stroke-width="2.4"/>',
  moon:'<circle cx="50" cy="50" r="40"/><circle cx="36" cy="40" r="7" fill="#000" fill-opacity=".12"/><circle cx="62" cy="62" r="10" fill="#000" fill-opacity=".1"/><circle cx="62" cy="28" r="4" fill="#000" fill-opacity=".1"/>',
  sun:'<circle cx="50" cy="50" r="24"/><path d="M50 6V20M50 80V94M6 50H20M80 50H94M19 19l9 9M72 72l9 9M81 19l-9 9M28 72l-9 9" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>',
  star4:'<path d="M50 0Q55 45 100 50Q55 55 50 100Q45 55 0 50Q45 45 50 0Z"/>',
  flake:'<g stroke="currentColor" stroke-width="5" stroke-linecap="round" fill="none"><path d="M50 4V96M10 27L90 73M10 73L90 27"/><path d="M40 12L50 22L60 12M40 88L50 78L60 88"/></g>',
  house:'<path d="M2 46L50 12L98 46Z"/><rect x="14" y="46" width="72" height="46"/><rect x="40" y="62" width="20" height="30" fill="#000" fill-opacity=".28"/><rect x="20" y="54" width="14" height="14" fill="#fff" fill-opacity=".28"/><rect x="66" y="54" width="14" height="14" fill="#fff" fill-opacity=".28"/>',
  sky:'<rect x="4" y="40" width="20" height="56"/><rect x="28" y="12" width="22" height="84"/><rect x="54" y="30" width="18" height="66"/><rect x="76" y="50" width="20" height="46"/><g fill="#fff" fill-opacity=".4"><rect x="32" y="20" width="4" height="5"/><rect x="40" y="20" width="4" height="5"/><rect x="32" y="34" width="4" height="5"/><rect x="40" y="48" width="4" height="5"/><rect x="58" y="40" width="4" height="5"/><rect x="64" y="52" width="4" height="5"/><rect x="10" y="50" width="4" height="5"/><rect x="82" y="60" width="4" height="5"/><rect x="82" y="74" width="4" height="5"/></g>',
  train:'<rect x="2" y="28" width="96" height="42" rx="15"/><g fill="#fff" fill-opacity=".42"><rect x="12" y="38" width="16" height="12" rx="2"/><rect x="34" y="38" width="16" height="12" rx="2"/><rect x="56" y="38" width="16" height="12" rx="2"/><rect x="78" y="38" width="13" height="12" rx="2"/></g><rect x="2" y="58" width="96" height="4" fill="#000" fill-opacity=".25"/><circle cx="26" cy="76" r="7"/><circle cx="74" cy="76" r="7"/><path d="M0 90H100" stroke="currentColor" stroke-width="4"/>',
  book:'<rect x="6" y="64" width="88" height="18" rx="2"/><rect x="14" y="44" width="72" height="18" rx="2"/><rect x="10" y="24" width="76" height="18" rx="2"/><path d="M16 73H84M22 53H78M18 33H74" stroke="#000" stroke-opacity=".25" stroke-width="2.4"/>',
  film:'<rect x="6" y="34" width="88" height="56" rx="4"/><path d="M6 34L18 10H34L22 34ZM30 34L42 10H58L46 34ZM54 34L66 10H82L70 34ZM78 34L90 10H98L94 34Z" fill-opacity=".75"/><path d="M16 54H84M16 72H58" stroke="#000" stroke-opacity=".3" stroke-width="4"/>',
  cat:'<path d="M22 94Q16 60 34 46L28 14L46 30Q50 29 54 30L72 14L66 46Q84 60 78 94Z"/><circle cx="42" cy="54" r="3.4" fill="#000" fill-opacity=".55"/><circle cx="58" cy="54" r="3.4" fill="#000" fill-opacity=".55"/><path d="M80 88Q98 84 92 60" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round"/>',
  ghost:'<path d="M12 96V46A38 38 0 0 1 88 46V96L75 84L62 96L50 84L38 96L25 84Z"/><ellipse cx="38" cy="46" rx="6" ry="9" fill="#000" fill-opacity=".5"/><ellipse cx="62" cy="46" rx="6" ry="9" fill="#000" fill-opacity=".5"/><ellipse cx="50" cy="66" rx="5" ry="7" fill="#000" fill-opacity=".4"/>',
  mask:'<path d="M8 12L36 30Q50 26 64 30L92 12L86 56Q82 82 50 96Q18 82 14 56Z"/><path d="M26 54Q34 46 42 56M58 56Q66 46 74 54" stroke="#000" stroke-opacity=".5" stroke-width="4" fill="none"/><path d="M44 76L50 82L56 76Z" fill="#000" fill-opacity=".5"/><path d="M18 38L34 46M82 38L66 46" stroke="#fff" stroke-opacity=".6" stroke-width="5"/>',
  shuriken:'<path d="M50 0L58 38L100 50L58 62L50 100L42 62L0 50L42 38Z"/><circle cx="50" cy="50" r="8" fill="#000" fill-opacity=".5"/>',
  robot:'<rect x="22" y="30" width="56" height="46" rx="10"/><rect x="46" y="12" width="8" height="18"/><circle cx="50" cy="9" r="6"/><rect x="30" y="42" width="14" height="12" rx="3" fill="#000" fill-opacity=".5"/><rect x="56" y="42" width="14" height="12" rx="3" fill="#000" fill-opacity=".5"/><rect x="34" y="62" width="32" height="5" fill="#000" fill-opacity=".4"/><rect x="10" y="40" width="9" height="24" rx="3"/><rect x="81" y="40" width="9" height="24" rx="3"/><rect x="30" y="80" width="40" height="15" rx="4"/>',
  planet:'<circle cx="50" cy="50" r="26"/><ellipse cx="50" cy="52" rx="48" ry="12" fill="none" stroke="currentColor" stroke-width="5" transform="rotate(-18 50 50)"/><path d="M30 38Q50 46 70 36" stroke="#000" stroke-opacity=".2" stroke-width="4" fill="none"/>',
  ramen:'<path d="M6 52Q6 94 50 94Q94 94 94 52Z"/><ellipse cx="50" cy="52" rx="44" ry="10" fill-opacity=".65"/><path d="M14 52Q28 40 42 52T70 52T88 50" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="3"/><circle cx="34" cy="48" r="6" fill="#fff" fill-opacity=".55"/><path d="M62 2L80 46M72 0L90 44" stroke="currentColor" stroke-width="4"/>',
  steam:'<g fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"><path d="M28 96q-13-17 0-32t0-32"/><path d="M50 96q-13-17 0-32t0-32"/><path d="M72 96q-13-17 0-32t0-32"/></g>',
  cup:'<path d="M12 38H78V62Q78 92 45 92Q12 92 12 62Z"/><path d="M78 44Q98 44 94 60Q92 72 76 72" fill="none" stroke="currentColor" stroke-width="6"/><path d="M32 28q-8-8 0-15M50 28q-8-8 0-15" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="round"/>',
  joy:'<rect x="12" y="62" width="76" height="32" rx="8"/><rect x="46" y="26" width="8" height="38"/><circle cx="50" cy="22" r="15"/><circle cx="30" cy="78" r="5" fill="#000" fill-opacity=".4"/><circle cx="70" cy="78" r="5" fill="#000" fill-opacity=".4"/>',
  invader:'<rect x="20" y="10" width="10" height="10"/><rect x="70" y="10" width="10" height="10"/><rect x="30" y="20" width="10" height="10"/><rect x="60" y="20" width="10" height="10"/><rect x="20" y="30" width="60" height="10"/><rect x="10" y="40" width="20" height="10"/><rect x="40" y="40" width="20" height="10"/><rect x="70" y="40" width="20" height="10"/><rect x="0" y="50" width="100" height="10"/><rect x="0" y="60" width="10" height="10"/><rect x="20" y="60" width="60" height="10"/><rect x="90" y="60" width="10" height="10"/><rect x="30" y="70" width="10" height="10"/><rect x="60" y="70" width="10" height="10"/>',
  balloon:'<ellipse cx="34" cy="34" rx="23" ry="28"/><ellipse cx="68" cy="40" rx="21" ry="26" fill-opacity=".75"/><path d="M34 62Q40 80 50 96M68 66Q60 82 50 96" stroke="currentColor" stroke-width="3" fill="none"/>',
  firework:'<path d="M50 50V8M50 50L80 20M50 50H92M50 50L80 80M50 50V92M50 50L20 80M50 50H8M50 50L20 20" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><circle cx="50" cy="5" r="4"/><circle cx="83" cy="17" r="4"/><circle cx="95" cy="50" r="4"/><circle cx="83" cy="83" r="4"/><circle cx="50" cy="95" r="4"/><circle cx="17" cy="83" r="4"/><circle cx="5" cy="50" r="4"/><circle cx="17" cy="17" r="4"/>',
  gift:'<rect x="12" y="40" width="76" height="52" rx="4"/><rect x="8" y="28" width="84" height="16" rx="4" fill-opacity=".8"/><rect x="44" y="28" width="12" height="64" fill="#fff" fill-opacity=".45"/><path d="M50 28Q30 4 24 18Q22 30 50 28Q78 30 76 18Q70 4 50 28Z"/>',
  coin:'<circle cx="50" cy="50" r="44"/><rect x="38" y="38" width="24" height="24" fill="#000" fill-opacity=".35"/><circle cx="50" cy="50" r="36" fill="none" stroke="#fff" stroke-opacity=".4" stroke-width="3"/>',
  maple:'<path d="M50 2L58 28L80 18L72 42L98 40L80 58L94 72L66 70L68 98L50 84L32 98L34 70L6 72L20 58L2 40L28 42L20 18L42 28Z"/>',
  fan:'<path d="M50 94L2 40Q50 -6 98 40Z"/><path d="M50 94L14 30M50 94L34 18M50 94L50 14M50 94L66 18M50 94L86 30" stroke="#000" stroke-opacity=".28" stroke-width="2"/>',
  drum:'<ellipse cx="50" cy="30" rx="38" ry="14"/><path d="M12 30V68Q12 84 50 84Q88 84 88 68V30Q88 44 50 44Q12 44 12 30Z"/><path d="M22 50L38 80M78 50L62 80M50 58V84" stroke="#fff" stroke-opacity=".35" stroke-width="3"/>',
  bridge:'<path d="M0 56Q50 18 100 56V64Q50 28 0 64Z"/><path d="M14 54V84M36 40V84M64 40V84M86 54V84" stroke="currentColor" stroke-width="5"/><path d="M0 84H100" stroke="currentColor" stroke-width="5"/>',
  crane:'<path d="M2 60Q36 30 50 50Q62 18 98 10Q70 26 62 52Q82 56 96 72Q66 62 50 68Q28 66 2 60Z"/>',
  castle:'<path d="M8 96V64H22V52H78V64H92V96Z"/><path d="M24 52V40H76V52Z"/><path d="M34 40V28H66V40Z"/><path d="M42 28L50 8L58 28Z"/><path d="M2 52Q22 60 42 52ZM58 52Q78 60 98 52Z" fill-opacity=".85"/><rect x="42" y="74" width="16" height="22" fill="#000" fill-opacity=".35"/>',
  plane:'<path d="M2 54L38 50L62 12H74L62 48L94 44Q100 48 94 52L62 56L74 92H62L38 58L2 62Z"/>',
  umbrella:'<path d="M4 52Q50 -16 96 52Q78 42 63 52Q50 42 37 52Q22 42 4 52Z"/><path d="M50 42V86Q50 98 38 94" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>',
  snowman:'<circle cx="50" cy="72" r="23"/><circle cx="50" cy="40" r="16"/><path d="M50 38L68 42L50 44Z" fill="#ff9a2e"/><circle cx="44" cy="35" r="2.4" fill="#000"/><circle cx="56" cy="35" r="2.4" fill="#000"/><rect x="36" y="18" width="28" height="6"/><rect x="41" y="4" width="18" height="16"/>',
  palm:'<path d="M46 98Q54 60 48 30" stroke="currentColor" stroke-width="7" fill="none"/><path d="M48 30Q20 12 2 30Q28 20 48 30ZM48 30Q72 4 98 20Q72 18 48 30ZM48 30Q30 46 6 56Q34 48 48 30ZM48 30Q66 48 94 52Q66 42 48 30Z"/><circle cx="43" cy="35" r="4"/><circle cx="54" cy="35" r="4"/>',
  heart:'<path d="M50 92Q4 58 10 32Q14 8 34 10Q46 12 50 28Q54 12 66 10Q86 8 90 32Q96 58 50 92Z"/>',
  tatami:'<g fill="none" stroke="currentColor" stroke-width="3.4"><rect x="4" y="12" width="92" height="76"/><path d="M50 12V88M4 50H50"/></g>',
  paw:'<ellipse cx="50" cy="68" rx="21" ry="17"/><ellipse cx="20" cy="42" rx="9" ry="12"/><ellipse cx="40" cy="24" rx="9" ry="12"/><ellipse cx="60" cy="24" rx="9" ry="12"/><ellipse cx="80" cy="42" rx="9" ry="12"/>',
  flame:'<path d="M50 2Q76 30 80 58Q84 94 50 98Q16 94 20 58Q22 40 38 26Q38 44 48 48Q40 22 50 2Z"/>',
  tree:'<rect x="44" y="52" width="12" height="44"/><circle cx="50" cy="34" r="26"/><circle cx="30" cy="48" r="18"/><circle cx="70" cy="48" r="18"/>',
  kite:'<path d="M50 4L86 40L50 76L14 40Z"/><path d="M50 4V76M14 40H86" stroke="#000" stroke-opacity=".25" stroke-width="2.4"/><path d="M50 76Q40 88 52 96" fill="none" stroke="currentColor" stroke-width="3"/>'
};
function artRnd(seed){ var a = seed | 0; return function(){ a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function artG(name, x, y, s, rot, op, col){
  var p = ART[name]; if (!p) return '';
  return '<g transform="translate(' + x.toFixed(0) + ' ' + y.toFixed(0) + ') rotate(' + rot.toFixed(0) + ' ' + (s / 2).toFixed(0) + ' ' + (s / 2).toFixed(0) + ') scale(' + (s / 100).toFixed(3) + ')" opacity="' + op + '" fill="currentColor"' + (col ? ' style="color:' + col + '"' : '') + '>' + p + '</g>';
}
var GDK = {snow:['snowman','flake','pine','cloud','mount'], ramen:['ramen','steam','lantern','cup','fan'], matsuri:['lantern','firework','fan','drum','balloon'], hanami:['sakura','branch','kite','cloud','star4'], dojo:['mount','pine','crane','moon','shuriken'], school:['book','sakura','kite','star4','house'], onsen:['steam','maple','mount','moon','cup'], manga:['book','star4','heart','film','cloud'], arcade:['invader','coin','joy','star4','robot'], anime:['film','star4','robot','planet','heart'], neon:['torii','moon','star4','cloud','planet'], office:['coin','book','train','cup','house'], metro:['train','sky','house','cloud','umbrella'], fuji:['fuji','sakura','cloud','crane','sun'], shinkansen:['train','cloud','mount','plane','sun'], ninja:['shuriken','mask','moon','pine','cloud'], tea:['cup','tatami','bamboo','maple','steam'], torii:['torii','lantern','pine','koi','sakura'], bamboo:['bamboo','cloud','crane','moon','star4'], neko:['cat','paw','heart','cup','star4'], castle:['castle','crane','cloud','pine','sakura'], yokai:['ghost','mask','moon','lantern','flame'], okinawa:['palm','wave','sun','koi','cloud']};
var GDEC = [];
var GN_POS = null;
function gIn(pt, poly){ var c = false, i, j, a, b; for (i = 0, j = poly.length - 1; i < poly.length; j = i++){ a = poly[i]; b = poly[j]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
function gEdge(pt, poly){
  var m = 1e9, i, a, b, dx, dy, t, l;
  for (i = 0; i < poly.length; i++){ a = poly[i]; b = poly[(i + 1) % poly.length]; dx = b[0] - a[0]; dy = b[1] - a[1]; l = dx * dx + dy * dy || 1; t = Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / l)); m = Math.min(m, Math.hypot(pt[0] - a[0] - t * dx, pt[1] - a[1] - t * dy)); }
  return m;
}
function gLayout(){
  if (GN_POS) return; GN_POS = [];
  GR.forEach(function(rs, c){
    var z = GEO.Z[c], N = gnum(c), P = [], i, j, k, cand = [], bb = z.bb, x, y;
    function ok(x, y){ var pts = [[x, y], [x - 64, y - 46], [x + 64, y - 46], [x - 64, y + 88], [x + 64, y + 88], [x, y + 88]], t; for (t = 0; t < pts.length; t++){ if (!gIn(pts[t], z.poly) || gEdge(pts[t], z.poly) < 6) return false; } return true; }
    function dd(a, b){ return Math.max(Math.abs(a[0] - b[0]) / 134, Math.abs(a[1] - b[1]) / 126); }
    for (y = bb[1]; y < bb[1] + bb[3]; y += 14) for (x = bb[0]; x < bb[0] + bb[2]; x += 14) if (ok(x, y)) cand.push([x, y]);
    if (cand.length < N) cand.push([z.cx, z.cy - 20]);
    var nmL = GT[c][0], lw = Math.min(340, 74 + nmL.length * 11.5), lh = 40, lc = null, lbest = 1e18;
    function okL(x, y){ var pts = [[x - lw / 2, y - lh / 2], [x + lw / 2, y - lh / 2], [x - lw / 2, y + lh / 2], [x + lw / 2, y + lh / 2], [x, y]], t; for (t = 0; t < pts.length; t++){ if (!gIn(pts[t], z.poly) || gEdge(pts[t], z.poly) < 8) return false; } return true; }
    for (y = bb[1]; y < bb[1] + bb[3]; y += 12) for (x = bb[0]; x < bb[0] + bb[2]; x += 12) if (okL(x, y)){ var sc2 = y + Math.abs(x - z.cx) * 0.35; if (sc2 < lbest){ lbest = sc2; lc = [x, y]; } }
    if (lc){ var cf = cand.filter(function(q){ return q[0] + 68 < lc[0] - lw / 2 - 12 || q[0] - 68 > lc[0] + lw / 2 + 12 || q[1] + 90 < lc[1] - lh / 2 - 12 || q[1] - 46 > lc[1] + lh / 2 + 12; }); if (cf.length >= N * 4) cand = cf; else lc = null; }
    function minD(pt, set, skip){ var m = 9, t; for (t = 0; t < set.length; t++){ if (t === skip) continue; m = Math.min(m, dd(pt, set[t])); } return m; }
    var c0 = cand[0], bd = 1e18; cand.forEach(function(q){ var d = Math.hypot(q[0] - z.cx, q[1] + 20 - z.cy); if (d < bd){ bd = d; c0 = q; } });
    P.push(c0);
    while (P.length < N){ var bq = cand[0], bm = -1; cand.forEach(function(q){ var m = minD(q, P, -1); if (m > bm){ bm = m; bq = q; } }); P.push(bq); }
    for (var pass = 0; pass < 6; pass++){ for (i = 0; i < N; i++){ var cur = minD(P[i], P, i), bq2 = P[i], bm2 = cur; cand.forEach(function(q){ var m = minD(q, P, i); if (m > bm2 + 1e-6){ bm2 = m; bq2 = q; } }); P[i] = bq2; } }
    var pz = c > 0 ? GEO.Z[c - 1] : {cx: z.cx - 400, cy: z.cy - 400}, rest = P.slice(), ord = [], cur2 = null, bd2 = 1e18;
    rest.forEach(function(q){ var d = Math.hypot(q[0] - pz.cx, q[1] - pz.cy); if (d < bd2){ bd2 = d; cur2 = q; } });
    while (rest.length){ ord.push(cur2); rest.splice(rest.indexOf(cur2), 1); if (!rest.length) break; var nb = null, nd = 1e18; rest.forEach(function(q){ var d = Math.hypot(q[0] - cur2[0], q[1] - cur2[1]); if (d < nd){ nd = d; nb = q; } }); cur2 = nb; }
    P = ord;
    var Pn = P.map(function(q){ return {x: Math.round(q[0]), y: Math.round(q[1])}; }); GN_POS.push(Pn);
    var mnY = Math.min.apply(null, Pn.map(function(q){ return q.y; })), mxY = Math.max.apply(null, Pn.map(function(q){ return q.y; })), off, found = false;
    for (off = 84; off >= 44 && !found; off -= 10){ var cand = [z.cx, mnY - off]; if (gIn(cand, z.poly) && gEdge(cand, z.poly) > 24){ z.lx = cand[0]; z.ly = cand[1]; found = true; } }
    if (!found){ for (off = 84; off >= 44 && !found; off -= 10){ var cb = [z.cx, mxY + off]; if (gIn(cb, z.poly) && gEdge(cb, z.poly) > 24){ z.lx = cb[0]; z.ly = cb[1]; found = true; } } }
    if (!found){ z.lx = z.cx; z.ly = Math.max(z.bb[1] + 40, z.cy - z.r * 0.8); }
    if (lc){ z.lx = lc[0]; z.ly = lc[1]; }
    var rnd = artRnd(c * 977 + 13), kit = GDK[GKEY[c]] || ['star4', 'cloud', 'sakura'], out = [], tries = 0;
    while (out.length < 6 && tries++ < 500){
      var x = z.bb[0] + rnd() * z.bb[2], y = z.bb[1] + rnd() * z.bb[3], pt = [x, y];
      if (!gIn(pt, z.poly)) continue; var e = gEdge(pt, z.poly); if (e < 34 || e > 150) continue;
      if (Pn.some(function(q){ return Math.abs(q.x - x) < 100 && y > q.y - 70 && y < q.y + 118; })) continue;
      if (Math.hypot(z.lx - x, z.ly - y) < 112) continue;
      if (out.some(function(o){ return Math.hypot(o.x - x, o.y - y) < 160; })) continue;
      out.push({n: kit[out.length % kit.length], x: x, y: y, s: 56 + rnd() * 40, r: (rnd() - 0.5) * 50});
    }
    GDEC.push(out);
  });
}
function gpos(i){ var z = GEO.Z[i]; return {x: z.cx, y: z.cy, m: 1}; }
function gnpos(n){ gLayout(); return GN_POS[n.c][n.k]; }
function gFx(){
  var o = ''; if (LITE) return o;
  GR.forEach(function(rs, c){
    var t = GT[c], z = GEO.Z[c], b = z.bb; if (!t[3] || t[3] === 'none') return;
    var d = z.d.replace(/(-?\d+),(-?\d+)/g, function(m, x, y){ return (x - b[0]) + ',' + (y - b[1]); });
    o += '<div id="gfx' + c + '" class="gzfx fx-' + t[3] + '" style="left:' + b[0] + 'px;top:' + b[1] + 'px;width:' + b[2] + 'px;height:' + b[3] + 'px;clip-path:path(\'' + d + '\')"></div>';
  });
  return o;
}
function gZoneSvg(c){
  var t = GT[c], z = GEO.Z[c], b = z.bb, h = t[2], pad = 24, x = b[0] - pad, y = b[1] - pad, w = b[2] + 2 * pad, hh = b[3] + 2 * pad;
  return '<svg class="gzv" id="gzv' + c + '" style="left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;height:' + hh + 'px" viewBox="' + x + ' ' + y + ' ' + w + ' ' + hh + '"><defs><linearGradient id="zg' + c + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(' + h + ',66%,50%)"/><stop offset="1" stop-color="hsl(' + ((h + 45) % 360) + ',60%,30%)"/></linearGradient><clipPath id="zc' + c + '"><path d="' + z.d + '"/></clipPath></defs><g class="gz' + (gFocusC === c ? ' on' : '') + '" id="gz' + c + '"><path class="gzb" d="' + z.d + '" fill="url(#zg' + c + ')" data-act="gpZone" data-c="' + c + '"/>' + gImgTag(c) + '</g></svg>';
}
function gImgTag(c){
  var z = GEO.Z[c], b = z.bb, u = gPhoto(c); if (!u) return '';
  var f = GFOC[gKey(c)] || [0.5, 0.5, 1024, 576], rr = gFitBox(b, f[2], f[3], f), dw = rr.w, dh = rr.h, ox = rr.x, oy = rr.y;
  return '<image class="gzi" clip-path="url(#zc' + c + ')" href="' + u + '" x="' + ox.toFixed(0) + '" y="' + oy.toFixed(0) + '" width="' + dw.toFixed(0) + '" height="' + dh.toFixed(0) + '" preserveAspectRatio="none"/>';
}
function gZones(){
  if (MAPCV) return '';
  var o = '<svg class="gzones" width="' + GW + '" height="' + GH + '" viewBox="0 0 ' + GW + ' ' + GH + '"><defs><linearGradient id="gsea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a4a86"/><stop offset="1" stop-color="#0a1c44"/></linearGradient>', body = '';
  GR.forEach(function(rs, c){
    var t = GT[c], z = GEO.Z[c], b = z.bb, u = gPhoto(c), h = t[2];
    o += '<linearGradient id="zg' + c + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(' + h + ',66%,50%)"/><stop offset="1" stop-color="hsl(' + ((h + 45) % 360) + ',60%,30%)"/></linearGradient>';
    if (u) o += '<clipPath id="zc' + c + '"><path d="' + z.d + '"/></clipPath>';
    body += '<g class="gz" id="gz' + c + '"><path class="gzb" d="' + z.d + '" fill="url(#zg' + c + ')" data-act="gpZone" data-c="' + c + '"/>' + (u ? (LITE ? '<g class="gzim" id="gzim' + c + '"></g>' : gImgTag(c)) : '') + '</g>';
  });
  return o + '</defs><rect width="' + GW + '" height="' + GH + '" fill="url(#gsea)"/><path d="' + GEO.coast + '" fill="none" stroke="#bfe6ff" stroke-opacity=".14" stroke-width="90" stroke-linejoin="round"/><path d="' + GEO.coast + '" fill="none" stroke="#bfe6ff" stroke-opacity=".22" stroke-width="36" stroke-linejoin="round"/>' + body + '<path d="' + GEO.coast + '" fill="none" stroke="#eaf6ff" stroke-width="6" stroke-linejoin="round" pointer-events="none"/></svg>';
}
function gFarDraw(){
  var cv = document.getElementById('gfar'); if (!cv || !cv.getContext || !window.Path2D) return; var ctx = cv.getContext('2d'), k = cv.width / GW;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  var g = ctx.createLinearGradient(0, 0, 0, GH); g.addColorStop(0, '#1a4a86'); g.addColorStop(1, '#0a1c44'); ctx.fillStyle = g; ctx.fillRect(0, 0, GW, GH);
  var cp = new Path2D(GEO.coast); ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(191,230,255,.14)'; ctx.lineWidth = 90; ctx.stroke(cp); ctx.strokeStyle = 'rgba(191,230,255,.22)'; ctx.lineWidth = 36; ctx.stroke(cp);
  GR.forEach(function(rs, c){
    var z = GEO.Z[c], h = GT[c][2], pp = new Path2D(z.d), gr = ctx.createLinearGradient(z.bb[0], z.bb[1], z.bb[0] + z.bb[2], z.bb[1] + z.bb[3]);
    gr.addColorStop(0, 'hsl(' + h + ',66%,50%)'); gr.addColorStop(1, 'hsl(' + ((h + 45) % 360) + ',60%,30%)'); ctx.fillStyle = gr; ctx.fill(pp); ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 8; ctx.stroke(pp);
  });
  ctx.strokeStyle = '#eaf6ff'; ctx.lineWidth = 6; ctx.stroke(cp);
}
function gcurve(a, b){
  var dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dx) > Math.abs(dy) * 0.5) return 'M' + a.x + ',' + a.y + ' C' + (a.x + dx / 2) + ',' + a.y + ' ' + (b.x - dx / 2) + ',' + b.y + ' ' + b.x + ',' + b.y;
  return 'M' + a.x + ',' + a.y + ' C' + a.x + ',' + (a.y + dy / 2) + ' ' + b.x + ',' + (b.y - dy / 2) + ' ' + b.x + ',' + b.y;
}
function gblob(i, w, h){
  var M = 28, L = 5 + (i * 3) % 7, amp = 0.07 + ((i * 5) % 6) * 0.03, ph = i * 1.3, P = [], k, m = function(a, b){ return ((a[0] + b[0]) / 2).toFixed(1) + ',' + ((a[1] + b[1]) / 2).toFixed(1); };
  for (k = 0; k < M; k++){ var a = k / M * 6.2832, r = 0.84 + amp * Math.sin(L * a + ph) + 0.05 * Math.sin(2 * a + ph * 2); P.push([w / 2 + Math.cos(a) * w / 2 * 0.96 * r, h / 2 + Math.sin(a) * h / 2 * 0.96 * r]); }
  var d = 'M' + m(P[M - 1], P[0]);
  for (k = 0; k < M; k++) d += ' Q' + P[k][0].toFixed(1) + ',' + P[k][1].toFixed(1) + ' ' + m(P[k], P[(k + 1) % M]);
  return d + 'Z';
}
function gVocab(c){
  var info = pathInfo(), s = 0, t = 0;
  info.nodes.forEach(function(l){ if (l.type === 'lvl' && l.nd.ch === c + 1){ s += l.seen; t += l.total; } });
  return t ? Math.round(s / t * 100) : 0;
}
function gCur(){ for (var i = 0; i < GN.length; i++) if (!gpS().done[GN[i].id]) return i; return -1; }
var GSHP = ['circle', 'hex', 'diamond', 'star', 'oct', 'flower', 'pent', 'squircle'];
var gSeen = false, gMid = null, gLastI = -1, gLastS = -1, gNear = null, gHudC = -2, gFocusC = -1;
function gStarsOut(id, sc, g){
  var red = (g.listen && g.listen[id]) || /-s$/.test(id), h = '', i;
  for (i = 1; i <= 3; i++) h += '<i class="' + (i <= sc ? (red ? 'rd' : 'on') : '') + '">★</i>';
  return '<span class="gsr">' + h + '</span>';
}
function gProgHTML(g){
  var tot = GN.length, dn = 0, st = 0, seg = '';
  GR.forEach(function(rs, c){
    var n = GN.filter(function(x){ return x.c === c; }), d = n.filter(function(x){ return g.done[x.id]; }).length;
    dn += d; n.forEach(function(x){ if (g.done[x.id]) st += Math.max(1, Math.min(3, (g.stars && g.stars[x.id]) || 3)); });
    seg += '<i class="' + (d >= n.length ? 'full' : '') + '" style="--p:' + Math.round(d / n.length * 100) + '%;--h:' + GT[c][2] + '" title="' + esc(GT[c][0]) + ': ' + d + '/' + n.length + '"></i>';
  });
  return '<div class="gprog"><div class="gpt"><b>Путь грамматики</b><span>Пройдено ' + dn + ' из ' + tot + ' · ⭐ ' + st + ' из ' + tot * 3 + '</span></div><div class="gpseg">' + seg + '</div></div>';
}
function renderGPath(){
  gBgCheck();
  var stray = document.querySelector('body > #gmap'); if (stray) stray.parentNode.removeChild(stray);
  gph = null; document.body.classList.remove('gfull'); gLayout(); gNear = null; gMid = null; gLastI = gLastS = -1; gHudC = -2; gLv = -1;
  var cur = gCur(), g = gpS(), i, paths = '', nodes = '', labels = '';
  var hero = cur >= 0 ? (function(){ var n = GN[cur], t = GT[n.c]; return '<button class="ghero" style="--h:' + t[2] + '" data-act="gpOpen" data-id="' + n.id + '"><small>▶ Продолжить путь грамматики</small><b>Глава ' + (n.c + 1) + ' · ' + t[0] + '</b><span>' + gnTitle(n) + '</span></button>'; })() : '<div class="ghero"><b>Вся грамматика пройдена!</b></div>';
  gPC = []; gNC = [];
  for (i = 1; i < GN.length; i++){ var pd = gcurve(gnpos(GN[i - 1]), gnpos(GN[i])), dn = g.done[GN[i - 1].id], sg = '<path class="gps' + (dn ? ' gdone' : '') + '" d="' + pd + '"/><path class="' + (dn ? 'gdone' : '') + '" d="' + pd + '"/>'; paths += sg; gPC[GN[i].c] = (gPC[GN[i].c] || '') + sg; }
  GR.forEach(function(rs, c){
    var z = GEO.Z[c], t = GT[c], dn = GN.filter(function(n){ return n.c === c && g.done[n.id]; }).length;
    labels += '<div class="gzl gze" style="left:' + z.cx + 'px;top:' + z.cy + 'px;--h:' + t[2] + '"><div class="gzli" data-act="gpZone" data-c="' + c + '"><span class="e">' + t[1] + '</span>' + (dn > 0 ? '<small class="gzp' + (dn >= gnum(c) ? ' full' : '') + '">' + (dn >= gnum(c) ? '✓' : dn + '/' + gnum(c)) + '</small>' : '') + '</div></div><div class="gzl gzt" style="left:' + z.lx + 'px;top:' + z.ly + 'px;--h:' + t[2] + '"><div class="gzli2" data-act="gpZone" data-c="' + c + '"><b>' + (c + 1) + '</b><span>' + esc(t[0]) + '</span>' + (dn > 0 ? '<i class="gzp2' + (dn >= gnum(c) ? ' full' : '') + '">' + (dn >= gnum(c) ? '✓ пройдена' : dn + '/' + gnum(c)) + '</i>' : '') + '</div></div>';
  });
  GN.forEach(function(n, idx){
    var q = gnpos(n), t = GT[n.c], st = g.done[n.id] ? 'done' : (idx > cur && cur >= 0 ? 'lk' : 'cu'), sh = n.t === 'b' ? 'shield' : (n.t === 's' ? 'story' : GSHP[n.c % 8]);
    var sc = g.done[n.id] ? Math.max(1, Math.min(3, (g.stars && g.stars[n.id]) || 3)) : 0, num = n.t === 'b' ? '∑' : (n.t === 's' ? '📖' : (n.r + 1)), stars = '', so = st === 'done' ? gStarsOut(n.id, sc, g) : '';
    var nh = '<div class="gnw s-' + sh + (so ? ' hs' : '') + '" style="left:' + q.x + 'px;top:' + q.y + 'px;--h:' + t[2] + '"><button class="gn s-' + sh + ' ' + st + '" ' + (st === 'lk' ? 'disabled ' : '') + 'data-act="gpOpen" data-id="' + n.id + '"><span class="gnn">' + num + '</span>' + stars + '</button>' + so + (n.t === 'b' ? '' : (n.t === 's' ? '<i class="gbadge">' + t[1] + '</i>' : '<i class="gbadge">' + t[1] + '</i>')) + (g.listen && g.listen[n.id] ? '<i class="glis">🎧</i>' : '') + '<em>' + (n.t === 'b' ? 'Обобщение' : (n.t === 's' ? 'История' : esc(GR[n.c][n.r][0]))) + '</em></div>';
    nodes += nh; gNC[n.c] = (gNC[n.c] || '') + nh;
  });
  $('#app').innerHTML = hero + '<div class="gtools"><button class="btn sec sm" data-act="gpCenter">К текущему</button><button class="btn sec sm" data-act="gpFit">🗺 Вся карта</button><button class="btn sec sm" data-act="gpFuri">ふりがな: ' + (g.furi ? 'вкл' : 'выкл') + '</button><span class="muted small">Нажмите на главу, чтобы приблизить</span></div>' + gProgHTML(g) + '<div id="gmap">' + '<canvas id="gcv" class="gcv"></canvas>' + '<div id="gworld" style="' + 'width:0;height:0' + '">' + gFx() + '<svg class="gpaths" ' + 'width="1" height="1" style="overflow:visible"' + '>' + GR.map(function(r, c){ return '<g id="gpz' + c + '"></g>'; }).join('') + '</svg>' + labels + '<div class="gnodes">' + GR.map(function(r, c){ return '<div class="gnz" id="gnz' + c + '"></div>'; }).join('') + '</div></div><div class="ghud" id="ghud"></div><div class="gzc"><button data-act="gpZin" aria-label="Приблизить">＋</button><button data-act="gpZout" aria-label="Отдалить">－</button><button data-act="gpFull" aria-label="Вся карта">⤢</button></div></div>';
  gcvInit();
  gpBind();
  if (!gSeen){ gSeen = true; gz = gpMinZ(); gpan.x = gpan.y = 0; }
  gpApply(); try { gpVirt(); } catch (er) {}
  if (gFocusC >= 0){ var e0 = $('#gz' + gFocusC); if (e0) e0.classList.add('on'); }
}
var gPC = [], gNC = [], gVirtT = 0;
// Лёгкий режим: DOM уровней, линий и фоновых картинок создаётся только для видимых глав
function gpVirt(){
  var m = $('#gmap'); if (!m) return;
  var vw = m.clientWidth, vh = m.clientHeight, mg = Math.max(520, 1.1 * Math.max(vw, vh) / gz);
  var x0 = -gpan.x / gz - mg, y0 = -gpan.y / gz - mg, x1 = x0 + vw / gz + 2 * mg, y1 = y0 + vh / gz + 2 * mg;
  GEO.Z.forEach(function(z, c){
    var b = z.bb, isVis = !(b[0] > x1 || b[0] + b[2] < x0 || b[1] > y1 || b[1] + b[3] < y0);
    var en = $('#gnz' + c), ep = $('#gpz' + c), wn = isVis && gz >= 0.42;
    if (en){ if (wn && !en.firstChild){ en.innerHTML = gNC[c] || ''; if (ep) ep.innerHTML = gPC[c] || ''; } else if (!wn && en.firstChild){ en.innerHTML = ''; if (ep) ep.innerHTML = ''; } }
  });
}
/* ---- Лёгкий режим: карта рисуется на одном canvas размером с экран (без гигантских слоёв) ---- */
var gCv = null, gCtx = null, gDpr = 1, gImgs = {}, gImgOrder = [], gPath2D = null, gGrad = {}, gTwRaf = 0, gBase = null;
function gcvInit(){
  gCv = $('#gcv'); if (!gCv) return; gCtx = gCv.getContext('2d', {alpha: false}); gDpr = Math.min(window.devicePixelRatio || 1, 2); gGrad = {};
  if (!gPath2D && window.Path2D) gPath2D = {coast: new Path2D(GEO.coast), z: GEO.Z.map(function(z){ return new Path2D(z.d); })};
  if (!gBase) gcvBase();
  gZWarm();
}
// море и мягкое свечение у берега рисуются один раз в маленький холст — в кадре это одна дешёвая вставка
function gcvBase(){
  var k = 0.12, cv = document.createElement('canvas'); cv.width = Math.round(GW * k); cv.height = Math.round(GH * k);
  var c = cv.getContext('2d'); c.setTransform(k, 0, 0, k, 0, 0);
  var g = c.createLinearGradient(0, 0, 0, GH); g.addColorStop(0, '#1a4a86'); g.addColorStop(1, '#0a1c44'); c.fillStyle = g; c.fillRect(0, 0, GW, GH);
  if (gPath2D){ c.lineJoin = 'round'; c.strokeStyle = 'rgba(191,230,255,.14)'; c.lineWidth = 90; c.stroke(gPath2D.coast); c.strokeStyle = 'rgba(191,230,255,.22)'; c.lineWidth = 36; c.stroke(gPath2D.coast); }
  gBase = cv;
}

// режим 5-го элемента GFOC = 1: (fx,fy) — это точка интереса, её ставим в центр зоны
function gFitBox(b, iw, ih, f){
  var sc = Math.max(b[2] / iw, b[3] / ih), dw = iw * sc, dh = ih * sc, ox, oy;
  if (f[4]){
    ox = b[0] + b[2] / 2 - f[0] * dw; oy = b[1] + b[3] / 2 - f[1] * dh;
    ox = Math.min(b[0], Math.max(b[0] + b[2] - dw, ox)); oy = Math.min(b[1], Math.max(b[1] + b[3] - dh, oy));
  } else { ox = b[0] - (dw - b[2]) * f[0]; oy = b[1] - (dh - b[3]) * f[1]; }
  return {x: ox, y: oy, w: dw, h: dh};
}
// Кэш фонов глав: картинка один раз декодируется, обрезается по контуру зоны и хранится готовым маленьким битмапом.
// В кадре остаётся одна дешёвая вставка, без clip и без перекодирования base64.
var gZB = {}, gZQ = [], gZRun = false;
function gZBake(c, cb){
  var fired = false, tmo = setTimeout(function(){ if (!fired){ gZB[c] = {ok: false, fail: 1}; done(); } }, 7000);
  function done(){ if (fired) return; fired = true; clearTimeout(tmo); cb(); }
  var u = gPhoto(c); if (!u || !gPath2D){ gZB[c] = {ok: false, fail: 1}; return done(); }
  var im = new Image();
  im.onerror = function(){ gZB[c] = {ok: false, fail: 1}; done(); };
  im.onload = function(){
    var fin = function(){
      try {
        var z = GEO.Z[c], b = z.bb, pad = 10, k = Math.min(1, (LITE ? 560 : 760) / Math.max(b[2], b[3])), cv = document.createElement('canvas');
        cv.width = Math.ceil((b[2] + 2 * pad) * k); cv.height = Math.ceil((b[3] + 2 * pad) * k);
        var x = cv.getContext('2d'); x.setTransform(k, 0, 0, k, (pad - b[0]) * k, (pad - b[1]) * k); x.clip(gPath2D.z[c]);
        var f = GFOC[gKey(c)] || [0.5, 0.5, 1024, 576], iw = im.naturalWidth || f[2], ih = im.naturalHeight || f[3], r = gFitBox(b, iw, ih, f);
        x.drawImage(im, r.x, r.y, r.w, r.h);
        gZB[c] = {ok: true, cv: cv, x: b[0] - pad, y: b[1] - pad, w: cv.width / k, h: cv.height / k};
      } catch (e) { gZB[c] = {ok: false, fail: 1}; }
      im.onload = null; im.onerror = null; done();
    };
    if (im.decode) im.decode().then(fin, fin); else fin();
  };
  im.src = u;
}
function gZReq(c, front){ if (gZB[c]) return; gZB[c] = {ok: false, pend: 1}; if (front) gZQ.unshift(c); else gZQ.push(c); gZPump(); }
function gZPump(){
  if (gZRun || !gZQ.length) return; gZRun = true;
  var c = gZQ.shift();
  gZBake(c, function(){ gZRun = false; if (view === 'gpath') gpApply(); setTimeout(gZPump, 24); });
}
function gZWarm(){
  if (!gPath2D) return; var cur = gCur(), cc = GN[cur < 0 ? GN.length - 1 : cur].c, z0 = GEO.Z[cc];
  GEO.Z.map(function(z, c){ return {c: c, d: Math.hypot(z.cx - z0.cx, z.cy - z0.cy)}; }).sort(function(a, b){ return a.d - b.d; }).forEach(function(o){ gZReq(o.c, false); });
}
var _bgWarned = false;
function gBgCheck(){
  if (_bgWarned) return; var miss = [];
  GKEY.forEach(function(k, c){ if (!gPhoto(c)) miss.push(c + 1); });
  if (!miss.length) return; _bgWarned = true;
  var d = document.createElement('div'); d.id = 'verwarn';
  d.innerHTML = '<span>⚠ Нет фонов у глав: <b>' + miss.join(', ') + '</b>. Положите в папку приложения новые <b>data-images.js</b> и <b>app.js</b> (оба из одного комплекта) и нажмите Ctrl+F5.</span><button type="button" aria-label="Закрыть">✕</button>';
  d.querySelector('button').onclick = function(){ if (d.parentNode) d.parentNode.removeChild(d); };
  document.body.insertBefore(d, document.body.firstChild);
}
function gcvImage(c, keep){
  var o = gImgs[c]; if (o) return o.ok ? o.im : null;
  var u = gPhoto(c); if (!u) return null;
  var im = new Image(), rec = {im: im, ok: false}; gImgs[c] = rec; gImgOrder.push(c);
  im.onerror = function(){ rec.ok = false; };
  im.onload = function(){ var fin = function(){ rec.ok = true; gpApply(); }; if (im.decode) im.decode().then(fin, fin); else fin(); };
  im.src = u;
  var lim = LITE ? 8 : 12, guard = gImgOrder.length;
  while (gImgOrder.length > lim && guard-- > 0){ var oc = gImgOrder.shift(); if (keep[oc]){ gImgOrder.push(oc); continue; } var r = gImgs[oc]; if (r){ r.im.onload = null; r.im.src = ''; delete gImgs[oc]; } }
  return null;
}
function gcvDraw(){
  var m = $('#gmap'); if (!m || !gCv || !gCtx || !gPath2D) return;
  var w = Math.round(m.clientWidth * gDpr), h = Math.round(m.clientHeight * gDpr); if (!w || !h) return;
  if (gCv.width !== w || gCv.height !== h){ gCv.width = w; gCv.height = h; gGrad = {}; }
  var ctx = gCtx, k = gDpr * gz;
  ctx.setTransform(k, 0, 0, k, gpan.x * gDpr, gpan.y * gDpr);
  ctx.fillStyle = '#0a1c44'; ctx.fillRect(-gpan.x / gz, -gpan.y / gz, m.clientWidth / gz, m.clientHeight / gz);
  if (gBase) ctx.drawImage(gBase, 0, 0, GW, GH);
  var x0 = -gpan.x / gz, y0 = -gpan.y / gz, x1 = x0 + m.clientWidth / gz, y1 = y0 + m.clientHeight / gz;
  ctx.lineJoin = 'round';
  var op = gz >= 0.36 ? 1 : (gz >= 0.26 ? 0.75 : (gz >= 0.17 ? 0.35 : 0)), vis = [], keep = {}, cxm = (x0 + x1) / 2, cym = (y0 + y1) / 2;
  GEO.Z.forEach(function(z, c){ var b = z.bb; if (b[0] > x1 || b[0] + b[2] < x0 || b[1] > y1 || b[1] + b[3] < y0) return; vis.push({c: c, d: Math.hypot(z.cx - cxm, z.cy - cym)}); });
  if (op > 0){ vis.sort(function(p, q){ return p.d - q.d; }); vis.slice(0, LITE ? 6 : 9).forEach(function(v){ keep[v.c] = 1; }); }
  vis.forEach(function(v){
    var c = v.c, z = GEO.Z[c], b = z.bb, hue = GT[c][2], pth = gPath2D.z[c], gr = gGrad[c];
    if (!gr){ gr = ctx.createLinearGradient(b[0], b[1], b[0] + b[2], b[1] + b[3]); gr.addColorStop(0, 'hsl(' + hue + ',66%,50%)'); gr.addColorStop(1, 'hsl(' + ((hue + 45) % 360) + ',60%,30%)'); gGrad[c] = gr; }
    ctx.fillStyle = gr; ctx.fill(pth);
    var bm = gZB[c]; if (!bm) gZReq(c, true); else if (bm.ok && op > 0){ ctx.globalAlpha = op; ctx.drawImage(bm.cv, bm.x, bm.y, bm.w, bm.h); ctx.globalAlpha = 1; }
    else if (bm.fail && op > 0){ var dim = gcvImage(c, {}); if (dim){ var df = GFOC[gKey(c)] || [0.5, 0.5, 1024, 576], dr = gFitBox(b, dim.naturalWidth || df[2], dim.naturalHeight || df[3], df); ctx.save(); ctx.clip(pth); ctx.globalAlpha = op; ctx.drawImage(dim, dr.x, dr.y, dr.w, dr.h); ctx.restore(); } }
    ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 8; ctx.stroke(pth);
  });
  if (gFocusC >= 0 && gPath2D.z[gFocusC]){ ctx.strokeStyle = '#ffd54a'; ctx.lineWidth = 14; ctx.stroke(gPath2D.z[gFocusC]); }
}
// плавный переход камеры: в лёгком режиме масштаб и центр интерполируются, canvas и узлы двигаются синхронно
function gpTween(tz, cxw, cyw){
  var m = $('#gmap'); if (!m) return;
  if (gTwRaf){ cancelAnimationFrame(gTwRaf); gTwRaf = 0; }
  var vw = m.clientWidth, vh = m.clientHeight, z0 = gz, c0x = (vw / 2 - gpan.x) / gz, c0y = (vh / 2 - gpan.y) / gz, t0 = 0, D = 520;
  function step(now){
    if (!$('#gmap')){ gTwRaf = 0; return; }
    if (!t0) t0 = now; var t = Math.min(1, (now - t0) / D), e = 1 - Math.pow(1 - t, 3);
    gz = Math.exp(Math.log(z0) + (Math.log(tz) - Math.log(z0)) * e);
    var cx = c0x + (cxw - c0x) * e, cy = c0y + (cyw - c0y) * e; gpan.x = vw / 2 - cx * gz; gpan.y = vh / 2 - cy * gz;
    gpApplyNow(); gTwRaf = t < 1 ? requestAnimationFrame(step) : 0;
  }
  gTwRaf = requestAnimationFrame(step);
}
function gpHud(m){
  var vw = m.clientWidth, vh = m.clientHeight, wx = (vw / 2 - gpan.x) / gz, wy = (vh / 2 - gpan.y) / gz, best = -1, bd = 1e18, c, z, d;
  if (gNear){
    for (c = 0; c < GEO.Z.length; c++){ z = GEO.Z[c]; d = (z.cx - wx) * (z.cx - wx) + (z.cy - wy) * (z.cy - wy); if (gIn([wx, wy], z.poly)) d -= 1e12; if (d < bd){ bd = d; best = c; } }
  }
  if (best === gHudC) return; gHudC = best; var h = $('#ghud'); if (!h) return;
  h.textContent = best < 0 ? 'Япония · нажмите на главу' : GT[best][1] + ' Глава ' + (best + 1) + ' · ' + GT[best][0];
}
var gPend = false, gHudT = 0, gLv = -1;
var gMovT = 0;
function gpApply(){ var mm = $('#gmap'); if (mm){ if (!gMovT){ mm.classList.add('gmoving'); document.body.classList.add('gbusy'); } clearTimeout(gMovT); gMovT = setTimeout(function(){ gMovT = 0; var m2 = $('#gmap'); if (m2) m2.classList.remove('gmoving'); document.body.classList.remove('gbusy'); }, 170); } if (gPend) return; gPend = true; requestAnimationFrame(function(){ gPend = false; gpApplyNow(); }); }
function gpApplyNow(){
  var m = $('#gmap'), w = $('#gworld'); if (!m || !w) return;
  var sw = GW * gz, sh = GH * gz, vw = m.clientWidth, vh = m.clientHeight;
  gpan.x = sw <= vw ? (vw - sw) / 2 : Math.min(0, Math.max(vw - sw, gpan.x));
  gpan.y = sh <= vh ? (vh - sh) / 2 : Math.min(0, Math.max(vh - sh, gpan.y));
  w.style.transform = 'translate3d(' + gpan.x + 'px,' + gpan.y + 'px,0) scale(' + gz + ')';
  gcvDraw();
  var lv = gz >= 0.36 ? 3 : (gz >= 0.26 ? 2 : (gz >= 0.17 ? 1 : 0)); if (lv !== gLv){ gLv = lv; m.classList.remove('gi0', 'gi1', 'gi2', 'gi3'); m.classList.add('gi' + lv); }
  var ls = Math.round(Math.min(9, Math.max(1, 0.8 / gz)) * 2) / 2; if (ls !== gLastS){ gLastS = ls; w.style.setProperty('--ls', ls); }
  var nr = gz >= 0.42; if (nr !== gNear){ gNear = nr; m.classList.toggle('gnear', nr); }
  var md = gz >= 0.3; if (md !== gMid){ gMid = md; m.classList.toggle('gmid', md); }
  var now = Date.now(); if (now - gHudT > 140){ gHudT = now; try { gpHud(m); } catch (er) {} }
  clearTimeout(gVirtT); gVirtT = setTimeout(function(){ try { gpVirt(); } catch (er) {} }, 30);
}
function gpGlide(){ var w0 = $('#gworld'); if (w0){ w0.classList.add('glide'); setTimeout(function(){ w0.classList.remove('glide'); }, 850); } }
function gpFocus(c){
  var m = $('#gmap'); if (!m) return; gpZoomCancel(); var z = GEO.Z[c], vw = m.clientWidth, vh = m.clientHeight;
  var fit = Math.min(vw / (z.bb[2] + 140), vh / (z.bb[3] + 200)), tz = Math.max(0.85, Math.min(1.3, fit)); gFocusC = c;
  var old = m.querySelector('.gz.on'); if (old) old.classList.remove('on'); var e = $('#gz' + c); if (e) e.classList.add('on');
  var rn = m.querySelector('.gzfx.run'); if (rn) rn.classList.remove('run'); var f2 = $('#gfx' + c); if (f2) f2.classList.add('run');
  gpTween(tz, z.cx, z.cy);
}
function gpFit(){
  var m = $('#gmap'); if (!m) return; gpZoomCancel(); gFocusC = -1;
  var old = m.querySelector('.gz.on'); if (old) old.classList.remove('on'); var rn = m.querySelector('.gzfx.run'); if (rn) rn.classList.remove('run');
  gpTween(gpMinZ(), GW / 2, GH / 2);
}
function gpCenter(){ var cur = gCur(); gpFocus(GN[cur < 0 ? GN.length - 1 : cur].c); }
var gph = null, gz = 1, gptr = {}, gpinch = null, gv = {x: 0, y: 0}, gRaf = 0, gOnce = false, gd = null, gsave = null;
function gpFling(){
  gv.x *= 0.95; gv.y *= 0.95; gpan.x += gv.x; gpan.y += gv.y; gpApply();
  gRaf = (Math.abs(gv.x) + Math.abs(gv.y) > 0.3 && view === 'gpath') ? requestAnimationFrame(gpFling) : 0;
}
function gpMinZ(){ var m = $('#gmap'); return m ? Math.min(m.clientWidth / GW, m.clientHeight / GH) : 0.1; }
var GZMAX = 2.4, gZT = 0, gZRaf = 0;
function gpZoomAt(f, cx, cy){
  if (!isFinite(f) || f <= 0 || !gz) return;
  var nz = Math.max(gpMinZ(), Math.min(GZMAX, gz * f));
  if (!isFinite(nz) || nz <= 0) return;
  gpan.x = cx - (cx - gpan.x) * nz / gz; gpan.y = cy - (cy - gpan.y) * nz / gz; gz = nz; gpApply();
}
// Кнопки ＋/－: цель масштаба накапливается (с ограничением диапазона), а сам зум идёт одной плавной анимацией —
// быстрые повторные нажатия не плодят работу и не запускают отрисовку по нескольку раз за кадр
var gZA = null;
function gpZoomStep(dir){
  var m = $('#gmap'); if (!m) return;
  var base = gZRaf ? gZT : gz, nt = Math.max(gpMinZ(), Math.min(GZMAX, base * (dir > 0 ? 1.4 : 1 / 1.4)));
  if (!isFinite(nt) || Math.abs(nt - base) < 1e-6) return;
  gZT = nt;
  if (dir > 0 && !gZRaf){
    // если центр экрана над морем, плавно подтягиваем его к ближайшей главе, чтобы зум не уходил в пустоту
    var cx0 = (m.clientWidth / 2 - gpan.x) / gz, cy0 = (m.clientHeight / 2 - gpan.y) / gz, inside = false, best = null, bd = 1e18;
    GEO.Z.forEach(function(z){ if (!inside && gIn([cx0, cy0], z.poly)) inside = true; var d = Math.hypot(z.cx - cx0, z.cy - cy0); if (d < bd){ bd = d; best = z; } });
    gZA = (!inside && best) ? {x: best.cx, y: best.cy} : null;
  }
  if (gZRaf) return;
  gZRaf = requestAnimationFrame(function tick(){
    var mm = $('#gmap'); if (!mm || view !== 'gpath'){ gZRaf = 0; gZA = null; return; }
    var d = gZT - gz, vw = mm.clientWidth, vh = mm.clientHeight;
    if (Math.abs(d) / gZT < 0.004){ gpZoomAt(gZT / gz, vw / 2, vh / 2); gZRaf = 0; gZA = null; return; }
    gpZoomAt((gz + d * 0.35) / gz, vw / 2, vh / 2);
    if (gZA){ var cxw = (vw / 2 - gpan.x) / gz, cyw = (vh / 2 - gpan.y) / gz; gpan.x += (cxw - gZA.x) * gz * 0.22; gpan.y += (cyw - gZA.y) * gz * 0.22; }
    gZRaf = requestAnimationFrame(tick);
  });
}
function gpZoomCancel(){ if (gZRaf){ cancelAnimationFrame(gZRaf); gZRaf = 0; } if (gTwRaf){ cancelAnimationFrame(gTwRaf); gTwRaf = 0; } }
function gpToggleFull(){
  var m = $('#gmap'); if (!m) return;
  var on = !m.classList.contains('full'), b = m.querySelector('[data-act=gpFull]'), w = $('#gworld');
  if (on){ gph = document.createComment('gmap'); m.parentNode.insertBefore(gph, m); document.body.appendChild(m); }
  else if (gph && gph.parentNode){ gph.parentNode.insertBefore(m, gph); gph.parentNode.removeChild(gph); gph = null; }
  m.classList.toggle('full', on); document.body.classList.toggle('gfull', on);
  if (on){ gsave = {z: gz, x: gpan.x, y: gpan.y}; gz = gpMinZ(); gpan.x = gpan.y = 0; }
  else if (gsave){ gz = gsave.z; gpan.x = gsave.x; gpan.y = gsave.y; }
  if (w){ w.classList.add('glide'); setTimeout(function(){ w.classList.remove('glide'); }, 850); }
  if (b) b.textContent = on ? '⤡' : '⤢';
  gpApply();
}
function gpBind(){
  var m = $('#gmap');
  m.addEventListener('pointerdown', function(e){
    if (e.target.closest && e.target.closest('.gzc')) return;
    cancelAnimationFrame(gRaf); gpZoomCancel(); var w0 = $('#gworld'); if (w0) w0.classList.remove('glide');
    gptr[e.pointerId] = {x: e.clientX, y: e.clientY};
    var ids = Object.keys(gptr);
    if (ids.length === 2){ gd = null; gMoved = true; var a = gptr[ids[0]], b = gptr[ids[1]]; gpinch = {d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2}; }
    else { gd = {x: e.clientX, y: e.clientY, px: gpan.x, py: gpan.y, lx: e.clientX, ly: e.clientY}; gv.x = gv.y = 0; gMoved = false; }
  });
  m.addEventListener('click', function(e){ if (gMoved || e.target.closest('[data-act]')) return; var r = m.getBoundingClientRect(), wx = (e.clientX - r.left - gpan.x) / gz, wy = (e.clientY - r.top - gpan.y) / gz, c; for (c = 0; c < GEO.Z.length; c++){ if (gIn([wx, wy], GEO.Z[c].poly)){ gpFocus(c); break; } } });
  m.addEventListener('mousedown', function(e){ if (e.target.closest && e.target.closest('.gzc')) e.preventDefault(); });
  m.addEventListener('dblclick', function(e){ if (e.target.closest && e.target.closest('.gzc')) e.preventDefault(); });
  m.addEventListener('contextmenu', function(e){ if (e.target.closest && e.target.closest('.gzc')) e.preventDefault(); });
  m.addEventListener('wheel', function(e){ e.preventDefault(); var r = m.getBoundingClientRect(); gpZoomAt(Math.exp(-e.deltaY * 0.0016), e.clientX - r.left, e.clientY - r.top); }, {passive: false});
  if (gOnce) return; gOnce = true;
  window.addEventListener('pointermove', function(e){
    if (gptr[e.pointerId]) gptr[e.pointerId] = {x: e.clientX, y: e.clientY};
    var ids = Object.keys(gptr);
    if (ids.length === 2 && gpinch){
      var a = gptr[ids[0]], b = gptr[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, mm = $('#gmap'); if (!mm) return; var r = mm.getBoundingClientRect();
      gpan.x += mx - gpinch.mx; gpan.y += my - gpinch.my; gpZoomAt(d / gpinch.d, mx - r.left, my - r.top);
      gpinch.d = d; gpinch.mx = mx; gpinch.my = my; return;
    }
    if (!gd) return; var dx = e.clientX - gd.x, dy = e.clientY - gd.y;
    if (Math.abs(dx) + Math.abs(dy) > 7) gMoved = true;
    if (!gMoved) return;
    gv.x = gv.x * 0.5 + (e.clientX - gd.lx) * 0.5; gv.y = gv.y * 0.5 + (e.clientY - gd.ly) * 0.5; gd.lx = e.clientX; gd.ly = e.clientY;
    gpan.x = gd.px + dx; gpan.y = gd.py + dy; gpApply();
  });
  function up(e){
    delete gptr[e.pointerId]; if (Object.keys(gptr).length < 2) gpinch = null;
    if (Object.keys(gptr).length === 1){ var k = Object.keys(gptr)[0]; gd = {x: gptr[k].x, y: gptr[k].y, px: gpan.x, py: gpan.y, lx: gptr[k].x, ly: gptr[k].y}; gv.x = gv.y = 0; return; }
    if (!gd){ setTimeout(function(){ gMoved = false; }, 60); return; }
    var mv = gMoved; gd = null; if (mv) gRaf = requestAnimationFrame(gpFling); setTimeout(function(){ gMoved = false; }, 30);
  }
  window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  window.addEventListener('keydown', function(e){ var mm = $('#gmap'); if (e.key === 'Escape' && mm && mm.classList.contains('full')) gpToggleFull(); });
}
/* ----- урок ----- */
var GRAD = ['38px 12px 38px 12px', '12px 38px 12px 38px', '64px 18px 64px 18px', '22px 64px 22px 64px', '48px'];
function gpBox(h, keep){
  if (!keep) gListenStop();
  var o = $('#gpov'); if (!o){ o = document.createElement('div'); o.id = 'gpov'; document.body.appendChild(o); }
  var fresh = !o.classList.contains('open'), t = GT[gq.c];
  o.style.setProperty('--h', t[2]);
  o.innerHTML = '<div class="gpbox fx-' + t[3] + (fresh ? ' fresh' : '') + '" style=\'--e:"";--r:' + GRAD[gq.c % 5] + '\'><div class="gfx"></div><div class="gdeco"></div>' + h + '</div>';
  o.classList.add('open');
}
function gpClose(){ gListenStop(); var o = $('#gpov'); if (o) o.classList.remove('open'); gq = null; gnf = false; if (view === 'gpath') renderGPath(); }
function gpOpen(id){
  if (gMoved) return;
  var n = GN.filter(function(x){ return x.id === id; })[0]; if (!n) return;
  gq = {n: n, c: n.c, boss: n.t === 'b', isStory: n.t === 's', hp: 3, combo: 0, ok: 0, i: 0, qs: [], bad: {}};
  gpMenu();
}
function gpMenu(){
  var t = GT[gq.c], n = gq.n, g = gpS(), h = '<button class="gpx" data-act="gpClose" aria-label="Закрыть">✕</button><div class="gpban">' + t[1] + ' Глава ' + (gq.c + 1) + ' · ' + t[0] + '</div>';
  var lis = (g.done || {})[n.id] ? '<button class="gsat" data-act="gpListen"><i>🎧</i><span>Аудирование</span></button>' : '<button class="gsat off" data-act="gpListenLock"><i>🔒</i><span>Аудирование</span></button>';
  if (gq.isStory){
    var ST = GSTORIES[gq.c];
    h += gHelpBtn('Одна история на всю главу: в ней слова из урока ' + (gq.c + 1) + ' словаря и грамматика, пройденная к этому месту. Вы слушаете, отвечаете на вопросы и пишете диктант.') + '<h2>📖 ' + esc(ST.t) + '</h2>' + gTipHTML() + '<div class="gcluster"><button class="gmain" data-act="gpListen"><i>🎧</i><span>Слушать и отвечать</span></button><div class="gsats"><button class="gsat" data-act="gpRead"><i>📜</i><span>Читать</span></button></div></div>';
  } else if (gq.boss){
    h += gHelpBtn('Повторение всех правил главы: 8 заданий из разных тем.') + '<h2>Обобщение</h2>' + gTipHTML() + '<div class="gcluster"><button class="gmain" data-act="gpGo"><i>✍</i><span>Начать тест</span></button><div class="gsats">' + lis + '</div></div>';
  } else {
    h += gHelpBtn('Изучите правило, пройдите тест — и откроется аудирование по этому правилу.') + '<h2>' + esc(GR[gq.c][n.r][0]) + '</h2>' + gTipHTML() + '<div class="gcluster"><button class="gmain" data-act="gpGo"><i>✍</i><span>Начать тест</span></button><div class="gsats"><button class="gsat" data-act="gpStudy"><i>📖</i><span>Правила</span></button>' + lis + '</div></div>';
  }
  gpBox(h);
}
function gpStoryRead(){
  var ST = GSTORIES[gq.c], t = GT[gq.c], vs = ST.s.map(function(x){ return [0, 0, x[0], x[1], x[2], x[3]]; });
  var cs = gCastPick(gq.c + '-s'); gq.cast = cs; gq.spk = vs.map(function(_, i){ return cs[GSEQ[i % GSEQ.length] % cs.length]; });
  gpBox('<button class="gpx" data-act="gpClose" aria-label="Закрыть">✕</button><div class="gpban">' + t[1] + ' Глава ' + (gq.c + 1) + ' · ' + esc(t[0]) + '</div><h2>📖 ' + esc(ST.t) + '</h2>' + gCastRow(cs) + ST.s.map(function(x, i){ var cm = gq.spk[i]; return '<div class="gsline"><div class="gspk sm" style="--c:' + cm.c + '"><b>' + cm.em + '</b></div><div><p class="gjp">' + gsentM(x[0]) + '</p><p class="muted">' + esc(x[1]) + '</p></div></div>'; }).join('') + '<div class="gcluster"><button class="gmain" data-act="gpListen"><i>🎧</i><span>Слушать и отвечать</span></button><div class="gsats"><button class="gsat" id="gread"><i>🔊</i><span>Озвучить</span></button></div></div>');
  $('#gread').onclick = function(){ gListenStop(); gStoryPlay(vs, 0, Array.prototype.slice.call(document.querySelectorAll('.gsline .gjp'))); };
}
function gpTheory(){
  var r = GR[gq.c][gq.n.r], t = GT[gq.c];
  gpBox('<button class="gpx" data-act="gpClose">✕</button><div class="gpban">' + t[1] + ' Глава ' + (gq.c + 1) + ' · ' + t[0] + '</div><small class="muted">Теория</small><h2>' + esc(r[0]) + '</h2><div class="gnote">' + esc(r[1]) + '</div><div class="gcluster"><button class="gmain" data-act="gpEx"><i>→</i><span>Примеры</span></button></div>');
}
function gpEx(){
  var r = GR[gq.c][gq.n.r];
  gpBox('<button class="gpx" data-act="gpClose">✕</button><h2>Примеры</h2>' + gvar(r).map(function(v){ return '<div class="gsline"><div><p class="gjp">' + gsentM(v[2], {mark: v[4]}) + '</p><p class="muted">' + esc(v[3]) + '</p></div></div>'; }).join('') + '<div class="gcluster"><button class="gmain" data-act="gpGo"><i>✍</i><span>К практике</span></button><div class="gsats"><button class="gsat" data-act="gpSay"><i>🔊</i><span>Послушать</span></button></div></div>');
}
function gpPractice(){
  var rs = GR[gq.c], Q = [], f = gsh([gqTr, gqGap, gqBuild, gqErr, gqLis]);
  if (gq.boss){ for (var k = 0; k < 8; k++) Q.push({f: f[k % 5], r: gsh(gvar(rs[k % rs.length]))[0], k: gq.c + '-' + (k % rs.length), lv: k < 3 ? 1 : (k < 6 ? 2 : 3)}); }
  else { var vs = gsh(gvar(rs[gq.n.r])), k2 = gq.c + '-' + gq.n.r; Q = [{f: gqTr, lv: 1}, {f: gqGap, lv: 1, e: 1}, {f: gqGap, lv: 2}, {f: gqBuild, lv: 2}, {f: gqErr, lv: 3}, {f: gqLis, lv: 3}, {f: gqBuild, lv: 3, nf: 1}].map(function(x, i){ x.r = vs[i % vs.length]; x.k = k2; return x; }); }
  if (CR && gq.c > 0){
    var rv = CR.pickReviewRule(GR, state.gp, gq.c);
    if (rv){ var vsr = gsh(gvar(GR[rv.c][rv.r])); Q.splice(Math.min(Q.length, gq.boss ? 4 : 3), 0, {f: gqGap, lv: 2, r: vsr[0], k: rv.c + '-' + rv.r, rv: rv.c + 1}); }
  }
  gq.qs = Q; gq.i = 0; gpNext();
}
function gpNext(){
  if (gq.i >= gq.qs.length || gq.hp <= 0) return gpEnd();
  var x = gq.qs[gq.i++]; gHintTxt = ''; if (gq.i > 1) sfx('page'); if (!gq.t0) gq.t0 = Date.now(); gnf = !!x.nf || x.lv === 3;
  gpBox('<div class="gqbar"><button class="gpx" data-act="gpClose" aria-label="Закрыть">✕</button><div class="gqprog"><i style="width:' + ((gq.i - 1) / gq.qs.length * 100) + '%"></i></div><span class="gqhp">' + '❤'.repeat(gq.hp) + '</span><span class="gqcb' + (gq.combo > 1 ? ' on' : '') + '">🔥 ' + gq.combo + '</span></div><div class="gqlv">' + (gq.listen ? ['', '🎧 слушаем по предложениям', '🎧 слушаем текст и отвечаем', '🎧 диктант'] : ['', 'лёгкое', 'среднее', 'сложное'])[x.lv] + '</div><div id="gq" class="gqin"></div>');
  x.f(x.r, function(good){
    if (CR && x.k) CR.noteGrammar(state.gp, x.k, good);
    gq.combo = good ? gq.combo + 1 : 0; gq.best = Math.max(gq.best || 0, gq.combo);
    if (good){ gq.ok++; sfx('ok'); } else { gq.hp--; gq.bad[x.k] = 1; sfx('bad'); }
    var hpE = document.querySelector('.gqhp'), cbE = document.querySelector('.gqcb'), pgE = document.querySelector('.gqprog i');
    if (hpE){ hpE.textContent = '❤'.repeat(gq.hp); if (!good){ hpE.classList.remove('hit'); void hpE.offsetWidth; hpE.classList.add('hit'); } }
    if (cbE){ cbE.textContent = '🔥 ' + gq.combo; cbE.classList.toggle('on', gq.combo > 1); }
    if (pgE) pgE.style.width = (gq.i / gq.qs.length * 100) + '%';
    $('#gfb').innerHTML = '<div class="gfb ' + (good ? 'g' : 'b') + '">' + (good ? '✓ Верно!' : '✗ Неверно') + '<p class="gjp">' + gsent(x.r[2]) + '</p><small>' + esc(x.r[3]) + '</small></div><button class="btn fire big" id="gnx">Дальше →</button>';
    $('#gnx').onclick = gpNext;
  }, x.e);
  if (x.rv){ var _ge = document.getElementById('gq'); if (_ge) _ge.insertAdjacentHTML('afterbegin', '<div class="rvtag">↩ Повторение · глава ' + x.rv + '</div>'); }
  var _bx = document.querySelector('#gpov .gpbox'); if (_bx && gHintTxt){ _bx.insertAdjacentHTML('beforeend', gHelpBtn(gHintTxt)); } gHintTxt = '';
}
function gFireworks(box, n){
  var wrap = document.createElement('div'); wrap.className = 'gfwl'; box.appendChild(wrap);
  var cols = ['#ffd54a', '#ff4f6d', '#3fb8ff', '#58cc02', '#ff9a2e', '#c77dff'], pc = LITE ? 9 : 14, b;
  for (b = 0; b < n; b++) (function(b){
    setTimeout(function(){
      if (!wrap.isConnected) return;
      var f = document.createElement('div'); f.className = 'gfw'; f.style.left = (12 + Math.random() * 76) + '%'; f.style.top = (8 + Math.random() * 42) + '%';
      var c = cols[b % cols.length], k, h = '';
      for (k = 0; k < pc; k++){ var a = k / pc * Math.PI * 2, d = 46 + Math.random() * 40; h += '<i style="--c:' + c + ';--x:' + Math.round(Math.cos(a) * d) + 'px;--y:' + Math.round(Math.sin(a) * d) + 'px"></i>'; }
      f.innerHTML = h; wrap.appendChild(f); setTimeout(function(){ f.remove(); }, 1300); sfx('tap');
    }, 350 + b * 420);
  })(b);
}
function gpEnd(){
  var lost = gq.hp <= 0, id = gq.n.id; gListenStop();
  if (lost){ gpBox('<button class="gpx" data-act="gpClose">✕</button><div class="gres lose"><div class="gres-ico">💔</div><h2>Сердца закончились</h2><p class="muted">Правильно ' + gq.ok + ' из ' + gq.qs.length + '. Повторите теорию и попробуйте снова.</p><div class="row-f" style="justify-content:center"><button class="btn fire" data-act="gpOpen" data-id="' + id + '">Ещё раз</button><button class="btn sec" data-act="gpClose">К карте</button></div></div>'); try { sfx('bad'); } catch (e) {} return; }
  var L = !!gq.listen && !gq.isStory, g = gpS(), first = L ? !(g.listen || {})[id] : !g.done[id], xp = L ? 15 : (gq.isStory ? 40 : (gq.boss ? 60 : 25)), st = Math.max(1, gq.hp);
  var prev = L ? ((g.listen || {})[id] || 0) : ((g.stars || {})[id] || 0), nq = gq.qs.length;
  if (L){ g.listen = g.listen || {}; g.listen[id] = Math.max(g.listen[id] || 0, st); } else { g.done[id] = Date.now(); g.stars = g.stars || {}; g.stars[id] = Math.max(g.stars[id] || 0, st); }
  save();
  if (first){ awardBonus(xp); popXP(xp); }
  achCheckNow(2200);
  var secs = Math.max(1, Math.round((Date.now() - (gq.t0 || Date.now())) / 1000)), acc = Math.round(gq.ok / nq * 100), perfect = gq.ok === nq && gq.hp >= 3, flawless = gq.ok === nq;
  var fast = secs / nq <= 7, record = !first && st > prev, red = L || gq.isStory;
  var tags = '';
  if (perfect) tags += '<span class="gtag p" style="animation-delay:.9s">✨ Без ошибок</span>';
  if (fast) tags += '<span class="gtag f" style="animation-delay:1.05s">⚡ Быстро</span>';
  if ((gq.best || 0) >= 4) tags += '<span class="gtag c" style="animation-delay:1.2s">🔥 Серия ' + gq.best + '</span>';
  if (record) tags += '<span class="gtag r" style="animation-delay:1.35s">🏅 Новый рекорд</span>';
  if (first && !L) tags += '<span class="gtag n" style="animation-delay:1.5s">🆕 Первое прохождение</span>';
  if (first && !L && !gq.isStory){ tags += '<span class="gtag p" style="animation-delay:1.65s">🎧 Открыто аудирование</span>'; setTimeout(function(){ sfx('unlock'); }, 1600); }
  var msg = perfect ? 'Идеально! Ни одной ошибки' : flawless ? 'Все ответы верные!' : acc >= 80 ? 'Отличная работа!' : acc >= 60 ? 'Хороший результат' : 'Пройдено — можно лучше';
  sfx('goal'); confetti(gq.boss ? 240 : 140); setTimeout(function(){ confetti(90); }, 650); if (perfect || gq.boss) setTimeout(function(){ confetti(120); }, 1300);
  var star = function(i){ return '<svg class="gst' + (i <= st ? (red ? ' on red' : ' on') : '') + '" style="--i:' + i + '" viewBox="0 0 100 100"><defs><linearGradient id="sg' + i + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + (red ? '#ff9aa6' : '#fff3a0') + '"/><stop offset="1" stop-color="' + (red ? '#e5183a' : '#ff9a2e') + '"/></linearGradient></defs><path d="M50 6l13 28 31 4-23 21 6 30-27-15-27 15 6-30L6 38l31-4z" fill="url(#sg' + i + ')" stroke="' + (red ? '#7a0018' : '#b85c00') + '" stroke-width="3" stroke-linejoin="round"/></svg>'; };
  var ico = gq.boss ? '🏆' : gq.isStory ? '📖' : gq.listen ? '🎧' : '🎌';
  var tm = Math.floor(secs / 60) + ':' + ('0' + (secs % 60)).slice(-2);
  gpBox('<div class="gres">' + (gq.boss ? '<div class="gstamp">印</div>' : '') + '<div class="grays"></div><div class="gres-ico">' + ico + '</div><div class="gstars">' + [1, 2, 3].map(star).join('') + '</div><h2>' + (gq.isStory ? 'История пройдена!' : gq.listen ? 'Аудирование пройдено!' : (gq.boss ? 'Глава ' + (gq.c + 1) + ' пройдена!' : 'Урок пройден!')) + '</h2><p class="muted">' + GT[gq.c][1] + ' ' + esc(GT[gq.c][0]) + ' · ' + msg + '</p><div class="gres-tags">' + tags + '</div>' +
    '<div class="gcards"><div class="gcard" style="--cc:#ffb300;--i:0"><small>Всего XP</small><b>⚡ <span data-n="' + (first ? xp : 0) + '">0</span></b></div><div class="gcard" style="--cc:#58cc02;--i:1"><small>Точность</small><b>🎯 <span data-n="' + acc + '" data-s="%">0</span></b></div><div class="gcard" style="--cc:#1cb0f6;--i:2"><small>Время</small><b>⏱ <span data-n="' + secs + '" data-t="1">0:00</span></b></div></div>' +
    '<div class="gres-sub"><span>✅ ' + gq.ok + ' из ' + nq + '</span><span>🔥 серия ' + (gq.best || 0) + '</span><span>' + '❤'.repeat(Math.max(0, gq.hp)) + '</span></div>' +
    '<button class="btn fire big gres-go" data-act="gpClose">Продолжить</button></div>');
  document.querySelectorAll('.gcards span[data-n]').forEach(function(e){
    var to = +e.dataset.n, t0 = performance.now() + 1000, sfx2 = e.dataset.s || '', isT = e.dataset.t;
    (function tick(now){ var k = Math.min(1, Math.max(0, (now - t0) / 900)), v = Math.round(to * (1 - Math.pow(1 - k, 3))); e.textContent = isT ? Math.floor(v / 60) + ':' + ('0' + (v % 60)).slice(-2) : v + sfx2; if (k < 1) requestAnimationFrame(tick); })(performance.now());
  });
  var bx = document.querySelector('#gpov .gpbox'); if (bx) gFireworks(bx, gq.boss ? 6 : (perfect ? 5 : (LITE ? 2 : 3)));
}
/* ----- упражнения ----- */
function gChoice(h, right, wrong, fin){
  var o = gsh([right].concat(wrong)), dn = 0;
  $('#gq').innerHTML = h + '<div class="gopts">' + o.map(function(x, i){ return '<button class="gopt" style="--d:' + i + '"><b>' + 'ABCD'.charAt(i) + '</b><span>' + esc(x) + '</span></button>'; }).join('') + '</div><div id="gfb"></div>';
  document.querySelectorAll('.gopt').forEach(function(b, i){ b.onclick = function(){ if (dn) return; dn = 1; document.querySelectorAll('.gopt').forEach(function(x, k){ if (o[k] === right) x.classList.add('good'); }); if (o[i] !== right) b.classList.add('bad'); fin(o[i] === right); }; });
}
var gAllRu = [].concat.apply([], GR.map(function(rs){ return rs.map(function(r){ return r[3]; }); }));
function gWrongRu(correct){
  var pool = [], c = (typeof gq !== 'undefined' && gq && gq.c != null) ? gq.c : -1;
  if (c >= 0) GR[c].forEach(function(rr){ gvar(rr).forEach(function(v){ if (v[3] !== correct && pool.indexOf(v[3]) < 0) pool.push(v[3]); }); });
  pool = gsh(pool).slice(0, 3);
  if (pool.length < 3) pool = pool.concat(gsh(gAllRu.filter(function(x){ return x !== correct && pool.indexOf(x) < 0; })).slice(0, 3 - pool.length));
  return pool;
}
var gSpk = null;
var gGen = 0;
var CAST = [
  {id: 'yuki', n: 'ゆき', em: '👩', g: 'f', k: 0, p: 1.08, r: 1.0, c: '#ff8fb3'},
  {id: 'ken', n: 'けん', em: '👨', g: 'm', k: 0, p: 0.72, r: 0.97, c: '#4f9dff'},
  {id: 'haru', n: 'はる', em: '👧', g: 'f', k: 1, p: 1.75, r: 1.06, c: '#ffb74d', kid: 1},
  {id: 'sota', n: 'そうた', em: '👦', g: 'f', k: 2, p: 1.55, r: 1.08, c: '#5fd38d', kid: 1},
  {id: 'baba', n: 'おばあちゃん', em: '👵', g: 'f', k: 3, p: 0.88, r: 0.82, c: '#c58bff'},
  {id: 'jiji', n: 'おじいさん', em: '👴', g: 'm', k: 1, p: 0.5, r: 0.84, c: '#b08968'},
  {id: 'misaki', n: 'みさき', em: '👩‍🎤', g: 'f', k: 4, p: 1.25, r: 1.04, c: '#ff6f91'},
  {id: 'take', n: 'たけし', em: '🧔', g: 'm', k: 2, p: 0.62, r: 0.95, c: '#26c6da'}
];
function gHash(s){ var h = 0, k; s = String(s); for (k = 0; k < s.length; k++) h = (h * 31 + s.charCodeAt(k)) | 0; return Math.abs(h); }
function castById(id){ return CAST.filter(function(c){ return c.id === id; })[0] || CAST[0]; }
function isMaleV(v){ var n = v.name || ''; return /keita|ichiro|otoya|takumi|naoki|hattori|\bmale\b|男/i.test(n) && !/female/i.test(n); }
function castCfg(sp){
  var m = (sp && typeof sp === 'object') ? sp : CAST[(sp || 0) % CAST.length];
  var vs = (ttsVoices || []).filter(function(v){ return /^ja([-_]|$)/i.test(v.lang || ''); });
  var ml = vs.filter(isMaleV), fl = vs.filter(function(v){ return !isMaleV(v); });
  var pool = m.g === 'm' ? ml : fl, real = pool.length > 0, v;
  if (!vs.length) v = jaVoice(); else { var arr = real ? pool : vs; v = arr[m.k % arr.length]; }
  var p = m.p;
  if (real && !m.kid) p = 1 + (m.p - 1) * 0.45;
  return {v: v, p: Math.max(0.1, Math.min(2, p)), r: m.r, who: m};
}
function gCastPick(key){
  var h = gHash(key), a = CAST[h % CAST.length];
  var other = CAST.filter(function(x){ return x.g !== a.g; }), b = other[(h >> 3) % other.length];
  var rest = CAST.filter(function(x){ return x !== a && x !== b; }), c = rest[(h >> 5) % rest.length];
  return [a, b, c];
}
var GSEQ = [0, 1, 0, 1, 2, 1, 0, 2];
function gSpOf(r){
  var i = (gq && gq.vs) ? gq.vs.indexOf(r) : -1;
  if (i >= 0 && gq.spk && gq.spk[i]) return gq.spk[i];
  return CAST[gHash(gjpPlain(r)) % CAST.length];
}
function gSpkHTML(cm){ return '<div class="gspk" style="--c:' + cm.c + '"><b>' + cm.em + '</b><span>' + cm.n + '</span></div>'; }
function gCastRow(cs){ return '<div class="gcastrow">' + cs.map(function(c){ return '<div class="gspk sm" data-cm="' + c.id + '" style="--c:' + c.c + '"><b>' + c.em + '</b><span>' + c.n + '</span></div>'; }).join('') + '</div>'; }
function gCastLight(id){ document.querySelectorAll('.gcastrow .gspk').forEach(function(e){ e.classList.toggle('on', e.dataset.cm === id); }); }
// ---- слоги (моры): текст разбивается на моры, и при чтении каждая мора на миг приподнимается ----
var GSMALL_RX = /[ゃゅょぁぃぅぇぉゎャュョァィゥェォヮ]/, GKANA_RX = /[\u3041-\u3096\u30A1-\u30FA\u30FC]/;
function gMoraSplit(str){ var out = [], i, ch; for (i = 0; i < str.length; i++){ ch = str.charAt(i); if (out.length && GSMALL_RX.test(ch)) out[out.length - 1] += ch; else out.push(ch); } return out; }
function gMoraList(rd){ return gMoraSplit(String(rd || '').split('').filter(function(c){ return GKANA_RX.test(c); }).join('')); }
// как gsent(), но каждая мора в своём <span class="mo" data-m="№">; кандзи без фуриганы и пропуск получают data-m/data-n
function gsentM(s, opt){
  opt = opt || {}; var mi = 0, furi = gpS().furi && !gnf;
  function mo(m){ return '<span class="mo" data-m="' + (mi++) + '">' + m + '</span>'; }
  return gtk(s).map(function(t, ti){
    var out = '', base = t[0], rd = t[1] ? ghira(t[1]) : '', ms, st, n, run = '', k, c;
    if (opt.blank === ti){ n = gMoraList(rd || base).length; st = mi; mi += n; out = '<u class="gblank gt" data-m="' + st + '" data-n="' + n + '">　　</u>'; }
    else if (rd){
      ms = gMoraList(rd); st = mi; n = ms.length;
      if (furi) out = '<ruby class="gt" data-m="' + st + '" data-n="' + n + '"><span class="mb">' + base + '</span><rt>' + ms.map(function(m){ return mo(m); }).join('') + '</rt></ruby>';
      else { mi += n; out = '<span class="gt mb" data-m="' + st + '" data-n="' + n + '">' + base + '</span>'; }
    } else {
      for (k = 0; k < base.length; k++){
        c = base.charAt(k);
        if (GKANA_RX.test(c)) run += c; else { if (run){ out += gMoraSplit(run).map(function(m){ return mo(m); }).join(''); run = ''; } out += c; }
      }
      if (run) out += gMoraSplit(run).map(function(m){ return mo(m); }).join('');
    }
    return opt.mark === ti ? '<mark>' + out + '</mark>' : out;
  }).join('');
}
var gMoraCur = null, gMoraDb = null;
(function(){ try { fetch('audio/moras.json', {cache: 'no-cache'}).then(function(r){ return r.ok ? r.json() : null; }).then(function(j){ if (j && j.m) gMoraDb = j; }).catch(function(){}); } catch (e) {} })();
function gMoraTiming(url){
  var f = String(url || '').split('/').pop(), s = gMoraDb && gMoraDb.m[f]; if (!s) return null;
  var p = s.split('|'); return {t0: (+p[0]) / 100, d: (p[1] || '').split(',').map(function(x){ return (+x) / 100; })};
}
// подготовить строку к подсветке: какие элементы «поднимаются» для каждой моры; сработает в ближайшем speakWait()
function gMoraBind(el){
  var nodes = el ? el.querySelectorAll('[data-m]') : [], L = [], n = 0, i, k, nd, m, c, tgt;
  for (i = 0; i < nodes.length; i++){
    nd = nodes[i]; m = +nd.getAttribute('data-m');
    if (nd.classList.contains('mo')){ (L[m] = L[m] || []).push(nd); if (m + 1 > n) n = m + 1; }
    else { c = +nd.getAttribute('data-n') || 1; tgt = nd.querySelector ? (nd.querySelector('.mb') || nd) : nd; for (k = 0; k < c; k++) (L[m + k] = L[m + k] || []).push(tgt); if (m + c > n) n = m + c; }
  }
  gMoraCur = n ? {el: el, L: L, n: n, cur: -1} : null;
  return gMoraCur;
}
function gMoraSet(mt, m){
  if (!mt || m === mt.cur) return; var i, l;
  l = mt.cur >= 0 && mt.L[mt.cur]; if (l) for (i = 0; i < l.length; i++) l[i].classList.remove('on');
  mt.cur = m; l = m >= 0 && mt.L[m]; if (l) for (i = 0; i < l.length; i++) l[i].classList.add('on');
}
// моменты начала мор: из moras.json (точно) или поровну по длине записи (запасной вариант)
function gMoraStarts(mt, timing, dur){
  var n = mt.n, st = [], i, acc, len, tot, t0;
  if (timing && timing.d.length){
    len = timing.d.length; acc = timing.t0; for (i = 0; i < len; i++){ st.push(acc); acc += timing.d[i]; } st.push(acc);
    if (len === n) return st;
    tot = acc - timing.t0; st = []; for (i = 0; i <= n; i++) st.push(timing.t0 + tot * i / n); return st;
  }
  t0 = 0.1; tot = Math.max(0.3, (isFinite(dur) && dur ? dur : n * 0.14) - 0.25);
  for (i = 0; i <= n; i++) st.push(t0 + tot * i / n); return st;
}
function gMoraAt(starts, n, t){
  if (t < starts[0] || t >= starts[n]) return -1;
  var lo = 0, hi = n - 1, mid; while (lo < hi){ mid = (lo + hi + 1) >> 1; if (t >= starts[mid]) lo = mid; else hi = mid - 1; } return lo;
}
// цикл подсветки: getT() — текущее время записи в секундах; живём, пока alive() истина
function gMoraLoop(mt, starts, getT, alive, rate){
  var raf = 0, stopped = false;
  mt.el.style.setProperty('--mo-t', Math.max(0.08, Math.min(0.3, 0.14 / (rate || 1))).toFixed(2) + 's');
  (function f(){ if (stopped) return; if (!alive()){ gMoraSet(mt, -1); return; } gMoraSet(mt, gMoraAt(starts, mt.n, getT())); raf = requestAnimationFrame(f); })();
  return function(){ stopped = true; cancelAnimationFrame(raf); gMoraSet(mt, -1); };
}
// ---- озвучка предложений файлами VOICEVOX (audio/sentences.json + audio/s/*.mp3); нет файла или сети — голос браузера ----
var gClipIdx = null, gWordIdx = null, gClipEl = null, gClipBad = {};
(function(){ try { fetch('audio/words.json', {cache: 'no-cache'}).then(function(r){ return r.ok ? r.json() : null; }).then(function(j){ if (j && j.h && j.v === 2) gWordIdx = j; }).catch(function(){}); } catch (e) {} })();
(function(){ try { fetch('audio/sentences.json', {cache: 'no-cache'}).then(function(r){ return r.ok ? r.json() : null; }).then(function(j){ if (j && j.h) gClipIdx = j; }).catch(function(){}); } catch (e) {} })();
function gClipUrl(text, sp){
  if (!gClipIdx || !text) return '';
  var m = (sp && typeof sp === 'object') ? sp : (typeof sp === 'number' ? CAST[sp % CAST.length] : CAST[gHash(text) % CAST.length]);
  var f = gClipIdx.h[gHash(text) + '.' + m.id], u = f ? 'audio/s/' + f : '';
  return u && !gClipBad[u] ? u : '';
}
function gWordUrl(text, who){
  if (!gWordIdx || !text) return '';
  var f = gWordIdx.h[text + (who && who !== 'yuki' ? '|' + who : '')], u = f ? 'audio/w/' + f : '';
  return u && !gClipBad[u] ? u : '';
}
// несколько предложений подряд (каждое — своим клипом VOICEVOX, при отсутствии клипа — голосом браузера)
function gSaySeq(items, rate){
  gListenStop(); var gen = gGen;
  (function next(i){
    if (gen !== gGen || i >= items.length) return;
    var it = items[i]; if (it.el){ gLineLit(it.el, true); gMoraBind(it.el); }
    speakWait(it.text, rate || 1, function(){ if (it.el) gLineLit(it.el, false); if (gen !== gGen) return; setTimeout(function(){ next(i + 1); }, 350); }, it.sp);
  })(0);
}
var GSAY_NAMES = {'ゆき': 'yuki', 'けん': 'ken', 'おじいさん': 'jiji'};
function gClipStop(){ if (gClipEl){ gClipEl.onended = gClipEl.onerror = gClipEl.onplaying = null; try { gClipEl.pause(); } catch (e) {} } }
function gSpeakClip(url, text, rate, done, sp, onBad, mt){
  var finished = false, started = false, mstop = null, tm, gen = gGen, seq = ++gSeq, a = gClipEl || (gClipEl = new Audio()), r = Math.max(0.5, Math.min(2, rate || 1));
  function off(){ clearTimeout(tm); a.onended = a.onerror = a.onplaying = null; if (mstop){ mstop(); mstop = null; } }
  function fin(){ if (finished) return; finished = true; off(); if (gen !== gGen || seq !== gSeq) return; if (done) done(); }
  function bad(){ if (finished) return; finished = true; off(); if (gen !== gGen || seq !== gSeq) return; try { a.pause(); } catch (e) {} gClipBad[url] = 1; gMoraCur = mt || null; if (onBad) onBad(); else speakWait(text, rate, done, sp, 1); }
  gSpk = {cancel: function(){ finished = true; off(); try { a.pause(); } catch (e) {} }};
  a.onended = fin; a.onerror = bad;
  a.onplaying = function(){
    started = true; clearTimeout(tm); tm = setTimeout(fin, ((isFinite(a.duration) ? a.duration : 15) / r + 3) * 1000);
    if (mt && !mstop) mstop = gMoraLoop(mt, gMoraStarts(mt, gMoraTiming(url), a.duration), function(){ return a.currentTime; }, function(){ return !finished && gen === gGen && seq === gSeq; }, r);
  };
  tm = setTimeout(function(){ if (!started) bad(); }, 7000);
  try {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    a.src = url; a.defaultPlaybackRate = r; a.playbackRate = r; a.preservesPitch = true; a.webkitPreservesPitch = true; a.mozPreservesPitch = true;
    var pr = a.play(); if (pr && pr.catch) pr.catch(function(e){ if (!(e && e.name === 'AbortError')) bad(); });
  } catch (e) { bad(); }
  return gSpk;
}
function speakWait(text, rate, done, sp, noClip){
  text = String(text || '').trim(); gClipStop();
  var mt = gMoraCur; gMoraCur = null;                // строка, подготовленная gMoraBind() для этой реплики
  if (!noClip){ var clipUrl = gClipUrl(text, sp); if (clipUrl) return gSpeakClip(clipUrl, text, rate, done, sp, undefined, mt); }
  var finished = false, tm, gen = gGen, seq = ++gSeq, cfg = castCfg(sp), mstop = null;
  // done вызывается, только если это всё ещё последняя озвучка и никто не нажал «стоп»
  var started = false, poll = 0;
  function fin(){ if (finished) return; finished = true; clearTimeout(tm); clearInterval(poll); if (mstop){ mstop(); mstop = null; } if (gen !== gGen || seq !== gSeq) return; if (done) done(); }
  tm = setTimeout(fin, Math.max(2500, text.length * 330 / (rate || 1)) + 2500);
  // страховка: часть браузеров не присылает onend — тогда по состоянию синтезатора понимаем, что фраза закончилась
  poll = setInterval(function(){
    if (finished || gen !== gGen || seq !== gSeq){ clearInterval(poll); return; }
    var ss = window.speechSynthesis; if (started && ss && !ss.speaking && !ss.pending) fin();
  }, 200);
  var synth = !!(window.speechSynthesis && window.SpeechSynthesisUtterance);
  try {
    if (synth){
      var u = new SpeechSynthesisUtterance(text); u.lang = 'ja-JP'; u.rate = (rate || 0.9) * cfg.r; u.pitch = cfg.p; if (cfg.v) u.voice = cfg.v;
      u.onstart = function(){ started = true; if (mt && !mstop){ var est = Math.max(0.5, mt.n * 0.14 / (u.rate || 1)), stt = [], q; for (q = 0; q <= mt.n; q++) stt.push(est * q / mt.n); var t0 = performance.now(); mstop = gMoraLoop(mt, stt, function(){ return (performance.now() - t0) / 1000; }, function(){ return !finished; }, u.rate); } }; u.onend = fin; u.onerror = fin; ttsUtt = u; window.speechSynthesis.cancel();
      setTimeout(function(){ if (gen !== gGen || seq !== gSeq){ finished = true; clearTimeout(tm); return; } try { window.speechSynthesis.resume(); window.speechSynthesis.speak(u); } catch (e) { fin(); } }, 60);
    } else { speak(text, true); seq = gSeq; }
  } catch (e) { fin(); }
  gSpk = {cancel: function(){ finished = true; clearTimeout(tm); if (mstop){ mstop(); mstop = null; } try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {} }};
  return gSpk;
}
// советы вместо длинных пояснений
var TIPS = ['Слушайте внимательно: сначала ловите смысл целиком, а детали придут сами.', 'Каждый раз, слушая текст, вы тренируете ухо — даже если ошиблись.', 'Не бойтесь повторять: японская речь запоминается на слух с третьего раза.', 'Повторяйте фразы вслух сразу после диктора — так работает «эффект тени».', 'Частицы は, が и を — самые тихие, но самые важные звуки в предложении.', 'Ошибка — это не провал, а подсказка, куда смотреть в следующий раз.', 'Закройте глаза на секунду: так проще услышать интонацию.', 'Медленная скорость не стыдна: даже сэнсэи начинают с неё.', 'В японском почти все слоги звучат одинаково долго — слушайте ритм.', 'Долгие гласные меняют слово: ｵｰ и ｵ — это разные слова.', 'Пять минут в день полезнее, чем час раз в месяц.', 'Мозг закрепляет выученное во сне — не забывайте отдыхать.', 'Слушайте разные голоса: так вы привыкаете к реальной речи.', 'Не переводите каждое слово — следите за общей мыслью.', 'Ударение в японском — это высота тона, а не громкость.', 'Любая серия дней подряд начинается с одного шага.', 'Попробуйте угадать следующее слово до того, как его скажут.', 'Если не поняли — это нормально. Послушайте ещё раз и удивитесь, сколько уже знаете.', 'Хорошее настроение учит лучше, чем зубрёжка.', 'Слушайте не ушами, а вниманием: отключите лишние мысли.', 'Японцы часто опускают подлежащее — смысл понятен из контекста.', 'Диктант тренирует и слух, и письмо сразу.', 'Маленькие победы складываются в большой путь.', 'Поймали знакомое слово в потоке речи? Это и есть прогресс.', 'Глагол в японском стоит в конце — дослушайте предложение до точки.', 'Звук «р» в японском — нечто среднее между р, л и д.', 'Улыбка при произношении помогает говорить мягче и чище.', 'Слова из прошлых уровней звучат всё привычнее — слышите?', 'Один новый звук в день — через год вы заговорите.', 'Не сравнивайте себя с другими — сравнивайте с собой вчерашним.', 'Сэнсэй часто говорит: «ганбаттэ!» — и это правда работает.', 'Музыка, аниме, подкасты — любой японский вокруг вам на пользу.', 'Паузы в речи — тоже часть смысла. Прислушайтесь к ним.', 'Лучшее время учиться — прямо сейчас, пока всё свежо.'];
var gTipI = Math.floor(Math.random() * TIPS.length);
function gTipHTML(){ gTipI = (gTipI + 1 + Math.floor(Math.random() * 5)) % TIPS.length; return '<div class="gtip"><i>💡</i><span>' + TIPS[gTipI] + '</span></div>'; }
setInterval(function(){
  document.querySelectorAll('.gtip span').forEach(function(sp){
    sp.classList.add('out');
    setTimeout(function(){ gTipI = (gTipI + 1 + Math.floor(Math.random() * 6)) % TIPS.length; sp.textContent = TIPS[gTipI]; sp.classList.remove('out'); }, 380);
  });
}, 7000);
function gHelpBtn(txt){ return '<button class="qbtn" data-act="qhelp" aria-label="Подсказка">?</button><div class="qpop">' + esc(txt) + '</div>'; }
var gHintTxt = '';
function gHint(t){ gHintTxt = 'Перевод: ' + t; return ''; }
function gListenStop(){
  gGen++; gSeq++; if (gq && gq.story) gq.story.stop = true;
  if (gSpk){ gSpk.cancel(); gSpk = null; }
  try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {}
  try { if (ttsAudio) ttsAudio.pause(); } catch (e) {}
  try { gCastLight(''); } catch (e) {}
}
// любое нажатие (пропуск, ответ, закрыть, вкладка) сразу гасит озвучку ДО того, как обработчик запустит новую
document.addEventListener('click', function(e){ var t = e.target; if (t && t.closest){ var sb = t.closest('[data-say]'); if (sb){ e.preventDefault(); e.stopPropagation(); speak(sb.getAttribute('data-say')); return; } if (t.closest('[data-keepaudio]')) return; } gListenStop(); }, true);
document.addEventListener('keydown', function(e){ if (e.key === 'Escape') gListenStop(); }, true);
document.addEventListener('visibilitychange', function(){ if (document.hidden) gListenStop(); });
window.addEventListener('pagehide', function(){ gListenStop(); });
function gjpPlain(r){ return gtk(r[2]).map(function(t){ return t[0]; }).join(''); }
function gLineLit(el, on){ var ln = el && el.closest ? (el.closest('.gsline') || el) : null; if (ln) ln.classList.toggle('reading', !!on); }
function gStoryPlay(vs, off, els){
  off = off || 0; var st = {stop: false}, gen = gGen; if (gq) gq.story = st;
  (function next(i){
    if (st.stop || gen !== gGen || i >= vs.length){ (els || []).forEach(function(e){ gLineLit(e, false); }); gCastLight(''); var w = document.querySelector('.glis-wave'); if (w && !(st.stop || gen !== gGen)) w.classList.add('off'); return; }
    var cm = (gq && gq.spk && gq.spk[off + i]) || CAST[(off + i) % 2]; gCastLight(cm.id);
    var el = els && els[i];
    if (el){ gLineLit(el, true); gMoraBind(el); try { (el.closest('.gsline') || el).scrollIntoView({block: 'nearest', behavior: 'smooth'}); } catch (e) {} }
    speakWait(gjpPlain(vs[i]), 1.0, function(){ gLineLit(el, false); if (st.stop || gen !== gGen) return; setTimeout(function(){ next(i + 1); }, 650); }, cm);
  })(0);
}
function gWave(cm){ return (cm ? gSpkHTML(cm) : '') + '<div class="glis-wave"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>'; }
function gTextBox(vs){ return '<details class="gtxt"><summary>📜 Показать текст</summary>' + vs.map(function(r){ return '<p class="gjp">' + gsent(r[2]) + '</p><p class="muted">' + esc(r[3]) + '</p>'; }).join('') + '</details>'; }
function gIco(id, ic, label, fire){ return '<button class="gbub' + (fire ? ' fire' : '') + '" id="' + id + '"><i>' + ic + '</i><span>' + label + '</span></button>'; }
function gqListenTr(r, fin, i, n){
  var sp = gSpOf(r);
  gChoice(gWave(sp) + '<p>Что вы услышали?</p><div class="gicos">' + gIco('gsp', '🔊', 'Ещё раз', 1) + gIco('gsl', '🐢', 'Медленно') + '</div>', r[3], gWrongRu(r[3]), fin);
  $('#gsp').onclick = function(){ gListenStop(); speakWait(gjpPlain(r), 1.0, null, sp); };
  $('#gsl').onclick = function(){ gListenStop(); speakWait(gjpPlain(r), 0.75, null, sp); };
  gListenStop(); speakWait(gjpPlain(r), 1.0, null, sp);
}
function gqStoryGap(r, fin){
  var T = gtk(r[2]), g = r[4], idx = Math.max(0, gq.vs.indexOf(r)), from = Math.max(0, idx - 1);
  // читается предыдущая строка и текущая — показываем обе (в текущей пропуск), слоги подсвечиваются по мере чтения
  var ctx = gq.vs.slice(from, idx).map(function(c){ return '<p class="gjp gctx">' + gsentM(c[2]) + '</p>'; }).join('');
  gChoice(gCastRow(gq.cast) + gWave() + '<p>Слушайте и вставьте пропущенное:</p>' + ctx + '<p class="gjp gcur">' + gsentM(r[2], {blank: g}) + '</p>' + gHint(r[3]) + '<div class="gicos">' + gIco('gsp', '🔊', 'Ещё раз', 1) + '</div>', T[g][0], r[5].split(' ').slice(0, 3), fin);
  var part = function(){ gListenStop(); gStoryPlay(gq.vs.slice(from, idx + 1), from, Array.prototype.slice.call(document.querySelectorAll('#gq .gjp'))); };
  $('#gsp').onclick = part;
  part();
}
function gqDictate(r, fin){
  var sp = gSpOf(r), pre = gWave(sp) + '<div class="gicos">' + gIco('gsp', '🔊', 'Прослушать', 1) + '</div>', cb = function(){ gListenStop(); speakWait(gjpPlain(r), 0.9, null, sp); };
  gqBuild(r, fin, pre, cb); gListenStop(); speakWait(gjpPlain(r), 0.9, null, sp);
}
function gpListenStart(){
  if (!gq.isStory && !gpS().done[gq.n.id]){ sfx('lock'); toast('Аудирование откроется после основного прохождения'); return; }
  var rs = GR[gq.c], n = gq.n, vs = gq.isStory ? GSTORIES[gq.c].s.map(function(x){ return [0, 0, x[0], x[1], x[2], x[3]]; }) : (gq.boss ? gsh([].concat.apply([], rs.map(function(r){ return gvar(r).slice(0, 2); }))).slice(0, 6) : gvar(rs[n.r]).slice(0, 5));
  gq.t0 = 0; gq.best = 0; gq.listen = true; gq.vs = vs; gq.hp = 3; gq.combo = 0; gq.ok = 0; gq.bad = {}; gq.i = 0;
  var k2 = gq.c + '-' + (gq.boss ? 'b' : (gq.isStory ? 's' : n.r)), Q = [], cnt = vs.length;
  gq.cast = gCastPick(k2); gq.spk = vs.map(function(r, i){ return gq.isStory ? gq.cast[GSEQ[i % GSEQ.length] % gq.cast.length] : CAST[gHash(gjpPlain(r)) % CAST.length]; });
  if (!gq.isStory) gq.cast = gq.spk.filter(function(m, i, arr){ return arr.indexOf(m) === i; });
  vs.forEach(function(r, i){ Q.push({f: function(rr, fin){ gqListenTr(rr, fin, i, cnt); }, r: r, lv: 1, k: k2}); });
  gsh(vs.filter(function(r){ return r[4] >= 0; })).slice(0, gq.isStory ? 6 : 99).forEach(function(r, i){ Q.push({f: function(rr, fin){ gqStoryGap(rr, fin, i === 0); }, r: r, lv: 2, k: k2}); });
  gsh(vs.slice()).slice(0, 3).forEach(function(r){ Q.push({f: gqDictate, r: r, lv: 3, k: k2, nf: 1}); });
  gq.qs = Q; gq.i = 0;
  gpBox('<button class="gpx" data-act="gpClose" aria-label="Закрыть">✕</button><div class="gpban">' + GT[gq.c][1] + ' Глава ' + (gq.c + 1) + ' · ' + GT[gq.c][0] + '</div>' + gHelpBtn('Вы услышите текст из ' + cnt + ' предложений три раза: сначала по предложениям, затем для каждого пропуска звучит нужный отрывок и в конце диктант. Включите звук.') + '<h2>' + (gq.isStory ? '📖 ' + esc(GSTORIES[gq.c].t) : '🎧 Аудирование') + '</h2>' + gWave() + gCastRow(gq.cast) + gTipHTML() + '<div class="gcluster"><button class="gmain" id="glgo"><i>▶</i><span>Начать</span></button></div>');
  $('#glgo').onclick = function(){ gpNext(); };
}
function gqTr(r, fin){ gChoice('<p>Что значит предложение?</p><p class="gjp">' + gsent(r[2]) + '</p>', r[3], gWrongRu(r[3]), fin); }
function gqGap(r, fin, easy){ var T = gtk(r[2]), g = r[4]; gChoice('<p>Вставьте пропущенное:</p><p class="gjp">' + T.map(function(t, i){ return i === g ? '<u class="gblank">　　</u>' : grb(t); }).join('') + '</p>' + gHint(r[3]), T[g][0], r[5].split(' ').slice(0, easy ? 1 : 3), fin); }
function gqLis(r, fin){ var sp = CAST[gHash(gjpPlain(r)) % CAST.length]; gChoice(gWave(sp) + '<p>Послушайте и выберите смысл</p><div class="gicos">' + gIco('gsp', '🔊', 'Прослушать', 1) + '</div>', r[3], gWrongRu(r[3]), fin); $('#gsp').onclick = function(){ gListenStop(); speakWait(gjpPlain(r), 1.0, null, sp); }; gListenStop(); speakWait(gjpPlain(r), 1.0, null, sp); }
function gqErr(r, fin){
  var T = gtk(r[2]), g = r[4], w = r[5].split(' ')[0], dn = 0;
  $('#gq').innerHTML = '<p>В предложении ошибка. Нажмите на неверную часть.</p>' + gHint(r[3]) + '<div class="gjp">' + T.map(function(t, i){ return '<button class="gchip">' + (i === g ? esc(w) : grb(t)) + '</button>'; }).join('') + '</div><div id="gfb"></div>';
  document.querySelectorAll('.gchip').forEach(function(b, i){ b.onclick = function(){ if (dn) return; dn = 1; b.classList.add(i === g ? 'good' : 'bad'); fin(i === g); }; });
}
function gqBuild(r, fin, pre, cb){
  var T = gtk(r[2]), want = T.map(function(t){ return t[0]; }).join(''), bank = gsh(T.map(function(t, i){ return i; })), got = [], dn = 0;
  function d(){
    $('#gq').innerHTML = (pre || '') + '<p>Соберите предложение:</p>' + gHint(r[3]) + '<div class="gslot">' + got.map(function(i){ return '<button class="gchip" data-u="' + i + '">' + grb(T[i]) + '</button>'; }).join('') + '</div><div>' + bank.filter(function(i){ return got.indexOf(i) < 0; }).map(function(i){ return '<button class="gchip" data-p="' + i + '">' + grb(T[i]) + '</button>'; }).join('') + '</div><div id="gfb"></div><button class="btn fire big" id="gok">Проверить</button>';
    if (cb){ var spb = $('#gsp'); if (spb) spb.onclick = cb; }
    document.querySelectorAll('[data-p]').forEach(function(b){ b.onclick = function(){ if (dn) return; got.push(+b.dataset.p); d(); }; });
    document.querySelectorAll('[data-u]').forEach(function(b){ b.onclick = function(){ if (dn) return; got = got.filter(function(i){ return i != b.dataset.u; }); d(); }; });
    $('#gok').onclick = function(){ if (dn || got.length < T.length) return; dn = 1; $('#gok').remove(); fin(got.map(function(i){ return T[i][0]; }).join('') === want); };
  }
  d();
}

var gaq = '', archTab = 'words', gaCh = -1, gaSt = 'all';
function gaCard(c, ri){
  var r = GR[c][ri], g = gpS(), id = c + '-' + ri, done = g.done[id], stars = (g.stars || {})[id] || 0;
  return '<div class="garow"><div class="garh"><b>' + esc(r[0]) + '</b><span class="gast' + (done ? ' on' : '') + '">' + (done ? '<b class="gsi' + ((g.listen && g.listen[id]) ? ' rd' : '') + '">' + '★'.repeat(Math.max(1, Math.min(3, stars || 3))) + '</b>' : 'не пройден') + '</span></div><p>' + esc(r[1]) + '</p>' + gvar(r).map(function(v){ return '<div class="gjp">' + gsent(v[2]) + '</div><small class="muted">' + esc(v[3]) + '</small>'; }).join('') + '<div class="row-f"><button class="btn sec sm" data-act="gaGo" data-c="' + c + '">🗺 К главе на карте</button></div></div>';
}
function gaHTML(){
  var q = gaq.toLowerCase().trim(), h = '', n = 0, g = gpS();
  GR.forEach(function(rs, c){
    if (gaCh >= 0 && gaCh !== c) return;
    var its = [];
    rs.forEach(function(r, ri){
      var done = !!g.done[c + '-' + ri];
      if (gaSt === 'done' && !done) return; if (gaSt === 'todo' && done) return;
      var hay = (r[0] + ' ' + r[1] + ' ' + GT[c][0] + ' ' + 'глава ' + (c + 1) + ' ' + gvar(r).map(function(v){ return v[2].replace(/:[^\s]*/g, '').replace(/\s/g, '') + ' ' + v[3]; }).join(' ')).toLowerCase();
      if (q && hay.indexOf(q) < 0) return;
      its.push(ri);
    });
    if (!its.length) return; n += its.length;
    h += '<details class="gad"' + (q || gaCh >= 0 ? ' open' : '') + '><summary>' + GT[c][1] + ' Глава ' + (c + 1) + ' · ' + esc(GT[c][0]) + ' (' + its.length + ')</summary>' + its.map(function(ri){ return gaCard(c, ri); }).join('') + '</details>';
  });
  return '<div class="muted small" style="margin:8px 0">Найдено конструкций: ' + n + '</div>' + (h || '<p class="muted">Ничего не найдено. Попробуйте другое слово или сбросьте фильтры.</p>');
}
function gEm(s){ return String(s).replace(/\uFE0F/g, '') + '\uFE0F'; }
function gaChips(){
  return '<div class="gchips" id="g_chips"><button class="gchip' + (gaCh < 0 ? ' on' : '') + '" style="--c:#ffd54a" data-act="gaCh" data-c="-1"><span class="gce">' + gEm('🗂') + '</span><em>Все</em></button>' + GR.map(function(rs, c){ return '<button class="gchip' + (gaCh === c ? ' on' : '') + '" style="--c:hsl(' + GT[c][2] + ',80%,60%)" data-act="gaCh" data-c="' + c + '"><span class="gce">' + gEm(GT[c][1]) + '</span><em>' + (c + 1) + '</em></button>'; }).join('') + '</div><input type="range" class="gslider" id="g_sl" min="0" max="1000" value="0" aria-label="Прокрутка глав">';
}
function gaSync(sc){ var sl = document.getElementById('g_sl'); if (!sc || !sl) return; var mx = sc.scrollWidth - sc.clientWidth; sl.style.visibility = mx > 4 ? 'visible' : 'hidden'; sl.value = mx > 0 ? Math.round(sc.scrollLeft / mx * 1000) : 0; }
document.addEventListener('input', function(e){ if (e.target.id === 'g_sl'){ var sc = document.getElementById('g_chips'); if (sc) sc.scrollLeft = (sc.scrollWidth - sc.clientWidth) * e.target.value / 1000; } });
document.addEventListener('scroll', function(e){ if (e.target && e.target.id === 'g_chips') gaSync(e.target); }, true);
function gaPanel(){
  return '<div class="panel"><h2>Грамматические конструкции</h2><input type="text" id="g_q" placeholder="Поиск: название, правило, слово из примера…" value="' + esc(gaq) + '"><div class="gafil"><span class="muted small">Глава:</span>' + gaChips() + '<span class="muted small">Показать:</span><div class="gast-row"><button class="btn sm ' + (gaSt === 'all' ? 'fire' : 'sec') + '" data-act="gaSt" data-s="all">Все</button><button class="btn sm ' + (gaSt === 'done' ? 'fire' : 'sec') + '" data-act="gaSt" data-s="done">Пройденные</button><button class="btn sm ' + (gaSt === 'todo' ? 'fire' : 'sec') + '" data-act="gaSt" data-s="todo">Не пройденные</button></div></div><div id="g_list">' + gaHTML() + '</div></div>';
}
function archSeg(){
  return '<div class="archseg"><button class="btn ' + (archTab === 'words' ? 'fire' : 'sec') + '" data-act="archTab" data-t="words">📚 Слова</button><button class="btn ' + (archTab === 'gram' ? 'fire' : 'sec') + '" data-act="archTab" data-t="gram">法 Грамматика</button></div>';
}
function renderArchive(){
  if (archTab === 'gram'){ $('#app').innerHTML = archSeg() + gaPanel(); setTimeout(function(){ gaSync(document.getElementById('g_chips')); }, 0); return; }
  renderAddPanel(); var a = $('#app').innerHTML;
  renderListPanel(); var l = $('#app').innerHTML;
  $('#app').innerHTML = archSeg() + a + l;
  renderListItems();
}
document.addEventListener('input', function(e){ if (e.target.id === 'g_q'){ gaq = e.target.value; $('#g_list').innerHTML = gaHTML(); } });
/* ============ Навигация ============ */
var view = 'home';
var timer = null;
function clearTimer(){ if (timer){ clearInterval(timer); timer = null; } }
function go(v){
  if (v === 'add') v = 'list';
  if (v === 'gram') v = 'gpath';
  try { if (window.Player) Player.stop(); } catch (e) {}
  try { if (window.Kanji) Kanji.stop(); } catch (e) {}
  try { gListenStop(); var _o = document.getElementById('gpov'); if (_o && _o.classList.contains('open')){ _o.classList.remove('open'); gq = null; gnf = false; } } catch (e) {}
  if (typeof _lastView !== 'undefined' && _lastView !== v && _lastView) sfx('nav');
  view = v;
  clearTimer();
  if (v !== 'gram'){ gl = null; clearTimeout(gTimer); }
  document.querySelectorAll('#nav button').forEach(function(b){
    b.classList.toggle('active', b.dataset.view === v);
  });
  render();
  if (v !== 'path') window.scrollTo(0, 0);
}
function setHH(){
  var h = $('header.top');
  if (h) document.documentElement.style.setProperty('--hh', h.offsetHeight + 'px');
}
function playerHooks(){
  return {
    data: function(){ return {grammar: GR, stories: GSTORIES, themes: GT, cards: state.cards}; },
    plain: function(s){ return gtk(s).map(function(t){ return t[0]; }).join(''); },
    lessonOf: function(c){ var m = /Lesson\s+(\d+)/i.exec((c && c.tag) || ''); return m ? parseInt(m[1], 10) : (/Intro/i.test((c && c.tag) || '') ? 0 : null); },
    speak: speakWait, stop: gListenStop, gen: function(){ return gGen; }, toast: toast
  };
}
function renderListen(){
  var root = $('#app');
  if (!window.Player){ root.innerHTML = '<div class="panel"><h2>🎧 Слушать</h2><p class="muted">Модуль player.js не загрузился. Проверьте, что файл лежит рядом с index.html.</p></div>'; return; }
  root.innerHTML = '<div id="plrRoot"></div>';
  Player.render(document.getElementById('plrRoot'), playerHooks());
}
// ---------- «Кандзи»: срез прогресса лексики и грамматики для порогов открытия локаций (формулы — в kanji.js) ----------
// Лексика: освоение урока = (0,5·увиденные + 0,5·выученные) / слов; уроки, пропущенные экстерном (path.skipTo), считаются освоенными.
// Грамматика: глава N = урок N; пройденный уровень (правило, обобщение) даёт 0,7…1,0 по звёздам; истории (-s) не считаются.
function kjSnapshot(){
  var L = layout(), idx = keyIndex(), skip = (state.path && state.path.skipTo) || 0, gp = gpS();
  var out = {vocab: [], grammar: [], card: function(jp, rd){ return idx[jp + '|' + rd] || null; }};
  L.chapters.forEach(function(ch){
    var cs = cardsOf(ch.keys, idx), seen = 0, known = 0;
    cs.forEach(function(c){ if (!isNew(c)){ seen++; if (isKnown(c)) known++; } });
    var t = cs.length;
    out.vocab[ch.n] = {total: t, seen: seen, known: known, skipped: skip > ch.n, m: skip > ch.n ? 1 : (t ? (seen * 0.5 + known * 0.5) / t : 0)};
  });
  GR.forEach(function(rs, c){
    var ns = GN.filter(function(x){ return x.c === c && x.t !== 's'; }), done = 0, sum = 0;
    ns.forEach(function(x){
      if (!gp.done[x.id]) return;
      done++; sum += 0.7 + 0.3 * Math.min(3, Math.max(1, (gp.stars && gp.stars[x.id]) || 3)) / 3;
    });
    out.grammar[c + 1] = {total: ns.length, done: done, m: ns.length ? sum / ns.length : 0};
  });
  return out;
}
function renderKanji(){
  var root = $('#app');
  if (!window.Kanji){ root.innerHTML = '<div class="panel"><h2>Кандзи</h2><p class="muted">Модуль не загрузился. Проверьте, что файлы kanji.js и data-kanji.js лежат рядом с index.html.</p></div>'; return; }
  root.innerHTML = '<div id="kjRoot"></div>';
  Kanji.render(document.getElementById('kjRoot'), {state: function(){ return state.kj; }, save: save, snapshot: kjSnapshot, go: go, toast: toast, sfx: sfx, confetti: confetti});
}
function render(){
  viewAnim();
  setHH();
  checkStreak();
  refreshTagList();
  refreshMini();
  if (view === 'home') renderHome();
  else if (view === 'path') renderPath();
  else if (view === 'gpath') renderGPath();
  else if (view === 'gram') renderGram();
  else if (view === 'study') renderStudy();
  else if (view === 'quiz') renderQuiz();
  else if (view === 'progress') renderProgress();
  else if (view === 'add') renderAdd();
  else if (view === 'list') renderList();
  else if (view === 'data') renderData();
  else if (view === 'listen') renderListen();
  else if (view === 'kanji') renderKanji();
}
function refreshTagList(){
  var tags = allTags();
  if (tags.indexOf(DEFAULT_TAG) < 0) tags.push(DEFAULT_TAG);
  $('#taglist').innerHTML = tags.map(function(t){ return '<option value="' + esc(t) + '">'; }).join('');
}
function refreshMini(){
  var st = state.stats, d = peekDay(todayKey());
  $('#miniflame').innerHTML = (st.streak > 0 ? '🔥 ' + st.streak : '') + (d.goalDone ? '' : '');
}

/* ============ Блок «ударный режим / цель / уровень» ============ */
function heroHTML(){
  var st = state.stats, tk = todayKey(), d = peekDay(tk), goal = state.settings.dailyGoal;
  var done = !!d.goalDone, pct = Math.min(1, d.answered / goal);
  var R = 40, C = 2 * Math.PI * R;
  var ring = '<svg viewBox="0 0 100 100" class="ring"><circle class="rb" cx="50" cy="50" r="' + R + '"/>' +
    '<circle class="rf' + (done ? ' done' : '') + '" cx="50" cy="50" r="' + R + '" stroke-dasharray="' + C.toFixed(1) +
    '" stroke-dashoffset="' + (C * (1 - pct)).toFixed(1) + '" transform="rotate(-90 50 50)"/>' +
    '<text x="50" y="49" text-anchor="middle" class="rt1">' + Math.min(d.answered, goal) + '</text>' +
    '<text x="50" y="65" text-anchor="middle" class="rt2">из ' + goal + '</text></svg>';
  var dow = (new Date().getDay() + 6) % 7, week = '';
  for (var i = 0; i < 7; i++){
    var key = addDays(tk, i - dow), dd = state.stats.days[key], cls = 'wd';
    if (i > dow) cls += ' fut';
    else if (dd && dd.goalDone) cls += ' ok';
    else if (dd && dd.answered) cls += ' part';
    if (i === dow) cls += ' today';
    week += '<div class="' + cls + '">' + WD[i] + '<i>' + (dd && dd.goalDone ? '✓' : '') + '</i></div>';
  }
  var sub;
  if (st.streak > 0 && done) sub = 'цель на сегодня выполнена';
  else if (st.streak > 0) sub = 'цель дня — по желанию, прогресс сохранён';
  else sub = 'каждый день практики считается';
  var li = lvlInfo(st.xp);
  return '<div class="hero">' +
    '<div class="hb"><div class="flame' + (st.streak > 0 ? '' : ' off') + '">🔥</div>' +
      '<div class="num' + (st.streak > 0 ? '' : ' off') + '">' + st.streak + ' ' + plural(st.streak, 'день', 'дня', 'дней') + ' практики</div>' +
      '<div class="cap">' + sub + '</div><div class="week">' + week + '</div>' +
      '<div class="cap">🏅 Рекорд: ' + st.best + ' ' + plural(st.best, 'день', 'дня', 'дней') + ' практики</div></div>' +
    '<div class="hb">' + ring + '<div class="cap">' + (done ? 'Цель дня выполнена ✓' : 'Цель дня (карточек)') + '</div></div>' +
    '<div class="hb"><span class="lvbadge">Ур. ' + li.L + ' · ' + lvlTitle(li.L) + '</span>' +
      '<div class="xpbar"><i style="width:' + li.pct + '%"></i></div>' +
      '<div class="cap">' + li.cur + ' / ' + li.span + ' XP до уровня ' + (li.L + 1) + '</div>' +
      '<div class="cap">Всего: ' + st.xp + ' XP · сегодня +' + d.xp + '</div></div>' +
  '</div>';
}

/* ============ Главная ============ */
function portionCap(){ var p = state.settings.portion; return p > 0 ? p : 0; }
function ringSmall(answered, goal, done){
  var R = 40, C = 2 * Math.PI * R, pct = Math.min(1, answered / goal);
  return '<svg viewBox="0 0 100 100" class="ring"><circle class="rb" cx="50" cy="50" r="' + R + '"/><circle class="rf' + (done ? ' done' : '') + '" cx="50" cy="50" r="' + R + '" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + (C * (1 - pct)).toFixed(1) + '" transform="rotate(-90 50 50)"/>' +
    '<text x="50" y="49" text-anchor="middle" class="rt1">' + Math.min(answered, goal) + '</text><text x="50" y="65" text-anchor="middle" class="rt2">из ' + goal + '</text></svg>';
}
function renderHome(){
  var cards = state.cards, st = state.settings, tags = allTags();
  if (st.reviewTag && tags.indexOf(st.reviewTag) < 0) st.reviewTag = '';
  st.cramTags = st.cramTags.filter(function(t){ return tags.indexOf(t) >= 0 || t === '★'; });
  var dueAll = dueList(st.reviewTag), dueCount = dueAll.length, d = peekDay(todayKey()), ss = state.stats, li = lvlInfo(ss.xp);
  var portion = st.portion > 0 ? Math.min(st.portion, dueCount) : dueCount, left = dueCount - portion;
  var g = greetingJP(), done = !!d.goalDone;
  var back = ss.back && ss.back.day === todayKey() ? '<div class="hwelcome">С возвращением! 🌿 Ничего не потеряно — начнём с небольшой порции.</div>' : '';
  var opts = '<option value="">Вся база (' + dueList('').length + ' к повторению)</option>' +
    tags.map(function(t){ return '<option value="' + esc(t) + '"' + (t === st.reviewTag ? ' selected' : '') + '>' + esc(t) + ' (' + dueList(t).length + ')</option>'; }).join('');
  var hard = cards.filter(function(c){ return c.lapses >= 3; }).length;
  var chips = '<button class="chip' + (st.cramTags.length === 0 ? ' on' : '') + '" data-act="chipall">Все уроки</button>' +
    (hard ? '<button class="chip' + (st.cramTags.indexOf('★') >= 0 ? ' on' : '') + '" data-act="chip" data-tag="★">⚠ Сложные (' + hard + ')</button>' : '') +
    tags.map(function(t){ return '<button class="chip' + (st.cramTags.indexOf(t) >= 0 ? ' on' : '') + '" data-act="chip" data-tag="' + esc(t) + '">' + esc(t) + '</button>'; }).join('');
  var status = dueCount ? 'Сегодня в плане: <b>' + portion + '</b> ' + plural(portion, 'карточка', 'карточки', 'карточек') + (left > 0 ? ' · остальные подождут, спешить некуда' : '')
                        : 'На сегодня всё повторено 🎉';
  var cm = courseMode(), chint = '';
  if (cm !== 'off'){
    var lim = CR.limit(courseProgress(), cm), held = state.cards.filter(function(c){ return isNew(c) && !CR.allowedNew(c, lim); }).length;
    chint = '<div class="hcourse">📚 Новые слова — до урока ' + lim + (held ? ' · ещё ' + held + ' откроются вместе с грамматикой' : '') + (held && !dueAll.some(isNew) ? ' · <button class="lnk" data-act="goView" data-v="gpath">пройти следующую главу →</button>' : '') + '</div>';
  }
  var cta = dueCount
    ? '<button class="btn fire big hcta" data-act="startReview">▶ Начать · ' + portion + '</button>'
    : '<button class="btn fire big hcta" data-act="startCram">▶ Повторить для удовольствия</button>';
  var tile = function(ic, t, act, v){ return '<button class="htile" data-act="' + act + '"' + (v ? ' data-v="' + v + '"' : '') + '><i>' + ic + '</i><span>' + t + '</span></button>'; };
  $('#app').innerHTML = '<div class="home">' +
    '<div class="hgreet"><div><div class="hk">' + g[0] + '</div><div class="hs">' + g[1] + '!</div></div>' +
      '<span class="hbtns"><button class="hcalm" data-act="cycleTheme" title="Сменить тему оформления" aria-label="Сменить тему">🎨</button>' + '<button class="hcalm' + (st.calm ? ' on' : '') + '" data-act="toggleCalm" title="Спокойный режим: без фона и анимаций" aria-label="Спокойный режим">🌿</button></span></div>' +
    back +
    '<div class="hcard"><div class="hring">' + ringSmall(d.answered, st.dailyGoal, done) + '</div>' +
      '<div class="hstat"><div class="hline">' + status + '</div>' +
      '<div class="hsub">🔥 ' + ss.streak + ' ' + plural(ss.streak, 'день', 'дня', 'дней') + ' практики · Ур. ' + li.L + ' · ' + (done ? 'цель дня выполнена ✓' : 'цель дня: ' + Math.min(d.answered, st.dailyGoal) + ' из ' + st.dailyGoal) + '</div>' + chint + '</div></div>' +
    cta +
    '<div class="hquick"><button class="btn sec" data-act="quick" data-n="5">⚡ 5 карточек</button><button class="btn sec" data-act="quick" data-n="10">⏱ 10 карточек</button></div>' +
    '<div class="hnav">' + tile('道', 'Лексика', 'goView', 'path') + tile('法', 'Грамматика', 'goView', 'gpath') + tile('字', 'Кандзи', 'goView', 'kanji') + tile('🎧', 'Слушать', 'goView', 'listen') + tile('✍', 'Тест', 'startQuiz') + tile('言', 'Архив', 'goView', 'list') + tile('進', 'Прогресс', 'goView', 'progress') + '</div>' +
    '<details class="hmore"><summary>Настроить занятие</summary>' +
      '<label>Что повторять</label><select id="reviewTag">' + opts + '</select>' +
      '<label>Практика без остановки: выберите уроки</label><div class="chips">' + chips + '</div>' +
      '<div class="row-f"><button class="btn sec" data-act="startCram">Учить без остановки</button>' +
      '<button class="btn sec" data-act="startQuiz">Тест (' + st.quizCount + ')</button>' +
      '<select id="quizCount" style="width:auto"><option value="10"' + (st.quizCount === 10 ? ' selected' : '') + '>10 вопросов</option><option value="20"' + (st.quizCount === 20 ? ' selected' : '') + '>20 вопросов</option><option value="50"' + (st.quizCount === 50 ? ' selected' : '') + '>50 вопросов</option></select></div>' +
      '<p class="muted small">Размер порции и спокойный режим — во вкладке «Данные» → «Настройки».</p>' +
    '</details>' +
    '<details class="hmore hkeys"><summary>Горячие клавиши</summary><p class="small muted" style="line-height:2">' +
      '<kbd>Пробел</kbd> перевернуть · <kbd>1</kbd>–<kbd>4</kbd> оценка · <kbd>Backspace</kbd> отменить · <kbd>S</kbd> озвучить · <kbd>Esc</kbd> выйти<br>' +
      '<kbd>R</kbd> повторение · <kbd>Q</kbd> быстрая сессия · <kbd>T</kbd> тест · <kbd>H</kbd> главная · <kbd>L</kbd> лексика · <kbd>G</kbd> грамматика · <kbd>P</kbd> прогресс · <kbd>A</kbd> архив · <kbd>D</kbd> данные' +
    '</p></details>' +
  '</div>';
}
function startQuick(n){
  n = n || 5; var st = state.settings;
  if (dueList(st.reviewTag).length){ startReview(st.reviewTag, 'home', n, 'quick'); return; }
  var pool = state.cards.filter(function(c){ return !isNew(c); }).map(function(c){ return c.id; });
  if (!pool.length) pool = state.cards.map(function(c){ return c.id; });
  startCramPool(shuffle(pool).slice(0, Math.max(n, 3)), 'home', n, 'quick');
}
function exitStudy(){ var sf = study ? study.from : 'home'; if (study) endSession(study.sess); study = null; shownCard = null; go(sf || 'home'); }

/* ============ Занятие (повторение и практика) ============ */
var study = null;
function startReview(tags, from, cap, kind){
  study = {mode: 'review', cap: cap || 0, capKind: kind || 'portion', tag: tags || state.settings.reviewTag, from: from || 'home', flipped: false, undo: null, forceId: null, sess: newSess(), dirFor: null, dir: 'jp'};
  study.total0 = dueList(study.tag).length;
  shownCard = null;
  go('study');
}
function startCramPool(pool, from, cap, kind){
  if (!pool.length){ toast('Нет карточек для практики'); return; }
  study = {mode: 'cram', cap: cap || 0, capKind: kind || 'portion', pool: pool.slice(), queue: shuffle(pool.slice()), round: 1, flipped: false,
           undo: null, lastId: null, sess: newSess(), dirFor: null, dir: 'jp', from: from || 'home'};
  shownCard = null;
  go('study');
}
function selectedPool(){
  var sel = state.settings.cramTags;
  return state.cards.filter(function(c){
    if (!sel.length) return true;
    return sel.indexOf(c.tag) >= 0 || (sel.indexOf('★') >= 0 && c.lapses >= 3);
  }).map(function(c){ return c.id; });
}
function startCram(){ startCramPool(selectedPool()); }
function pickDir(){
  var d = state.settings.direction;
  if (d === 'mix') return Math.random() < 0.5 ? 'jp' : 'ru';
  return d === 'ru' ? 'ru' : 'jp';
}
function curCard(){
  if (!study) return null;
  if (study.mode === 'review'){
    if (study.forceId){
      var f = byId(study.forceId);
      study.forceId = null;
      if (f && f.nextReview <= Date.now()) return f;
    }
    var l = dueList(study.tag);
    return l.length ? l[0] : null;
  }
  while (study.queue.length && !byId(study.queue[0])) study.queue.shift();
  if (!study.queue.length){
    study.pool = study.pool.filter(function(id){ return byId(id); });
    if (!study.pool.length) return null;
    study.queue = shuffle(study.pool.slice());
    if (study.queue.length > 1 && study.queue[0] === study.lastId){
      var t = study.queue[0]; study.queue[0] = study.queue[1]; study.queue[1] = t;
    }
    study.round++;
  }
  return byId(study.queue[0]);
}
var shownCard = null;
function sessBarHTML(){
  if (!study) return '';
  var total = study.cap ? study.cap : (study.mode === 'review' ? (study.total0 || 0) : (study.pool ? study.pool.length : 0));
  if (study.mode === 'review' && study.cap && study.total0) total = Math.min(study.cap, study.total0);
  if (study.capKind === 'fix') total = study.pool ? study.pool.length : total;
  if (!total) return '';
  var done = Math.min(study.sess.answered, total), pct = Math.round(done / total * 100);
  return '<div class="sbar" title="Прогресс сессии"><i style="width:' + pct + '%"></i><span>Сессия: ' + done + ' / ' + total + '</span></div>';
}
function goalBarHTML(){
  if (study && study.levelKey){
    var ws = levelIds(study.levelKey).map(byId).filter(Boolean), tot = ws.length, left = ws.filter(function(c){ return isNew(c); }).length;
    var pc = tot ? Math.round((tot - left) / tot * 100) : 0;
    return '<div class="gbar" title="До конца уровня"><i style="width:' + pc + '%"></i><span>' + (left ? 'До конца уровня: ' + left + ' ' + plural(left, 'слово', 'слова', 'слов') + ' из ' + tot : 'Все слова уровня изучены ✓') + '</span></div>';
  }
  var d = peekDay(todayKey()), goal = state.settings.dailyGoal;
  var pct = Math.min(100, Math.round(d.answered / goal * 100));
  return '<div class="gbar" title="Цель дня"><i style="width:' + pct + '%"></i><span>Цель дня: ' + Math.min(d.answered, goal) + ' / ' + goal + (d.goalDone ? ' ✓' : '') + '</span></div>';
}
function renderStudy(){
  if (!study){ go('home'); return; }
  clearTimer();
  var c = shownCard && study.flipped ? shownCard : curCard();
  shownCard = c;
  if (c && study.dirFor !== c.id){ study.dirFor = c.id; study.dir = pickDir(); }
  var app = $('#app');

  var counts;
  if (study.mode === 'review'){
    var l = dueList(study.tag);
    var n = l.filter(isNew).length;
    counts = 'Новых: <b>' + n + '</b> · Повторов: <b>' + (l.length - n) + '</b>';
  } else {
    counts = 'Круг <b>' + study.round + '</b> · осталось: <b>' + study.queue.length + '</b>';
  }
  if (study.cap) counts += ' · ' + Math.min(study.sess.answered, study.cap) + '/' + study.cap;
  if (study.sess.combo >= 2) counts += ' · 🔥×' + study.sess.combo;
  var top = '<div class="study-top">' +
    '<button class="btn sec sm" data-act="exit">← Выйти</button>' +
    '<div class="counts">' + counts + '</div>' +
    '<button class="btn sec sm" data-act="undo"' + (study.undo ? '' : ' disabled') + ' title="Отменить (Backspace)">↶ Отмена</button>' +
  '</div>' + sessBarHTML() + goalBarHTML();

  var fixDone = study.capKind === 'fix' && study.round > 1;
  if ((study.cap && study.sess.answered >= study.cap) || fixDone){
    var s0 = study.sess, mins0 = Math.max(1, Math.round((Date.now() - s0.start) / MIN)), more = study.cap >= 20 ? 10 : 5;
    endSession(s0);
    var fixBtn = (!fixDone && s0.missed && s0.missed.length) ? '<button class="btn sec" data-act="cramFix">Повторить ошибки (' + s0.missed.length + ')</button>' : '';
    app.innerHTML = top + '<div class="panel empty"><div class="big">' + (fixDone ? '💪' : '🌿') + '</div><h2>' + (fixDone ? 'Ошибки проработаны!' : (study.capKind === 'quick' ? 'Быстрая сессия готова!' : 'Порция выполнена!')) + '</h2>' +
      '<p class="muted">Отличный темп. Остановиться сейчас — тоже победа, прогресс уже сохранён.</p>' +
      '<div class="sum"><div><b>' + s0.answered + '</b><span>карточек</span></div><div><b>' + Math.round(s0.ok / Math.max(1, s0.answered) * 100) + '%</b><span>точность</span></div><div><b>+' + s0.xp + '</b><span>XP · ' + mins0 + ' мин</span></div></div>' +
      '<div class="row-f" style="justify-content:center;margin-top:14px">' + (fixDone ? '' : '<button class="btn" data-act="moreCards" data-n="' + more + '">Ещё ' + more + '</button>') + fixBtn + '<button class="btn sec" data-act="exit">На главную</button></div></div>';
    return;
  }
  if (!c){
    var msg = '', s = study.sess;
    if (study.mode === 'review'){
      var next = Infinity;
      state.cards.forEach(function(x){
        if (tagMatch(x, study.tag) && x.nextReview < next) next = x.nextReview;
      });
      if (next === Infinity){
        msg = '<div class="big">📭</div><h2>Здесь нет карточек</h2><p class="muted">Добавьте слова или выберите другой урок.</p>';
      } else {
        var diff = next - Date.now();
        msg = '<div class="big">🎉</div><h2>Всё повторено!</h2>';
        if (diff > 0) msg += '<p class="muted">Следующая карточка появится через <b>' + fmt(Math.max(diff, MIN)) + '</b>.</p>';
        else msg += '<p class="muted">На сегодня лимит новых слов исчерпан. Можно продолжить практикой.</p>';
        if (diff > 0 && diff < 30 * MIN){
          timer = setInterval(function(){
            if (view !== 'study'){ clearTimer(); return; }
            if (Date.now() >= next) renderStudy();
          }, 1000);
        }
      }
    } else {
      msg = '<div class="big">📭</div><h2>Нет карточек</h2>';
    }
    if (s.answered > 0){
      var mins = Math.max(1, Math.round((Date.now() - s.start) / MIN));
      msg += '<div class="sum"><div><b>' + s.answered + '</b><span>карточек</span></div>' +
        '<div><b>' + Math.round(s.ok / s.answered * 100) + '%</b><span>точность</span></div>' +
        '<div><b>+' + s.xp + '</b><span>XP · ' + mins + ' мин</span></div></div>';
    }
    msg += '<div class="row-f" style="justify-content:center;margin-top:14px">' +
      '<button class="btn" data-act="cramSame">Учить без остановки</button>' + (s.missed && s.missed.length ? '<button class="btn sec" data-act="cramFix">Повторить ошибки (' + s.missed.length + ')</button>' : '') +
      '<button class="btn sec" data-act="exit">' + (study.from === 'path' ? 'К карте' : 'На главную') + '</button></div>';
    endSession(s);
    app.innerHTML = top + '<div class="panel empty">' + msg + '</div>';
    return;
  }

  var ru = study.dir === 'ru';
  var front = '<div class="flash" data-act="flip">' +
    '<div class="tagline">' + esc(c.tag) + (isNew(c) ? ' · новая' : '') + (c.lapses >= 3 ? ' · ⚠' : '') + '</div>' +
    '<div class="tools"><button class="ib" data-act="speak" title="Озвучить (S)">🔊</button><button class="ib" data-act="editCur" title="Изменить">✎</button></div>' +
    (ru ? '<div class="jp ruf">' + esc(c.meaning) + '</div>' : '<div class="jp">' + esc(c.jp) + '</div>');
  if (!study.flipped && study.help > 0){
    var rd0 = c.reading || c.jp;
    front += '<div class="hintline">💡 Подсказка: ' + esc(rd0.charAt(0)) + '・'.repeat(Math.max(0, Math.min(6, rd0.length - 1))) + '</div>';
  }
  if (study.flipped){
    if (ru){
      front += '<div class="back"><div class="jpb">' + esc(c.jp) + '</div>' + (c.reading && c.reading !== c.jp ? '<div class="reading">' + esc(c.reading) + '</div>' : '') + vmetaHTML(c) + '</div>';
    } else {
      front += '<div class="back">' + (c.reading ? '<div class="reading">' + esc(c.reading) + '</div>' : '') +
        '<div class="meaning">' + esc(c.meaning) + '</div>' + vmetaHTML(c) + '</div>';
    }
  } else {
    front += '<div class="hint">нажмите на карточку или пробел</div>';
  }
  if (study.flipped && CR && (c.lapses >= 1 || study.sess.missed.indexOf(c.id) >= 0)){
    var why = CR.whyNote(c, state.cards);
    if (why) front += '<div class="whynote">💡 ' + esc(why) + '</div>';
  }
  front += '</div>';

  var actions;
  if (!study.flipped){
    actions = '<button class="btn show" data-act="flip">Показать ответ <kbd>Пробел</kbd></button>';
  } else {
    var labels = ['Снова', 'Трудно', 'Хорошо', 'Легко'];
    actions = (isMobileEnv() && state.settings.swipes !== false ? '<div class="swhint">← Снова · Хорошо →</div>' : '') + '<div class="grades">' + labels.map(function(lb, g){
      var t;
      if (study.mode === 'review'){
        var r = calc(c, g);
        t = fmt(r.due - Date.now());
      } else {
        t = ['через 3', 'через 8', 'след. круг', 'след. круг'][g];
      }
      return '<button class="g g' + g + '" data-grade="' + g + '"><span class="gl">' + lb +
        '</span><span class="gt">' + t + '</span><kbd>' + (g + 1) + '</kbd></button>';
    }).join('') + '</div>';
  }
  app.innerHTML = top + front + '<div class="actions">' + actions + '</div>';
  if (!study.flipped && window.scrollY > 0) window.scrollTo(0, 0);   // новая карточка — с начала страницы (после прокрутки к примеру)
}
function flip(){
  if (!study || study.flipped || !shownCard) return;
  study.flipped = true;
  renderStudy();
  vexReveal();
  if (state.settings.autoSpeak) speakCard(shownCard);
}
function insertAt(pos){
  var id = study.queue.shift();
  study.queue.splice(Math.min(pos, study.queue.length), 0, id);
}
function grade(g){
  if (!study || !study.flipped || !shownCard) return;
  var c = shownCard, wasNew = isNew(c);
  var undo = {mode: study.mode, stats: JSON.stringify(state.stats), sess: JSON.stringify(study.sess)};
  if (study.mode === 'review'){
    undo.id = c.id; undo.snap = JSON.stringify(c);
    var r = calc(c, g);
    c.interval = r.interval; c.ease = r.ease; c.reps = r.reps; c.lapses = r.lapses;
    c.nextReview = r.due; c.last = Date.now();
  } else {
    undo.queue = study.queue.slice(); undo.round = study.round; undo.pool = study.pool.slice(); undo.lastId = study.lastId;
    study.lastId = c.id;
    if (g === 0) insertAt(3);
    else if (g === 1) insertAt(8);
    else study.queue.shift();
  }
  study.undo = undo;
  var res = record(c, g, study.mode === 'review' ? 0 : 1, wasNew, study.sess);
  if (g === 0){
    study.againRun = (study.againRun || 0) + 1;
    if (study.sess.missed.indexOf(c.id) < 0) study.sess.missed.push(c.id);
    if (study.againRun >= 2) study.help = 3;        // две ошибки подряд — подсказка вместо провала
  } else { study.againRun = 0; if (study.help > 0) study.help--; }
  if (CR) CR.noteTrap(state.stats, 'recall', g > 0);
  save();
  study.flipped = false;
  shownCard = null;
  renderStudy();
  refreshMini();
  afterRecord(res, g > 0);
}
function undo(){
  if (!study || !study.undo) return;
  var u = study.undo;
  if (u.mode === 'review'){
    var c = byId(u.id);
    if (c){ Object.assign(c, JSON.parse(u.snap)); study.forceId = c.id; }
  } else {
    study.queue = u.queue; study.round = u.round; study.pool = u.pool; study.lastId = u.lastId;
  }
  state.stats = JSON.parse(u.stats);
  study.sess = JSON.parse(u.sess);
  save();
  study.undo = null;
  study.flipped = false;
  shownCard = null;
  renderStudy();
  refreshMini();
}

/* ============ Японская тема: иконки, названия уровней, сцены глав ============ */
// Иконки в сетке 48×48. Основная заливка — currentColor (цвет бумаги васи); класс h — «вырез» цвета фона узла, hs — тонкие линии того же цвета.
var ICONS = {
  torii: '<path d="M3 10Q24 15 45 10V15Q24 20 3 15Z"/><rect x="9" y="21" width="30" height="3.6"/><rect x="12" y="15" width="4.4" height="27"/><rect x="31.6" y="15" width="4.4" height="27"/>',
  sakura: '<g transform="translate(24 24)"><ellipse cy="-10" rx="6.6" ry="9.5"/><ellipse cy="-10" rx="6.6" ry="9.5" transform="rotate(72)"/><ellipse cy="-10" rx="6.6" ry="9.5" transform="rotate(144)"/><ellipse cy="-10" rx="6.6" ry="9.5" transform="rotate(216)"/><ellipse cy="-10" rx="6.6" ry="9.5" transform="rotate(288)"/><circle r="3.4" class="h"/></g>',
  pagoda: '<rect x="23.2" y="2" width="1.6" height="7"/><path d="M14 16L24 8L34 16Z"/><rect x="19" y="16" width="10" height="4"/><path d="M9 26L24 18L39 26Z"/><rect x="17" y="26" width="14" height="5"/><path d="M4 39L24 29L44 39Z"/><rect x="13" y="39" width="22" height="4"/>',
  onsen: '<g fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M16 5q-3 4 0 8t0 8"/><path d="M24 3q-3 4 0 8t0 8"/><path d="M32 5q-3 4 0 8t0 8"/></g><ellipse cx="24" cy="35" rx="19" ry="8" opacity=".55"/><ellipse cx="24" cy="34" rx="14.5" ry="5"/><circle cx="6.5" cy="36" r="4.5"/><circle cx="41.5" cy="37" r="4"/>',
  fuji: '<path d="M2 41L18 13H30L46 41Z" opacity=".55"/><path d="M18 13H30L33.5 19L28.5 17L24 21L19.5 17L14.5 19Z"/><circle cx="38.5" cy="9" r="4"/>',
  lantern: '<path d="M24 2V9" class="hs" style="stroke:currentColor;stroke-width:2;fill:none"/><rect x="15" y="9" width="18" height="3.4" rx="1"/><ellipse cx="24" cy="25" rx="11.5" ry="13"/><rect x="15" y="37" width="18" height="3.4" rx="1"/><path d="M13 20H35M12.6 25H35.4M13 30H35" class="hs" style="fill:none;stroke-width:1.6"/><path d="M24 40.4V46" style="stroke:currentColor;stroke-width:2;fill:none"/>',
  koi: '<path d="M7 24C13 12 30 12 37 24C30 36 13 36 7 24Z"/><path d="M36 24L45 15L43.5 24L45 33Z"/><path d="M20 15C22 9 28 8 31 11C28 12 25 13 24 16Z" opacity=".6"/><circle cx="14" cy="22" r="1.9" class="h"/><path d="M20 20C22 24 22 28 20 31M26 19C28 24 28 29 26 32" class="hs" style="fill:none;stroke-width:1.4"/>',
  daruma: '<circle cx="24" cy="25" r="18.5"/><ellipse cx="24" cy="22" rx="11.5" ry="9" class="h" opacity=".4"/><circle cx="19" cy="21" r="2.8"/><circle cx="29" cy="21" r="2.8"/><path d="M13 14Q19 11 21 15M35 14Q29 11 27 15" class="hs" style="fill:none;stroke-width:2;stroke-linecap:round"/><path d="M20 28Q24 31 28 28" class="hs" style="fill:none;stroke-width:1.8;stroke-linecap:round"/><path d="M14 36Q24 41 34 36" class="hs" style="fill:none;stroke-width:1.6;stroke-linecap:round"/>',
  neko: '<path d="M10 22L10 6L20 14ZM38 22L38 6L28 14Z"/><circle cx="24" cy="28" r="15"/><rect x="36.5" y="6" width="7" height="15" rx="3.5"/><circle cx="18.5" cy="26" r="2" class="h"/><circle cx="29.5" cy="26" r="2" class="h"/><path d="M22 31H26L24 33.5Z" class="h"/><path d="M12 31H4M12 34H5M36 31H44" class="hs" style="fill:none;stroke-width:1.2"/>',
  fan: '<path d="M24 42L3 19A30 30 0 0 1 45 19Z" opacity=".6"/><path d="M24 42L3 19M24 42L12 14M24 42L24 9M24 42L36 14M24 42L45 19" class="hs" style="fill:none;stroke-width:1.5"/><circle cx="24" cy="42" r="3"/>',
  onigiri: '<path d="M24 5C28 5 31 8 40 28C43 35 38 42 31 42H17C10 42 5 35 8 28C17 8 20 5 24 5Z"/><path d="M15 42V33Q24 28 33 33V42Z" class="h"/>',
  ramen: '<path d="M5 24H43C43 35 35 43 24 43C13 43 5 35 5 24Z"/><path d="M9 22q4-6 7 0t7 0t7 0t7 0" style="fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round"/><circle cx="19" cy="19" r="4.3" opacity=".7"/><path d="M28 3L40 19M33 2L44 16" style="stroke:currentColor;stroke-width:2.2;stroke-linecap:round;fill:none"/>',
  dango: '<path d="M8 42L40 6" style="stroke:currentColor;stroke-width:2.6;stroke-linecap:round;fill:none"/><circle cx="16" cy="32" r="7"/><circle cx="24" cy="23" r="7" opacity=".75"/><circle cx="32" cy="14" r="7" opacity=".5"/>',
  tea: '<path d="M7 22H41C41 34 34 41 24 41C14 41 7 34 7 22Z"/><rect x="17" y="41" width="14" height="3.4" rx="1"/><path d="M17 5q-3 4 0 8t0 6M26 3q-3 4 0 8t0 8M34 6q-3 3 0 6" style="fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round"/>',
  kitsune: '<path d="M24 43C14 37 6 27 5 9L16 18H32L43 9C42 27 34 37 24 43Z"/><path d="M11 24Q16 19 21 25M37 24Q32 19 27 25" class="hs" style="fill:none;stroke-width:2.4;stroke-linecap:round"/><circle cx="24" cy="36" r="2.6" class="h"/><path d="M9 14L14 18M39 14L34 18" class="hs" style="fill:none;stroke-width:2"/>',
  oni: '<path d="M24 44C12 44 6 34 7 22C8 12 14 8 24 8C34 8 40 12 41 22C42 34 36 44 24 44Z"/><path d="M13 12L11 2L21 9ZM35 12L37 2L27 9Z"/><circle cx="17" cy="23" r="3.2" class="h"/><circle cx="31" cy="23" r="3.2" class="h"/><path d="M12 15Q17 17 20 15M36 15Q31 17 28 15" class="hs" style="fill:none;stroke-width:2.2;stroke-linecap:round"/><path d="M13 33Q24 41 35 33Q24 37 13 33Z" class="h"/><path d="M17 35V39M31 35V39" style="stroke:currentColor;stroke-width:2.2;fill:none"/>',
  bamboo: '<rect x="8" y="3" width="6.4" height="42" rx="1.5"/><rect x="20.8" y="8" width="6.4" height="37" rx="1.5" opacity=".8"/><rect x="33.6" y="3" width="6.4" height="42" rx="1.5"/><path d="M7 15H15.4M7 29H15.4M19.8 20H28.2M19.8 34H28.2M32.6 15H41M32.6 31H41" class="hs" style="fill:none;stroke-width:1.6"/><path d="M14 11Q22 9 26 3Q18 3 14 11ZM34 9Q40 9 45 4Q37 3 34 9Z" opacity=".7"/>',
  moon: '<path d="M27 5A19 19 0 1 0 42 33A16 16 0 0 1 27 5Z"/><circle cx="38" cy="11" r="1.8"/><circle cx="43" cy="21" r="1.3"/>',
  wave: '<g style="fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round"><path d="M3 24a10 10 0 0 1 20 0M7 24a6 6 0 0 1 12 0M25 24a10 10 0 0 1 20 0M29 24a6 6 0 0 1 12 0"/><path d="M-7 36a10 10 0 0 1 20 0M-3 36a6 6 0 0 1 12 0M13 36a10 10 0 0 1 20 0M17 36a6 6 0 0 1 12 0M33 36a10 10 0 0 1 20 0M37 36a6 6 0 0 1 12 0"/></g><circle cx="24" cy="12" r="4"/>',
  train: '<path d="M8 38V22C8 12 16 6 24 6C32 6 40 12 40 22V38Z"/><path d="M13 22C13 16.5 18 13 24 13C30 13 35 16.5 35 22Z" class="h"/><circle cx="15" cy="31" r="2.6" class="h"/><circle cx="33" cy="31" r="2.6" class="h"/><rect x="5" y="38" width="38" height="3.6" rx="1.5"/><path d="M10 45L6 45M38 45L42 45" style="stroke:currentColor;stroke-width:2.4;stroke-linecap:round"/>',
  cap: '<path d="M24 7L46 17L24 27L2 17Z"/><path d="M12 23V31C12 36 36 36 36 31V23L24 28.5Z" opacity=".75"/><path d="M42 18V31" style="stroke:currentColor;stroke-width:2;fill:none"/><circle cx="42" cy="33" r="2.8"/>',
  umbrella: '<path d="M3 26C5 9 43 9 45 26Z"/><path d="M24 11V26M13 14L10 26M35 14L38 26" class="hs" style="fill:none;stroke-width:1.5"/><path d="M24 26V41Q24 45.5 19.5 45.5" style="fill:none;stroke:currentColor;stroke-width:2.8;stroke-linecap:round"/>',
  kimono: '<path d="M17 5L24 12L31 5L44 13L40 24L34 21V44H14V21L8 24L4 13Z"/><path d="M17 5L24 21L31 5" class="hs" style="fill:none;stroke-width:2"/><rect x="14" y="28" width="20" height="6" class="h" opacity=".6"/>',
  shuriken: '<path d="M24 2L29 19L46 24L29 29L24 46L19 29L2 24L19 19Z"/><circle cx="24" cy="24" r="4" class="h"/>',
  katana: '<path d="M46 2L47.5 4L20 32L15.5 27.5Z"/><path d="M12 27L21 36L17.5 39.5L8.5 30.5Z"/><path d="M12 36L4 44" style="stroke:currentColor;stroke-width:5;stroke-linecap:round;fill:none"/>',
  furin: '<path d="M8 22C8 8 40 8 40 22Z"/><rect x="6" y="22" width="36" height="3" rx="1.5"/><path d="M24 25V32" style="stroke:currentColor;stroke-width:1.8;fill:none"/><circle cx="24" cy="33" r="2.4"/><rect x="19.5" y="37" width="9" height="9" rx="1" opacity=".8"/>',
  ema: '<path d="M7 17L24 6L41 17V43H7Z"/><circle cx="24" cy="13" r="2.4" class="h"/><path d="M14 24H34M14 30H34M14 36H28" class="hs" style="fill:none;stroke-width:2;stroke-linecap:round"/>',
  sun: '<circle cx="24" cy="24" r="10"/><g style="stroke:currentColor;stroke-width:2.8;stroke-linecap:round"><path d="M24 3V9M24 39V45M3 24H9M39 24H45M9 9L13 13M35 35L39 39M39 9L35 13M13 35L9 39"/></g>',
  heart: '<path d="M24 43C6 31 3 20 3 15C3 9 8 5 13.5 5C18 5 22 8 24 12C26 8 30 5 34.5 5C40 5 45 9 45 15C45 20 42 31 24 43Z"/>',
  spark: '<path d="M22 4L26.5 19L42 23.5L26.5 28L22 44L17.5 28L2 23.5L17.5 19Z" transform="translate(2 0)"/><path d="M39 3L40.7 8L45 9.5L40.7 11L39 16L37.3 11L33 9.5L37.3 8Z"/>',
  phone: '<rect x="12" y="3" width="24" height="42" rx="5"/><rect x="15.5" y="9" width="17" height="27" rx="1.5" class="h"/><circle cx="24" cy="40.5" r="2" class="h"/>',
  house: '<path d="M2 24L24 4L46 24H40V43H8V24Z"/><rect x="20" y="30" width="8" height="13" class="h"/><rect x="11" y="27" width="6" height="6" class="h" opacity=".6"/>',
  gift: '<rect x="6" y="20" width="36" height="24" rx="2"/><rect x="4" y="13" width="40" height="9" rx="2" opacity=".8"/><rect x="21" y="13" width="6" height="31" class="h"/><path d="M24 13C19 3 8 5 12 11C14 14 21 13 24 13ZM24 13C29 3 40 5 36 11C34 14 27 13 24 13Z" style="fill:none;stroke:currentColor;stroke-width:2.6"/>',
  coin: '<ellipse cx="24" cy="24" rx="18" ry="20"/><rect x="18" y="18" width="12" height="12" rx="1.5" class="h"/><path d="M24 4V10M24 38V44" class="hs" style="fill:none;stroke-width:0"/>',
  clock: '<circle cx="24" cy="24" r="19"/><path d="M24 11V25L33 31" class="hs" style="fill:none;stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round"/><circle cx="24" cy="24" r="2" class="h"/>',
  key: '<circle cx="15" cy="17" r="11"/><circle cx="15" cy="17" r="4.5" class="h"/><path d="M22 25L42 45" style="stroke:currentColor;stroke-width:5;stroke-linecap:round;fill:none"/><path d="M36 39L41 34M30 33L34 29" style="stroke:currentColor;stroke-width:4;stroke-linecap:round;fill:none"/>',
  snow: '<g style="stroke:currentColor;stroke-width:3;stroke-linecap:round;fill:none"><path d="M24 4V44M6.7 14L41.3 34M6.7 34L41.3 14"/><path d="M19 8L24 12L29 8M19 40L24 36L29 40M5 20L10.5 20.5L10 26M43 20L37.5 20.5L38 26M5 28L10.5 27.5L10 22M43 28L37.5 27.5L38 22" style="stroke-width:2"/></g>',
  hanabi: '<g style="stroke:currentColor;stroke-width:3;stroke-linecap:round"><path d="M24 8V16M24 30V38M9 23H17M31 23H39M13 12L18.5 17.5M29.5 28.5L35 34M35 12L29.5 17.5M18.5 28.5L13 34"/></g><circle cx="24" cy="23" r="3"/><circle cx="6" cy="41" r="2.5"/><circle cx="42" cy="40" r="2"/><circle cx="40" cy="6" r="1.8"/>',
  kokeshi: '<circle cx="24" cy="12" r="9"/><path d="M15 22C15 22 13 44 24 44C35 44 33 22 33 22Z" opacity=".85"/><path d="M15 10Q24 0 33 10Q24 6 15 10Z" class="h"/><circle cx="21" cy="13" r="1.4" class="h"/><circle cx="27" cy="13" r="1.4" class="h"/><rect x="15" y="29" width="18" height="5" class="h" opacity=".55"/>',
  tanuki: '<circle cx="9.5" cy="12" r="5.5"/><circle cx="38.5" cy="12" r="5.5"/><circle cx="24" cy="27" r="17"/><ellipse cx="16.5" cy="25" rx="4.6" ry="6" class="h" transform="rotate(20 16.5 25)"/><ellipse cx="31.5" cy="25" rx="4.6" ry="6" class="h" transform="rotate(-20 31.5 25)"/><circle cx="17" cy="24.5" r="1.6"/><circle cx="31" cy="24.5" r="1.6"/><ellipse cx="24" cy="32" rx="3.4" ry="2.4" class="h"/>',
  bento: '<rect x="4" y="10" width="40" height="28" rx="5" opacity=".6"/><rect x="8" y="14" width="15" height="20" rx="3"/><rect x="26" y="14" width="14" height="9" rx="2"/><rect x="26" y="25" width="14" height="9" rx="2" opacity=".8"/><circle cx="15.5" cy="24" r="4" class="h"/>',
  book: '<path d="M3 9Q14 5 24 11Q34 5 45 9V39Q34 35 24 41Q14 35 3 39Z"/><path d="M24 11V41" class="hs" style="fill:none;stroke-width:1.8"/><path d="M8 16Q14 14 19 17M8 22Q14 20 19 23M29 17Q34 14 40 16M29 23Q34 20 40 22" class="hs" style="fill:none;stroke-width:1.3"/>',
  bag: '<path d="M9 18H39L42 44H6Z"/><path d="M16 18V12A8 8 0 0 1 32 12V18" style="fill:none;stroke:currentColor;stroke-width:3.2"/><circle cx="17" cy="25" r="1.8" class="h"/><circle cx="31" cy="25" r="1.8" class="h"/>',
  cross: '<path d="M18 4H30V18H44V30H30V44H18V30H4V18H18Z"/>',
  note: '<path d="M18 36V8L40 3V31" style="fill:none;stroke:currentColor;stroke-width:3.2;stroke-linejoin:round"/><ellipse cx="13" cy="37" rx="7" ry="5.5"/><ellipse cx="35" cy="32" rx="7" ry="5.5"/><path d="M18 8L40 3V12L18 17Z"/>',
  momiji: '<path d="M24 3L28 13L35 9L33 19L44 17L37 26L41 33L31 32L28 36L25 36L25 45L23 45L23 36L20 36L17 32L7 33L11 26L4 17L15 19L13 9L20 13Z"/>',
  cloud: '<path d="M12 36A9 9 0 0 1 11 18A12 12 0 0 1 34 14A10 10 0 0 1 38 36Z"/><path d="M16 40L14 45M24 40L22 45M32 40L30 45" style="stroke:currentColor;stroke-width:2.4;stroke-linecap:round;fill:none"/>',
  camera: '<path d="M4 14H14L17 9H31L34 14H44V40H4Z"/><circle cx="24" cy="26" r="9.5" class="h"/><circle cx="24" cy="26" r="5.2"/><circle cx="38" cy="19" r="1.6" class="h"/>',
  ticket: '<path d="M3 12H45V20A4 4 0 0 0 45 28V36H3V28A4 4 0 0 0 3 20Z"/><path d="M32 12V36" class="hs" style="fill:none;stroke-width:1.8;stroke-dasharray:3 3"/><path d="M10 19H25M10 24H25M10 29H20" class="hs" style="fill:none;stroke-width:1.8;stroke-linecap:round"/>',
  beer: '<rect x="7" y="15" width="25" height="29" rx="3"/><path d="M32 20H37A5 5 0 0 1 37 36H32" style="fill:none;stroke:currentColor;stroke-width:3.4"/><path d="M5 16Q6 5 14 9Q18 3 25 8Q32 5 34 15Z"/><path d="M14 22V38M21 22V38" class="hs" style="fill:none;stroke-width:1.6;stroke-linecap:round"/>',
  tree: '<rect x="21" y="32" width="6" height="13"/><path d="M24 3L38 20H10Z"/><path d="M24 12L42 32H6Z" opacity=".85"/>',
  bell: '<circle cx="24" cy="27" r="15"/><rect x="9" y="9" width="30" height="5.5" rx="2.7"/><path d="M10 26H38" class="hs" style="fill:none;stroke-width:2"/><circle cx="24" cy="30.5" r="2.4" class="h"/><path d="M24 30.5V35" class="hs" style="fill:none;stroke-width:2"/>',
  eye: '<path d="M2 24Q24 3 46 24Q24 45 2 24Z"/><circle cx="24" cy="24" r="9" class="h"/><circle cx="24" cy="24" r="4.5"/><circle cx="27" cy="21" r="1.6"/>',
  hand: '<rect x="13" y="21" width="22" height="22" rx="7"/><rect x="13" y="6" width="5" height="20" rx="2.5"/><rect x="19.5" y="3" width="5" height="23" rx="2.5"/><rect x="26" y="5" width="5" height="21" rx="2.5"/><rect x="32.5" y="10" width="5" height="17" rx="2.5"/><path d="M13 30L6 22Q4 20 6.5 18.5Q9 17 11 19.5L16 26Z"/>',
  smile: '<circle cx="24" cy="24" r="20"/><circle cx="17" cy="20" r="2.8" class="h"/><circle cx="31" cy="20" r="2.8" class="h"/><path d="M13 29Q24 41 35 29" class="hs" style="fill:none;stroke-width:3.2;stroke-linecap:round"/>',
  mic: '<rect x="16" y="3" width="16" height="26" rx="8"/><path d="M9 22A15 15 0 0 0 39 22M24 37V45M16 45H32" style="fill:none;stroke:currentColor;stroke-width:3;stroke-linecap:round"/><path d="M20 10H28M20 15H28M20 20H28" class="hs" style="fill:none;stroke-width:1.5"/>',
  frog: '<ellipse cx="24" cy="31" rx="19" ry="12"/><circle cx="14" cy="17" r="8"/><circle cx="34" cy="17" r="8"/><circle cx="14" cy="17" r="3.4" class="h"/><circle cx="34" cy="17" r="3.4" class="h"/><path d="M12 33Q24 41 36 33" class="hs" style="fill:none;stroke-width:2.4;stroke-linecap:round"/>',
  fruit: '<circle cx="24" cy="27" r="17"/><path d="M24 10C22 6 26 3 30 4C29 8 27 10 24 10Z"/><path d="M20 9Q24 12 28 9" class="hs" style="fill:none;stroke-width:1.6"/><circle cx="24" cy="27" r="2" class="h" opacity=".5"/>',
  plane: '<path d="M44 5L41 2L29 14L10 8L7 11L23 21L16 29L9 27L7 30L15 34L19 42L22 40L20 33L28 26L38 42L41 39L35 21Z"/>',
  crane: '<path d="M12 29L24 20L36 29L24 39Z"/><path d="M24 20L8 9L15 29Z" opacity=".65"/><path d="M24 20L37 5L35 27Z" opacity=".8"/><path d="M12 29L5 17L9 15L16 27Z"/><path d="M36 29L45 37L38 37Z"/>',
  paw: '<ellipse cx="24" cy="32" rx="11" ry="9.5"/><ellipse cx="9.5" cy="22" rx="4.6" ry="6" transform="rotate(-20 9.5 22)"/><ellipse cx="18.5" cy="12" rx="4.6" ry="6.5"/><ellipse cx="29.5" cy="12" rx="4.6" ry="6.5"/><ellipse cx="38.5" cy="22" rx="4.6" ry="6" transform="rotate(20 38.5 22)"/>'
};
function iconSVG(key, cls){
  var m = ICONS[key] || ICONS.sakura;
  return '<svg class="' + (cls || 'nicon') + '" viewBox="0 0 48 48" aria-hidden="true" fill="currentColor">' + m + '</svg>';
}

// Названия уровней: ключ → [название, иконка]. Придуманы по словам уровня (шутки, отсылки к аниме и японской культуре).
var LVL_META = {
  'L1.1':['Итадакимасу!','onigiri'],'L1.2':['Знакомство у Тории','torii'],'L1.3':['Дом, милый дом','house'],'L1.4':['Школьные будни','cap'],
  'L1.5':['Сколько на часах?','clock'],'L1.6':['Минутка до рамэна','ramen'],'L1.7':['Сэнсэй всё видит','eye'],'L1.8':['Твоё имя','spark'],
  'L1.9':['Страна восходящего солнца','sun'],'L1.10':['Главный герой — это я','daruma'],
  'L2.1':['Ирассяимасэ!','lantern'],'L2.2':['Рейд на конбини','bag'],'L2.3':['Шопинг в Акихабаре','phone'],'L2.4':['Дверь в любое место','key'],'L2.5':['Меню дня: тонкацу','bento'],
  'L3.1':['Завтрак чемпиона','tea'],'L3.2':['Лоу-фай кафе','note'],'L3.3':['Режим «ничего не делать»','cloud'],'L3.4':['Свидание в субботу','heart'],'L3.5':['Тренировочный арк','shuriken'],
  'L4.1':['Хатико ждёт','paw'],'L4.2':['Мандзю у храма','pagoda'],'L4.3':['Парк после уроков','tree'],'L4.4':['Календарь сакуры','sakura'],'L4.5':['Фотоальбом сезонов','camera'],
  'L4.6':['Тануки по соседству','tanuki'],'L4.7':['Котобус опаздывает','neko'],'L4.8':['Книжная лавка на углу','book'],'L4.9':['Алло, это я!','phone'],
  'L5.1':['Замок у моря','pagoda'],'L5.2':['Сёрфинг в Сёнане','wave'],'L5.3':['Торт на день рождения','gift'],'L5.4':['Автобус в дождь','umbrella'],'L5.5':['Восхождение на Фудзи','fuji'],
  'L6.1':['Поймай электричку','train'],'L6.2':['Додзё кандзи','katana'],'L6.3':['Зелёный свет, сэмпай','lantern'],'L6.4':['Карта сокровищ','coin'],'L6.5':['Тропа философа','bamboo'],
  'L7.1':['Караоке с дедушкой','mic'],'L7.2':['Кавайное лицо','smile'],'L7.3':['После уроков в дзюку','cap'],'L7.4':['Рука помощи','hand'],'L7.5':['Нос тэнгу','oni'],'L7.6':['Взгляд сквозь очки','eye'],
  'L8.1':['Клубничный дождь','cloud'],'L8.2':['Тост за здоровье!','beer'],'L8.3':['Офис после полуночи','moon'],'L8.4':['Генеральная уборка','spark'],'L8.5':['Лето, цикады, барбекю','furin'],
  'L8.6':['Зимние истории','snow'],'L8.7':['Мандарины и котацу','fruit'],
  'L9.1':['Танец красок','fan'],'L9.2':['Занавес кабуки','kimono'],'L9.3':['Таблетка от лени','cross'],'L9.4':['Чёрно-белая прогулка','moon'],'L9.5':['Дневник будущего','book'],
  'L9.6':['Розовое пианино','note'],'L9.7':['Общага и радуга','house'],
  'L10.1':['Дзидзо у входа','kokeshi'],'L10.2':['Шляпы для дзидзо','umbrella'],'L10.3':['Касса и экспресс','ticket'],'L10.4':['Последняя электричка','moon'],'L10.5':['Синкансэн до Токио','train'],
  'L10.6':['Скорый до зоопарка','paw'],'L10.7':['Пересадка в весну','sakura'],'L10.8':['Давным-давно…','fuji'],
  'L11.1':['Онсэн после мацури','onsen'],'L11.2':['Кемпинг у реки','tree'],'L11.3':['Хитрый прогульщик','kitsune'],'L11.4':['Кем стать, когда вырасту?','torii'],
  'L11.5':['Рок-группа «Ронин»','note'],'L11.6':['Вечер ужасов','oni'],'L11.7':['Мечта мангаки','spark'],
  'L12.1':['Танабата: раз в год','spark'],'L12.2':['Ками-сама, помоги','ema'],'L12.3':['Приёмный покой','cross'],'L12.4':['Доктор Икс','cross'],'L12.5':['Желания на бамбуке','bamboo'],
  'L12.6':['Ткачиха Орихимэ','kimono'],'L12.7':['Похмелье в понедельник','beer'],'L12.8':['Рентген-зрение','eye'],
  'L13.1':['Банк «Сакура»','sakura'],'L13.2':['Каратэ и острое карри','katana'],'L13.3':['Ганбаттэ, кошелёк!','bag'],'L13.4':['Суппон в свитере','frog'],'L13.5':['Слон, такси и чаевые','coin'],
  'L13.6':['Ухмылка тануки','tanuki'],'L13.7':['Обещание на мизинчиках','heart'],
  'L14.1':['Подарок от домовладельца','gift'],'L14.2':['Рождественская курица','snow'],'L14.3':['Сэмпай, заметь меня!','heart'],'L14.4':['Ловец игрушек','kokeshi'],'L14.5':['Предложение в Белый день','gift'],
  'L15.1':['Ночь в рёкане','moon'],'L15.2':['Киты и свадьба','koi'],'L15.3':['Олени и клёны Нары','momiji'],'L15.4':['Соба в Арасияме','ramen'],'L15.5':['Заселение в 15:00','key'],
  'L15.6':['Тысяча журавликов','crane'],'L15.7':['Купон на онсэн','onsen'],
  'L16.1':['Будильник не прозвенел','clock'],'L16.2':['Дзен сортировки мусора','fan'],'L16.3':['Письмо-рекомендация','book'],'L16.4':['Дораэмон, выручай!','bell'],'L16.5':['Секретный рейс','plane'],'L16.6':['Заблудиться в будущем','smile'],
  'L17.1':['Чайная церемония','tea'],'L17.2':['Салон «Катана»','katana'],'L17.3':['Зарплата сараримана','coin'],'L17.4':['Торговый центр 60-х','bag'],'L17.5':['Выиграл в лотерею','neko'],
  'L17.6':['Старый пруд — прыг-плюх','frog'],'L17.7':['Детектив Конан и лупа','eye'],
  'L18.1':['Идзакая после смены','lantern'],'L18.2':['Цветёт сакура','sakura'],'L18.3':['Квартира за 30 тысяч','house'],'L18.4':['Переезд в 5 утра','bag'],'L18.5':['Холодильник и свеча','lantern'],
  'L19.1':['Поклон в пояс','fan'],'L19.2':['Партия в сёги','ema'],'L19.3':['Вежливость 100-го уровня','spark'],'L19.4':['Ленивец-интроверт','tanuki'],'L19.5':['Ёкосо, дорогие гости','torii'],
  'L20.1':['Нашествие пришельцев','moon'],'L20.2':['Путешествие в Эдо','pagoda'],'L20.3':['Хобби: читать романы','book'],'L20.4':['Чайный домик под луной','tea'],'L20.5':['Загадка царапины','neko'],'L20.6':['Рассказчик ракуго','fan'],
  'L21.1':['Омамори на удачу','ema'],'L21.2':['Смог над заводом','cloud'],'L21.3':['Копилка и комар','coin'],'L21.4':['Вор-ниндзя','shuriken'],'L21.5':['Разыскивается: ёкай','oni'],'L21.6':['Чёрный кот на дороге','neko'],
  'L22.1':['Попутный ветер','furin'],'L22.2':['Снежные обезьяны','onsen'],'L22.3':['Ночь без сна','moon'],'L22.4':['Подобрал — теперь мой','paw'],'L22.5':['Волейбол на закате','sun'],
  'L23.1':['Эмодзи-шторм','smile'],'L23.2':['Хитрый списывальщик','kitsune'],'L23.3':['Пора уже, сэнсэй!','clock'],'L23.4':['Слёзы на перроне','train'],'L23.5':['Фейерверк выпускников','hanabi']
};
// Главы: [название, название итогового теста, сцена, палитра, насыщенность сцены]
var CH_META = {
  1:['Тропа новичка','Врата Тории','torii',0,1],
  2:['Лавки и фонари','Касса у выхода','lantern',1,0],
  3:['Один обычный день','Вечерний итог','day',2,1],
  4:['Дни и места','Календарный экзамен','pagoda',3,0],
  5:['Краски впечатлений','Экзамен на вершине','fuji',4,1],
  6:['Дороги и перекрёстки','Перекрёсток судьбы','crossroads',5,0],
  7:['Лица и семья','Семейный портрет','family',6,0],
  8:['Вкус дома','Праздничный банкет','bowl',7,1],
  9:['Палитра сезонов','Радужный свиток','seasons',8,1],
  10:['Рельсы Киото','Турникет судьбы','train',9,1],
  11:['Фестиваль мечтаний','Финал мацури','matsuri',10,1],
  12:['Звёздная неделя','Справка от врача','stars',11,1],
  13:['Копилка тануки','День в банке','coins',12,0],
  14:['Дарить и получать','Коробка с лентой','gift',13,0],
  15:['Японский вояж','Выписка из рёкана','plane',14,1],
  16:['Одолжи мне силу','Возврат долгов','hands',15,0],
  17:['Салон красоты','Выпуск новостей','salon',16,1],
  18:['Большой город','Квартплата','city',17,1],
  19:['Язык вежливости','Приём у директора','bow',18,0],
  20:['Скромность самурая','Печать смирения','castle',19,1],
  21:['Неприятности и суеверия','Протокол происшествия','spooky',20,1],
  22:['Всё как у людей','Выпускной вечер','sunset',21,0],
  23:['Последний лепесток','Диплом сэнсэя','sakura',22,1],
  'boss':['','','boss',23,1],
  'r6':['','','waterfall',24,1],
  'r12':['','','dojo',25,1],
  'r18':['','','steps',26,1]
};
var REV_META = {6:'Тренировка у водопада',12:'Турнир в додзё',18:'Тысяча ступеней'};
var BOSS_NAME = 'Великий Ёкай Лексикон';
function lvlMeta(nd){
  if (nd.type === 'end') return [(CH_META[nd.ch] || [])[1] || ('Итог главы ' + nd.ch), 'seal'];
  if (nd.type === 'rev') return [REV_META[nd.ch] || 'Повторение', 'pagoda'];
  return LVL_META[nd.key] || ['Уровень ' + nd.ch + '.' + nd.sub, 'sakura'];
}

// Палитры сцен: небо сверху/снизу, дальний/средний/ближний план, акцент
var PAL = [
  {s1:'#6b2a1c',s2:'#2b130e',c1:'#8f3b25',c2:'#5e2519',c3:'#2f130d',ca:'#ffb36b'},
  {s1:'#3d2208',s2:'#1a0f05',c1:'#6b4012',c2:'#4a2c0c',c3:'#261504',ca:'#ffc247'},
  {s1:'#35608f',s2:'#c98a6a',c1:'#4a7a8f',c2:'#3b6577',c3:'#26414f',ca:'#ffe27a'},
  {s1:'#3a2f6b',s2:'#1a1438',c1:'#55478f',c2:'#3f3470',c3:'#251d47',ca:'#ffd37a'},
  {s1:'#5b2a6e',s2:'#c4623a',c1:'#8a4a8f',c2:'#6a3375',c3:'#3b1c47',ca:'#ffd08a'},
  {s1:'#2b3f4e',s2:'#121d26',c1:'#3f5a6b',c2:'#2f4756',c3:'#1b2c37',ca:'#ffcf5a'},
  {s1:'#5a2f3a',s2:'#2a1519',c1:'#7d4452',c2:'#5e3140',c3:'#34191f',ca:'#ffc9a0'},
  {s1:'#6b2a12',s2:'#2e1209',c1:'#9a4a22',c2:'#73351a',c3:'#3d1b0d',ca:'#ffd24a'},
  {s1:'#1f6a6a',s2:'#4a2a6a',c1:'#3f8f7f',c2:'#2f6f6f',c3:'#1d3f4a',ca:'#ffb86b'},
  {s1:'#4a1a3a',s2:'#1c0d1c',c1:'#7a2f4f',c2:'#5a213d',c3:'#2e1020',ca:'#ff9f7a'},
  {s1:'#1a1a52',s2:'#0b0b2a',c1:'#2c2c7a',c2:'#212163',c3:'#12123a',ca:'#ff7ab8'},
  {s1:'#0f1a4a',s2:'#05081f',c1:'#243a85',c2:'#1a2a66',c3:'#0d1540',ca:'#bfe3ff'},
  {s1:'#0f4a35',s2:'#082318',c1:'#1f7a55',c2:'#165a40',c3:'#0b2e20',ca:'#ffd34a'},
  {s1:'#7a2255',s2:'#33102a',c1:'#b04a85',c2:'#8a3566',c3:'#4a1a38',ca:'#ffd1e6'},
  {s1:'#2f3d8a',s2:'#d9794a',c1:'#5a5aa8',c2:'#4a4590',c3:'#2a2860',ca:'#fff0b3'},
  {s1:'#1d5a3a',s2:'#0d2a1c',c1:'#3a8a5a',c2:'#2b6a46',c3:'#163a28',ca:'#d6ff9a'},
  {s1:'#5a3a7a',s2:'#261a38',c1:'#8a6aa8',c2:'#6a4f8a',c3:'#382850',ca:'#ffc4d6'},
  {s1:'#12123a',s2:'#05051a',c1:'#1e2a5a',c2:'#141c44',c3:'#0a1030',ca:'#3df2ff'},
  {s1:'#4a3f2a',s2:'#1f1a10',c1:'#7a6a45',c2:'#5a4d30',c3:'#302817',ca:'#f0d28a'},
  {s1:'#3a3f4a',s2:'#14161c',c1:'#5a606f',c2:'#444a58',c3:'#22252d',ca:'#e0453a'},
  {s1:'#2a1442',s2:'#0d0618',c1:'#4a2a6e',c2:'#371f55',c3:'#1a0d2c',ca:'#9aff6a'},
  {s1:'#1c4f78',s2:'#e8703a',c1:'#2f7a9a',c2:'#1f5f80',c3:'#123a52',ca:'#ffe08a'},
  {s1:'#8a3a68',s2:'#3a1a38',c1:'#b8618f',c2:'#8f4670',c3:'#4f2342',ca:'#ffd0e0'},
  {s1:'#5a0f1f',s2:'#14040a',c1:'#7a1a30',c2:'#55101f',c3:'#260711',ca:'#ffb03a'},
  {s1:'#1a4a5a',s2:'#082028',c1:'#2f7a8f',c2:'#225f70',c3:'#0f323d',ca:'#bff6ff'},
  {s1:'#4a2a1a',s2:'#1a0f08',c1:'#7a4a2a',c2:'#5a361f',c3:'#2e1a0e',ca:'#ffc36b'},
  {s1:'#2a4a45',s2:'#0e1c1a',c1:'#4a7a70',c2:'#386058',c3:'#1c3430',ca:'#ffd08a'}
];
// Сцены 300×92. Цвета — классы: a (дальний), b (средний), c (ближний), x (акцент)
function sceneInner(name, rich, seed){
  var s = '', i;
  function stars(n){ var o = ''; for (var k = 0; k < n; k++){ var x = (seed * 53 + k * 47) % 296 + 2, y = (seed * 31 + k * 29) % 40 + 4; o += '<circle class="x" cx="' + x + '" cy="' + y + '" r="' + (k % 3 ? 0.9 : 1.4) + '" opacity="' + (k % 2 ? .5 : .85) + '"/>'; } return o; }
  function petals(n){ var o = ''; for (var k = 0; k < n; k++){ var x = (seed * 37 + k * 59) % 290 + 5, y = (seed * 19 + k * 23) % 70 + 6; o += '<ellipse class="x" cx="' + x + '" cy="' + y + '" rx="3" ry="1.8" opacity=".75" transform="rotate(' + (k * 40) + ' ' + x + ' ' + y + ')"/>'; } return o; }
  switch (name){
    case 'fuji':
      s = '<path class="a" d="M0 66L40 46L72 60L112 38L150 64L192 48L232 62L272 42L300 58V92H0Z"/><path class="b" d="M92 92L140 24H160L208 92Z"/><path class="w" d="M140 24H160L167.5 38L158 33L150 40L142 33L132.5 38Z"/>' +
        (rich ? '<circle class="x" cx="232" cy="24" r="11" opacity=".9"/><ellipse class="w" cx="60" cy="24" rx="22" ry="5" opacity=".18"/><ellipse class="w" cx="90" cy="30" rx="16" ry="4" opacity=".14"/>' : '') +
        '<path class="c" d="M0 84Q70 70 150 84T300 78V92H0Z"/>'; break;
    case 'torii':
      s = (rich ? '<circle class="x" cx="62" cy="26" r="12" opacity=".9"/>' + stars(12) : '') + '<path class="a" d="M0 70L60 52L120 66L190 48L250 64L300 54V92H0Z"/>' +
        '<g class="c" transform="translate(112 14) scale(1.5)"><path d="M-1 4Q30 9 61 4V9Q30 14 -1 9Z"/><rect x="7" y="16" width="46" height="3.6"/><rect x="10" y="9" width="4.4" height="40"/><rect x="45.6" y="9" width="4.4" height="40"/></g>' +
        '<path class="b" d="M0 86Q75 76 150 86T300 84V92H0Z"/>' + (rich ? '<path class="x" d="M96 84H204M112 88H188" opacity=".35" style="stroke:currentColor;stroke-width:1.4;fill:none"/>' : ''); break;
    case 'lantern':
      s = (rich ? stars(10) : '') + '<path class="a" d="M0 8Q150 28 300 8" style="fill:none;stroke-width:1.6"/>';
      var xs = rich ? [30, 80, 130, 180, 230, 275] : [60, 150, 240];
      for (i = 0; i < xs.length; i++){ var yy = 8 + 20 * Math.sin(Math.PI * xs[i] / 300) * 1.0 + 4; s += '<g transform="translate(' + xs[i] + ' ' + yy.toFixed(1) + ')"><path class="a" d="M0 0V6" style="stroke-width:1.4"/><ellipse class="x" cx="0" cy="22" rx="9" ry="12" opacity=".95"/><rect class="c" x="-6" y="8" width="12" height="3"/><rect class="c" x="-6" y="32" width="12" height="3"/><path class="c" d="M-8 18H8M-9 22H9M-8 27H8" style="fill:none;stroke-width:1;opacity:.45"/></g>'; }
      s += '<path class="c" d="M0 88Q70 82 150 88T300 86V92H0Z"/>'; break;
    case 'sakura':
      s = '<path class="a" d="M0 72Q60 56 120 70T300 62V92H0Z"/><path class="c" d="M-4 6Q70 14 120 40Q170 64 230 58" style="fill:none;stroke-width:5;stroke-linecap:round"/><path class="c" d="M70 12Q92 28 90 48M140 46Q158 30 190 32" style="fill:none;stroke-width:3;stroke-linecap:round"/>';
      var bl = [[30, 10], [60, 14], [92, 26], [88, 46], [118, 38], [146, 44], [162, 33], [190, 33], [222, 58], [48, 24], [104, 32]];
      for (i = 0; i < (rich ? bl.length : 5); i++) s += '<circle class="x" cx="' + bl[i][0] + '" cy="' + bl[i][1] + '" r="' + (6 + (i % 3)) + '" opacity="' + (i % 2 ? .85 : .65) + '"/>';
      s += (rich ? petals(10) : petals(3)) + '<path class="b" d="M0 86Q80 80 150 87T300 84V92H0Z"/>'; break;
    case 'pagoda':
      s = '<circle class="x" cx="60" cy="26" r="' + (rich ? 13 : 10) + '" opacity=".9"/><path class="a" d="M0 72L60 56L130 68L200 52L300 66V92H0Z"/>' +
        '<g class="c" transform="translate(196 6) scale(1.35)"><rect x="29" y="0" width="2" height="9"/><path d="M18 18L30 8L42 18Z"/><rect x="23" y="18" width="14" height="5"/><path d="M13 29L30 20L47 29Z"/><rect x="21" y="29" width="18" height="6"/><path d="M8 42L30 31L52 42Z"/><rect x="17" y="42" width="26" height="22"/></g>' +
        (rich ? '<path class="c" d="M20 92L36 50L52 92ZM42 92L60 56L78 92Z" opacity=".9"/>' : '') + '<path class="b" d="M0 88Q80 80 150 88T300 84V92H0Z"/>'; break;
    case 'bridge':
      s = '<circle class="x" cx="236" cy="22" r="11" opacity=".9"/>' + (rich ? stars(8) : '') + '<path class="a" d="M0 60L50 44L100 58L160 40L220 58L300 46V92H0Z"/>' +
        '<path class="b" d="M0 74H300V92H0Z"/><path class="c" d="M70 74Q150 20 230 74" style="fill:none;stroke-width:6;stroke-linecap:round"/><path class="c" d="M92 62V74M116 50V74M150 44V74M184 50V74M208 62V74" style="fill:none;stroke-width:2.4"/><path class="c" d="M60 74H240" style="stroke-width:5"/><path class="w" d="M20 82H80M120 84H190M220 82H280" opacity=".25" style="stroke-width:1.6;stroke-linecap:round"/>'; break;
    case 'moon':
      s = stars(rich ? 22 : 12) + '<circle class="x" cx="' + (rich ? 220 : 150) + '" cy="32" r="' + (rich ? 20 : 16) + '" opacity=".95"/><path class="a" d="M0 66L60 52L110 64L170 46L240 62L300 50V92H0Z"/>' +
        (rich ? '<path class="c" d="M16 92V60L30 52L44 60V92ZM120 92V66L136 56L152 66V92ZM170 92V70L184 62L198 70V92Z"/><path class="c" d="M242 70Q252 60 262 70Q267 60 270 52L274 60L282 56L280 70Z"/>' : '<path class="c" d="M0 84Q80 74 150 84T300 80V92H0Z"/>'); break;
    case 'koi':
      s = '<rect class="a" width="300" height="92" opacity=".5"/><ellipse cx="70" cy="62" rx="52" ry="14" class="w" opacity=".1"/><ellipse cx="220" cy="38" rx="38" ry="10" class="w" opacity=".1"/>' +
        '<g class="x" transform="translate(52 28) rotate(-12)"><path d="M0 14C14 -3 38 -3 52 14C38 31 14 31 0 14Z"/><path d="M50 14L66 2L63 14L66 26Z"/><circle cx="10" cy="11" r="2" class="c"/></g>' +
        (rich ? '<g class="w" transform="translate(180 46) rotate(8) scale(.8)" opacity=".9"><path d="M0 14C14 -3 38 -3 52 14C38 31 14 31 0 14Z"/><path d="M50 14L66 2L63 14L66 26Z"/><circle cx="10" cy="11" r="2" class="c"/></g>' : '') +
        '<circle class="c" cx="250" cy="66" r="13" opacity=".9"/><circle class="c" cx="20" cy="26" r="9" opacity=".9"/>' + (rich ? '<circle class="x" cx="252" cy="62" r="3.5"/>' : ''); break;
    case 'train':
      s = '<path class="a" d="M0 60L50 40L96 58L150 36L206 56L260 42L300 58V92H0Z"/>' + (rich ? '<path class="b" d="M96 92L140 30H160L204 92Z" opacity=".6"/><circle class="x" cx="250" cy="22" r="10" opacity=".9"/>' : '') +
        '<path class="b" d="M0 80H300V92H0Z"/><path class="w" d="M0 78H300" opacity=".5" style="stroke-width:1.4"/><g class="c"><path d="M30 76V58C30 50 40 46 56 46H250C262 46 270 56 278 76Z"/><rect x="44" y="52" width="26" height="8" rx="3" class="x" opacity=".8"/><rect x="82" y="52" width="26" height="8" rx="3" class="x" opacity=".8"/><rect x="120" y="52" width="26" height="8" rx="3" class="x" opacity=".8"/><rect x="158" y="52" width="26" height="8" rx="3" class="x" opacity=".8"/><rect x="196" y="52" width="26" height="8" rx="3" class="x" opacity=".8"/></g>'; break;
    case 'onsen':
      s = stars(rich ? 14 : 6) + '<path class="a" d="M0 62L70 44L140 60L220 40L300 58V92H0Z"/><ellipse class="b" cx="150" cy="74" rx="110" ry="16"/><ellipse class="x" cx="150" cy="72" rx="96" ry="11" opacity=".35"/>' +
        '<circle class="c" cx="38" cy="76" r="12"/><circle class="c" cx="262" cy="78" r="14"/><circle class="c" cx="76" cy="84" r="8"/>' +
        '<g class="w" style="fill:none;stroke-width:3;stroke-linecap:round" opacity=".45"><path d="M120 62q-6 -8 0 -16t0 -16"/><path d="M150 62q-6 -8 0 -16t0 -18"/><path d="M180 62q-6 -8 0 -16t0 -16"/></g>'; break;
    case 'stars':
      s = '<path class="b" d="M-20 70L130 10L320 -10V30L120 80Z" opacity=".5"/>' + stars(rich ? 34 : 16) + '<circle class="x" cx="70" cy="24" r="4.5"/><circle class="x" cx="232" cy="52" r="4.5"/>' +
        '<path class="x" d="M70 24L232 52" opacity=".35" style="stroke-width:1.2;stroke-dasharray:3 4"/>' + (rich ? '<path class="c" d="M262 92Q268 50 292 30" style="fill:none;stroke-width:3"/><rect class="x" x="270" y="44" width="7" height="14" opacity=".9"/><rect class="w" x="282" y="34" width="7" height="14" opacity=".7"/>' : '');
      break;
    case 'wave':
      for (i = 0; i < 5; i++){ for (var j = 0; j < 8; j++){ var cx = j * 44 - (i % 2 ? 22 : 0), cy = 34 + i * 14; s += '<g style="fill:none;stroke-width:1.8" class="' + (i % 2 ? 'b' : 'a') + '"><path d="M' + (cx - 20) + ' ' + cy + 'a20 20 0 0 1 40 0M' + (cx - 14) + ' ' + cy + 'a14 14 0 0 1 28 0M' + (cx - 8) + ' ' + cy + 'a8 8 0 0 1 16 0"/></g>'; } }
      s += '<circle class="x" cx="' + (rich ? 230 : 150) + '" cy="22" r="' + (rich ? 12 : 9) + '" opacity=".9"/>'; break;
    case 'bamboo':
      s = '<circle class="x" cx="214" cy="26" r="12" opacity=".85"/>' + (rich ? stars(6) : '') + '<rect class="a" width="300" height="92" opacity=".25"/>';
      var bx = rich ? [20, 52, 84, 126, 170, 214, 252, 284] : [40, 120, 200, 270];
      for (i = 0; i < bx.length; i++){ var hh = 70 + (i * 13) % 20; s += '<g class="' + (i % 2 ? 'b' : 'c') + '"><rect x="' + bx[i] + '" y="' + (92 - hh) + '" width="7" height="' + hh + '"/><path d="M' + (bx[i] - 1) + ' ' + (92 - hh + 22) + 'h9M' + (bx[i] - 1) + ' ' + (92 - hh + 48) + 'h9" class="a" style="stroke-width:1.2;fill:none"/><path d="M' + (bx[i] + 7) + ' ' + (92 - hh + 8) + 'q12 -2 16 -9q-12 0 -16 9Z"/></g>'; }
      break;
    case 'day':
      s = '<circle class="x" cx="226" cy="26" r="13"/><ellipse class="w" cx="70" cy="22" rx="24" ry="5" opacity=".3"/><ellipse class="w" cx="140" cy="36" rx="18" ry="4" opacity=".22"/><path class="a" d="M0 66L50 54L110 64L190 50L300 64V92H0Z"/><path class="b" d="M18 92V70L40 56L62 70V92ZM98 92V66H142V92ZM170 92V72L192 58L214 72V92ZM240 92V68H276V92Z"/><rect class="x" x="104" y="72" width="8" height="8" opacity=".8"/><rect class="x" x="126" y="72" width="8" height="8" opacity=".8"/><path class="c" d="M0 86Q80 80 150 86T300 84V92H0Z"/>'; break;
    case 'crossroads':
      s = '<circle class="x" cx="250" cy="20" r="9" opacity=".8"/><path class="a" d="M0 58L60 44L130 56L200 42L300 56V92H0Z"/><path class="b" d="M0 70H300V92H0Z"/><path class="c" d="M0 76L140 72H160L300 76V92H0Z"/><path class="w" d="M20 84H280" opacity=".45" style="stroke-width:2;stroke-dasharray:10 8;fill:none"/><g class="c"><rect x="64" y="20" width="3" height="54"/><path d="M67 24H98L106 30L98 36H67Z"/><path d="M64 42H36L28 48L36 54H64Z"/><rect x="198" y="24" width="12" height="32" rx="3"/><rect x="203" y="56" width="3" height="18"/></g><circle class="x" cx="204" cy="31" r="3"/><circle class="w" cx="204" cy="40" r="3" opacity=".35"/><circle class="w" cx="204" cy="49" r="3" opacity=".35"/><path class="w" d="M110 80h10M126 80h10M142 80h10M158 80h10" opacity=".4" style="stroke-width:3;fill:none"/>'; break;
    case 'family':
      s = '<path class="a" d="M0 66L70 54L140 64L220 50L300 62V92H0Z"/><path class="c" d="M92 76V48L150 22L208 48V76Z"/><rect class="x" x="112" y="52" width="14" height="14" opacity=".9"/><rect class="x" x="174" y="52" width="14" height="14" opacity=".9"/><rect class="b" x="143" y="58" width="14" height="18"/><path class="x" d="M150 8c-3-5-10-2-7 3l7 7l7-7c3-5-4-8-7-3Z"/><g class="b"><circle cx="232" cy="62" r="5"/><rect x="228" y="67" width="8" height="14" rx="3"/><circle cx="248" cy="66" r="4"/><rect x="245" y="70" width="7" height="11" rx="3"/><circle cx="264" cy="70" r="3.2"/><rect x="261" y="73" width="6" height="8" rx="2.5"/></g><path class="b" d="M0 84Q80 78 150 84T300 82V92H0Z"/>'; break;
    case 'bowl':
      s = '<g class="w" style="fill:none;stroke-width:3;stroke-linecap:round" opacity=".35"><path d="M120 40q-6-8 0-16t0-14"/><path d="M150 38q-6-8 0-16t0-14"/><path d="M180 40q-6-8 0-16t0-14"/></g><path class="c" d="M70 50H230C230 76 196 90 150 90C104 90 70 76 70 50Z"/><ellipse class="x" cx="150" cy="50" rx="80" ry="7" opacity=".85"/><circle class="w" cx="128" cy="49" r="7" opacity=".9"/><circle class="b" cx="128" cy="49" r="3"/><path class="w" d="M160 48l24-1l-3 6Z" opacity=".7"/><path class="x" d="M214 6L176 52M224 10L184 54" style="stroke-width:3;stroke-linecap:round;fill:none"/><path class="a" d="M0 90Q75 82 150 90T300 88V92H0Z"/>'; break;
    case 'seasons':
      s = '<rect x="0" width="75" height="92" fill="#f4b6c8" opacity=".25"/><rect x="75" width="75" height="92" fill="#7be0a0" opacity=".22"/><rect x="150" width="75" height="92" fill="#f0a050" opacity=".25"/><rect x="225" width="75" height="92" fill="#dbe9ff" opacity=".25"/><g class="c"><rect x="35" y="56" width="4" height="28"/><rect x="110" y="56" width="4" height="28"/><rect x="185" y="56" width="4" height="28"/><rect x="260" y="56" width="4" height="28"/></g><circle cx="37" cy="46" r="16" fill="#f6a9c0"/><circle cx="112" cy="46" r="16" fill="#4fcf86"/><circle cx="187" cy="46" r="16" fill="#f08a3a"/><circle cx="262" cy="46" r="16" fill="#eaf3ff"/><path class="b" d="M0 84Q75 76 150 84T300 82V92H0Z"/>'; break;
    case 'matsuri':
      s = stars(8) + '<g class="x" style="stroke-width:2;stroke-linecap:round;fill:none"><path d="M70 12V22M70 46V56M48 34H58M82 34H92M55 19L62 26M78 42L85 49M85 19L78 26M62 42L55 49"/></g><g class="w" style="stroke-width:2;stroke-linecap:round;fill:none" opacity=".85"><path d="M214 8V16M214 36V44M194 26H202M226 26H234M200 13L206 19M222 33L228 39M228 13L222 19M206 33L200 39"/></g><path class="c" d="M0 72H300V92H0Z"/><path class="b" d="M16 72L40 54L64 72ZM120 72L146 52L172 72ZM226 72L250 54L274 72Z"/>';
      for (i = 0; i < 9; i++) s += '<circle class="x" cx="' + (20 + i * 32) + '" cy="' + (60 + (i % 2) * 5) + '" r="4.5" opacity=".95"/>';
      break;
    case 'coins':
      s = stars(8) + '<circle class="x" cx="226" cy="32" r="20"/><rect class="c" x="218" y="24" width="16" height="16"/><path class="b" d="M0 84Q75 76 150 84T300 82V92H0Z"/>';
      for (i = 0; i < 12; i++){ var cs = i < 4 ? 0 : (i < 9 ? 1 : 2), ci = i < 4 ? i : (i < 9 ? i - 4 : i - 9); s += '<ellipse class="x" cx="' + (50 + cs * 70) + '" cy="' + (82 - ci * 6) + '" rx="17" ry="5"/><path class="c" d="M' + (33 + cs * 70) + ' ' + (82 - ci * 6) + 'q17 8 34 0" style="fill:none;stroke-width:1.2"/>'; }
      break;
    case 'gift':
      s = '<rect class="c" x="100" y="42" width="100" height="44" rx="3"/><rect class="x" x="143" y="42" width="14" height="44"/><rect class="b" x="94" y="32" width="112" height="14" rx="3"/><rect class="x" x="143" y="32" width="14" height="14"/><path class="x" d="M150 32C130 8 106 18 120 30ZM150 32C170 8 194 18 180 30Z"/><rect class="b" x="26" y="62" width="40" height="24"/><rect class="x" x="44" y="62" width="4" height="24"/><rect class="b" x="236" y="66" width="36" height="20"/><rect class="x" x="252" y="66" width="4" height="20"/>';
      for (i = 0; i < 6; i++){ var hx = 20 + i * 52, hy = 14 + (i % 3) * 12; s += '<path class="x" d="M' + hx + ' ' + hy + 'c-3-5-10-2-7 3l7 7l7-7c3-5-4-8-7-3Z" opacity=".8"/>'; }
      break;
    case 'plane':
      s = '<circle class="x" cx="70" cy="62" r="16" opacity=".9"/><ellipse class="w" cx="90" cy="26" rx="30" ry="6" opacity=".25"/><ellipse class="w" cx="240" cy="50" rx="26" ry="5" opacity=".2"/><path class="a" d="M0 78Q60 66 120 76T300 70V92H0Z"/><path class="b" d="M0 86Q80 80 150 86T300 84V92H0Z"/><path class="w" d="M20 40H170" opacity=".4" style="stroke-width:1.6;stroke-dasharray:6 6;fill:none"/><g class="c" transform="translate(180 16)"><path d="M0 14L44 10L52 14L44 18Z"/><path d="M18 12L8 0H17L36 11Z"/><path d="M18 16L8 28H17L36 17Z"/><path d="M4 12L0 5H6L10 12Z"/></g>'; break;
    case 'hands':
      s = '<circle class="x" cx="150" cy="50" r="15" opacity=".95"/><g class="x" style="stroke-width:2.4;stroke-linecap:round;fill:none" opacity=".8"><path d="M150 22V12M150 78V88M122 50H112M178 50H188M130 30L123 23M170 30L177 23M130 70L123 77M170 70L177 77"/></g><path class="c" d="M0 78L58 68Q100 62 122 58L126 65Q104 78 62 86L0 92Z"/><path class="c" d="M300 78L242 68Q200 62 178 58L174 65Q196 78 238 86L300 92Z"/><path class="b" d="M0 90Q75 84 150 90T300 88V92H0Z"/>'+stars(6); break;
    case 'salon':
      s = '<ellipse class="c" cx="150" cy="44" rx="34" ry="42"/><ellipse class="a" cx="150" cy="44" rx="28" ry="36"/><path class="w" d="M132 28Q140 16 156 14" opacity=".5" style="fill:none;stroke-width:3;stroke-linecap:round"/><g class="x" style="stroke-width:3;fill:none;stroke-linecap:round"><path d="M40 20L92 68M40 68L92 20"/><circle cx="36" cy="16" r="6"/><circle cx="36" cy="72" r="6"/></g><path class="x" d="M230 24l3 9l9 3l-9 3l-3 9l-3-9l-9-3l9-3Z"/><path class="x" d="M262 54l2 6l6 2l-6 2l-2 6l-2-6l-6-2l6-2Z" opacity=".8"/><path class="b" d="M0 86Q80 80 150 86T300 84V92H0Z"/>'; break;
    case 'bow':
      s = '<path class="b" d="M0 80H300V92H0Z"/><path class="a" d="M0 18H300M0 46H300M60 0V80M150 0V80M240 0V80" opacity=".35" style="stroke-width:1.4;fill:none"/><g class="c" transform="translate(104 80) rotate(52)"><rect x="-6" y="-34" width="12" height="34" rx="5"/><circle cx="0" cy="-42" r="7"/></g><g class="c" transform="translate(196 80) scale(-1 1) rotate(52)"><rect x="-6" y="-34" width="12" height="34" rx="5"/><circle cx="0" cy="-42" r="7"/></g><path class="x" d="M150 36L128 10A32 32 0 0 1 172 10Z"/>'; break;
    case 'castle':
      s = '<circle class="x" cx="244" cy="24" r="12" opacity=".9"/><path class="a" d="M0 66L70 52L150 64L230 48L300 62V92H0Z"/><g class="c"><path d="M92 92L104 66H196L208 92Z"/><rect x="114" y="52" width="72" height="14"/><path d="M104 52L150 36L196 52Z"/><rect x="128" y="40" width="44" height="12"/><path d="M118 40L150 22L182 40Z"/><rect x="138" y="22" width="24" height="8"/><path d="M130 22L150 10L170 22Z"/></g><path class="w" d="M26 10L62 62" opacity=".7" style="stroke-width:3;stroke-linecap:round;fill:none"/><path class="b" d="M0 86Q80 80 150 86T300 84V92H0Z"/>'; break;
    case 'spooky':
      s = stars(8) + '<circle class="x" cx="214" cy="38" r="24" opacity=".95"/><path class="c" d="M48 26q8-8 14 0q6-8 14 0q-8 2-14 8q-6-6-14-8Z"/><path class="c" d="M100 40q6-6 10 0q4-6 10 0q-6 2-10 6q-4-4-10-6Z"/><path class="w" d="M70 72q0-14 10-14t10 14q-5-4-10 0t-10 0Z" opacity=".45"/><path class="c" d="M0 80Q80 70 150 80T300 78V92H0Z"/><g class="c"><ellipse cx="214" cy="66" rx="11" ry="12"/><circle cx="214" cy="50" r="8"/><path d="M207 46L208 37L213 44ZM221 46L220 37L215 44Z"/><path d="M225 70Q242 62 238 50" style="fill:none;stroke-width:3"/></g>'; break;
    case 'sunset':
      s = '<circle class="x" cx="150" cy="58" r="28"/><rect class="a" y="58" width="300" height="34"/><path class="w" d="M110 64H190M120 70H180M130 76H170" opacity=".35" style="stroke-width:2;stroke-linecap:round;fill:none"/><path class="c" d="M226 62L226 38L246 62Z"/><path class="c" d="M220 64H252L246 70H226Z"/><circle class="w" cx="60" cy="30" r="6"/><path class="c" d="M20 52V84M100 52V84M20 56H100M20 63H100" style="stroke-width:1.4;fill:none"/><path class="b" d="M0 88Q80 80 150 88T300 84V92H0Z"/>'; break;
    case 'boss':
      s = stars(6) + '<circle class="x" cx="150" cy="40" r="30" opacity=".9"/><path class="c" d="M120 26L112 2L134 16ZM180 26L188 2L166 16Z"/><path class="c" d="M106 44Q150 100 194 44L186 30Q150 8 114 30Z"/><path class="x" d="M128 40L142 44L128 48ZM172 40L158 44L172 48Z"/><path class="w" d="M132 60L136 68L140 60ZM160 60L164 68L168 60Z"/><path class="c" d="M0 84Q80 74 150 84T300 80V92H0Z"/>'; break;
    case 'waterfall':
      s = '<path class="b" d="M0 0H92L104 92H0Z"/><path class="b" d="M208 0H300V92H196Z"/><rect class="w" x="116" y="0" width="68" height="62" opacity=".75"/><path class="w" d="M126 0V60M142 0V64M158 0V60M174 0V64" opacity=".5" style="stroke-width:1.5;fill:none"/><ellipse class="w" cx="150" cy="64" rx="48" ry="9" opacity=".5"/><path class="c" d="M0 80Q80 70 150 82T300 76V92H0Z"/><circle class="x" cx="250" cy="20" r="8" opacity=".8"/>'; break;
    case 'dojo':
      s = '<ellipse class="x" cx="40" cy="30" rx="10" ry="13"/><ellipse class="x" cx="260" cy="30" rx="10" ry="13"/><g class="x" style="stroke-width:4;stroke-linecap:round;fill:none"><path d="M96 14L204 74M204 14L96 74"/></g><circle class="w" cx="150" cy="44" r="6"/><path class="c" d="M0 76H300V92H0Z"/><path class="b" d="M0 84H300" style="stroke-width:1.2;fill:none"/>'; break;
    case 'steps':
      s = '<circle class="w" cx="60" cy="22" r="9" opacity=".7"/>';
      for (i = 0; i < 7; i++) s += '<rect class="' + (i % 2 ? 'b' : 'c') + '" x="' + (i * 38) + '" y="' + (84 - i * 10) + '" width="300" height="92"/>';
      s += '<g class="x" transform="translate(240 -6) scale(.55)"><path d="M-1 4Q30 9 61 4V9Q30 14 -1 9Z"/><rect x="7" y="16" width="46" height="3.6"/><rect x="10" y="9" width="4.4" height="40"/><rect x="45.6" y="9" width="4.4" height="40"/></g>'; break;
    case 'city':
      s = stars(rich ? 14 : 7) + '<circle class="x" cx="250" cy="20" r="9" opacity=".9"/>';
      var bw = [[0, 40, 34], [30, 28, 52], [52, 36, 40], [84, 30, 62], [110, 40, 46], [146, 32, 56], [174, 38, 38], [208, 30, 64], [234, 36, 44], [264, 36, 54]];
      for (i = 0; i < bw.length; i++){ s += '<rect class="' + (i % 2 ? 'b' : 'c') + '" x="' + bw[i][0] + '" y="' + (92 - bw[i][2]) + '" width="' + bw[i][1] + '" height="' + bw[i][2] + '"/>'; if (rich || i % 3 === 0){ for (var wy = 0; wy < 3; wy++) for (var wx = 0; wx < 2; wx++) if ((i + wx + wy) % 3) s += '<rect class="x" x="' + (bw[i][0] + 6 + wx * 12) + '" y="' + (92 - bw[i][2] + 8 + wy * 12) + '" width="5" height="6" opacity=".8"/>'; } }
      break;
  }
  return s;
}
var _scIO = null;
function fillScenes(){
  var els = document.querySelectorAll('svg.scene.lz:not([data-o])'), i;
  function fill(s){
    var k = s.getAttribute('data-i'), u = (typeof BGS !== 'undefined' && BGS[k]) || BGI[k]; if (!u) return;
    s.insertAdjacentHTML('beforeend', '<image href="' + u + '" width="300" height="92" preserveAspectRatio="xMidYMid slice" decoding="async"/><rect width="300" height="92" fill="#06081a" opacity=".16"/>'); s.classList.add('ld');
  }
  for (i = 0; i < els.length; i++) els[i].setAttribute('data-o', '1');
  if (!('IntersectionObserver' in window)){ for (i = 0; i < els.length; i++) fill(els[i]); return; }
  if (!_scIO) _scIO = new IntersectionObserver(function(en){ en.forEach(function(e){ if (e.isIntersecting){ fill(e.target); _scIO.unobserve(e.target); } }); }, {rootMargin: '700px 0px'});
  for (i = 0; i < els.length; i++) _scIO.observe(els[i]);
}
function sceneSVG(ch, h, lazy){
  var m = CH_META[ch] || CH_META[1], p = PAL[m[3]], uid = 'sc' + ch + (h || ''), ph = (typeof BGS !== 'undefined' && BGS[SCN_IMG[m[2]]]) || BGI[SCN_IMG[m[2]]];
  if (ph && lazy) return '<svg class="scene lz" data-i="' + SCN_IMG[m[2]] + '" viewBox="0 0 300 92" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="300" height="92" fill="' + p.s2 + '"/></svg>';
  if (ph) return '<svg class="scene" viewBox="0 0 300 92" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><image href="' + ph + '" width="300" height="92" preserveAspectRatio="xMidYMid slice"/><rect width="300" height="92" fill="#06081a" opacity=".16"/></svg>';
  return '<svg class="scene" viewBox="0 0 300 92" preserveAspectRatio="xMidYMid slice" aria-hidden="true" style="--s1:' + p.s1 + ';--s2:' + p.s2 + ';--ca:' + p.c1 + ';--cb:' + p.c2 + ';--cc:' + p.c3 + ';--cx:' + p.ca + '">' +
    '<defs><linearGradient id="' + uid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--s1)"/><stop offset="1" style="stop-color:var(--s2)"/></linearGradient></defs>' +
    '<rect width="300" height="92" fill="url(#' + uid + ')"/>' + sceneInner(m[2], !!m[4], typeof ch === 'number' ? ch * 7 + 3 : String(ch).length * 13 + 5) + '</svg>';
}
// Фон и лепестки сакуры
function isMobileEnv(){
  try { return window.matchMedia('(max-width:768px)').matches || window.matchMedia('(pointer:coarse)').matches; } catch (e) { return false; }
}
// Лёгкий режим: 'auto' — включается на узких экранах (≤768px) и сенсорных устройствах, 'on' / 'off' — вручную
function liteMode(){
  var m = state && state.settings && state.settings.lite;
  return m === 'on' || (m !== 'off' && isMobileEnv());
}
function applyLite(rerender){
  var was = LITE, h = document.documentElement; LITE = liteMode();
  h.classList.toggle('lite', LITE); h.classList.toggle('nolite', !!(state && state.settings && state.settings.lite === 'off'));
  applyTheme();
  if (rerender && was !== LITE && document.getElementById('gmap')) renderGPath();
}
// ---- темы оформления: «Сакура» — по умолчанию, остальные включаются в «Данные» или кнопкой 🎨 на главной ----
var THEMES = [
  {id: 'sakura', name: 'Сакура', sub: 'по умолчанию', pv: 'linear-gradient(135deg,#3b2b9c,#ff6e9f)', tc: '#2a2070'},
  {id: 'neon', name: 'Неон-сити', sub: 'киберпанк', pv: 'linear-gradient(135deg,#0b0820,#ff2bd6 60%,#00e5ff)', tc: '#0b0820'},
  {id: 'ember', name: 'Угольный рыцарь', sub: 'тёмное фэнтези', pv: 'linear-gradient(135deg,#120e0c,#7a3a12 60%,#e8a33a)', tc: '#120e0c'},
  {id: 'pixel', name: '8-бит квест', sub: 'JRPG', pv: 'linear-gradient(135deg,#0b1230,#3552d6 60%,#ffd23f)', tc: '#0b1230'},
  {id: 'retro', name: 'Ретровейв', sub: 'закат 80-х', pv: 'linear-gradient(180deg,#12063a,#7b1fa2 50%,#ff3d8b 75%,#ffb347)', tc: '#1a0b3a'},
  {id: 'forest', name: 'Лес духов', sub: 'тихий сумрак', pv: 'linear-gradient(135deg,#0b2a2a,#2f8f6b 60%,#ffe9a8)', tc: '#0b2a2a'},
  {id: 'manga', name: 'Манга-тушь', sub: 'чёрно-белый комикс', pv: 'linear-gradient(135deg,#111,#f2f2f2 55%,#e11d2e)', tc: '#121212'}
];
function themeOf(){
  var id = state && state.settings && state.settings.theme;
  for (var i = 0; i < THEMES.length; i++) if (THEMES[i].id === id) return THEMES[i];
  return THEMES[0];
}
function themePickerHTML(){
  var cur = themeOf().id;
  return '<label>Тема оформления</label><div class="themes">' + THEMES.map(function(t){
    return '<button type="button" class="thm' + (t.id === cur ? ' on' : '') + '" data-act="setTheme" data-id="' + t.id + '" style="--tp:' + t.pv + '"><i></i><b>' + esc(t.name) + '</b><small>' + esc(t.sub) + '</small></button>';
  }).join('') + '</div>';
}
function setTheme(id){
  if (!state || !state.settings) return;
  state.settings.theme = id; save(); applyTheme();
  var ps = document.querySelectorAll('.thm'); for (var i = 0; i < ps.length; i++) ps[i].classList.toggle('on', ps[i].getAttribute('data-id') === themeOf().id);
  toast('🎨 Тема: ' + themeOf().name);
}
function applyTheme(){
  var th = themeOf(), de = document.documentElement;
  if (th.id === 'sakura') de.removeAttribute('data-theme'); else de.setAttribute('data-theme', th.id);
  var mt = document.querySelector('meta[name="theme-color"]'); if (mt) mt.setAttribute('content', th.tc);
  if (th.id === 'pixel' && !document.getElementById('thmfont')){ var lk = document.createElement('link'); lk.id = 'thmfont'; lk.rel = 'stylesheet'; lk.href = 'https://fonts.googleapis.com/css2?family=Pixelify+Sans:wght@400;700&display=swap'; document.head.appendChild(lk); }
  document.documentElement.classList.toggle('calm', !!(state && state.settings && state.settings.calm));
  var on = !(state && state.settings && state.settings.petals === false);
  document.body.classList.toggle('nopetals', !on);
  var n = LITE ? 5 : 12, pe = document.getElementById('petals');
  if (pe && pe.children.length !== n){ pe.parentNode.removeChild(pe); pe = null; }
  if (!pe){
    var d = document.createElement('div'); d.id = 'petals'; d.setAttribute('aria-hidden', 'true');
    var h = '';
    for (var i = 0; i < n; i++){
      h += '<i style="left:' + ((i * 83 + 11) % 100) + '%;--d:' + (14 + (i * 5) % 11) + 's;--dl:-' + ((i * 3.7) % 18).toFixed(1) + 's;--sz:' + (9 + (i * 3) % 8) + 'px;--sw:' + (30 + (i * 17) % 50) + 'px"></i>';
    }
    d.innerHTML = h; document.body.appendChild(d);
  }
}
function greetingJP(){
  var h = new Date().getHours();
  return h < 5 ? ['こんばんは', 'Доброй ночи'] : (h < 11 ? ['おはよう', 'Доброе утро'] : (h < 18 ? ['こんにちは', 'Добрый день'] : ['こんばんは', 'Добрый вечер']));
}

var _rvIO = null;
function observeRv(add){
  var els = document.querySelectorAll('.rv:not([data-o])'), i;
  if (!('IntersectionObserver' in window)){ for (i = 0; i < els.length; i++) els[i].classList.add('in'); return; }
  if (!_rvIO || !add){
    if (_rvIO) _rvIO.disconnect();
    _rvIO = new IntersectionObserver(function(en){
      var vis = en.filter(function(e){ return e.isIntersecting; }).sort(function(a, b){ return a.boundingClientRect.top - b.boundingClientRect.top; });
      vis.forEach(function(e, k){ var t = e.target; t.style.transitionDelay = Math.min(k, 9) * 55 + 'ms'; t.classList.add('in'); _rvIO.unobserve(t); setTimeout(function(){ t.style.transitionDelay = ''; }, 1000); });
    }, {rootMargin: '0px 0px -4% 0px', threshold: 0.05});
  }
  for (i = 0; i < els.length; i++){ els[i].setAttribute('data-o', '1'); _rvIO.observe(els[i]); }
}
var _lastView = '';
function closeAnim(m){
  if (!m || !m.classList.contains('open')) return;
  if (window.__noAnim || (window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches)){ m.classList.remove('open'); return; }
  m.classList.add('closing');
  setTimeout(function(){ m.classList.remove('open'); m.classList.remove('closing'); }, 240);
}
function ghostOut(app){
  if (window.__noAnim || !app.firstElementChild || (window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches)) return;
  var g = document.createElement('div');
  g.className = 'vghost'; g.setAttribute('aria-hidden', 'true'); g.setAttribute('inert', '');
  g.innerHTML = app.innerHTML.replace(/ data-act=/g, ' data-x=').replace(/ id=/g, ' data-id=');
  g.style.top = app.offsetTop + 'px'; g.style.width = app.offsetWidth + 'px'; g.style.left = app.offsetLeft + 'px';
  app.parentNode.appendChild(g);
  setTimeout(function(){ if (g.parentNode) g.parentNode.removeChild(g); }, 300);
}
function viewAnim(){
  var app = document.getElementById('app');
  if (!app || _lastView === view) return;
  if (_lastView && _lastView !== 'gpath' && _lastView !== 'path' && view !== 'gpath' && view !== 'path') ghostOut(app);
  _lastView = view; app.classList.remove('vin'); void app.offsetWidth; app.classList.add('vin');
}

/* ============ Тест (4 варианта ответа) ============ */
var quiz = null;
function startQuiz(){
  var pool = selectedPool();
  if (pool.length < 4){ toast('Для теста нужно минимум 4 карточки'); return; }
  var n = Math.min(state.settings.quizCount, pool.length);
  startQuizPool(shuffle(pool.slice()).slice(0, n), {type: 'normal', from: 'home'});
}
function startQuizPool(ids, cfg){
  cfg = cfg || {};
  quiz = {queue: ids.map(function(id){ return {id: id, retry: false}; }), i: 0, sess: newSess(),
          picked: null, opts: null, dir: 'jp', missed: [], done: false, correct: 0,
          type: cfg.type || 'normal', level: cfg.level || '', label: cfg.label || '', bonusXp: cfg.bonusXp || 30, from: cfg.from || 'home',
          maxHearts: cfg.hearts || 0, hearts: cfg.hearts || 0, firstTotal: ids.length, firstCorrect: 0,
          failed: false, result: null, bonus: 0, typed: !!cfg.typed, input: '', hint: false, lastOk: false,
          cm: {}, wrongRun: 0, kind: 'choice', lv: 0, expl: null};
  prepQuestion();
  go('quiz');
}
function quizAgain(){
  if (!quiz) return;
  var t = quiz.type, lv = quiz.level;
  if (t === 'level' || t === 'end') startLevelTest(lv);
  else if (t === 'skip') startSkip(lv);
  else if (t === 'boss') startBoss();
  else startQuiz();
}
function prepQuestion(){
  var q = quiz.queue[quiz.i]; if (!q) return;
  if (quiz.typed){ quiz.picked = null; quiz.hint = false; quiz.input = ''; return; }
  var c = byId(q.id);
  quiz.dir = pickDir(); quiz.kind = 'choice'; quiz.lv = 0; quiz.expl = null;
  var key = quiz.dir === 'jp' ? 'meaning' : 'jp', seen, opts;
  if (CR && state.settings.smartQuiz !== false){
    quiz.lv = CR.level(c, {cardMiss: quiz.cm[c.id] || 0, wrongRun: quiz.wrongRun || 0});
    // иногда вместо «что значит» — «как читается» (для слов с кандзи; чаще, если чтение подводит)
    if (quiz.type === 'normal' && CR.pickKind(c, state.stats.trap) === 'read'){
      var rq = CR.readingQuestion(c, state.cards, {level: quiz.lv});
      if (rq.enough){ quiz.kind = 'read'; quiz.opts = rq.opts; quiz.picked = null; return; }
    }
    // «ловушки»: омофоны, общие иероглифы, похожее чтение; после ошибок — меньше и проще
    var picks = CR.distractors(c, state.cards, key, quiz.lv >= 2 ? 2 : 3, {level: quiz.lv});
    if (picks.length >= 2){
      seen = {}; opts = [c].concat(picks).filter(function(x){ if (seen[x[key]]) return false; seen[x[key]] = 1; return true; });
      quiz.opts = shuffle(opts); quiz.picked = null; return;
    }
  }
  var same = [], other = [];
  state.cards.forEach(function(x){
    if (x.id === c.id || x[key] === c[key]) return;
    (x.tag === c.tag ? same : other).push(x);
  });
  shuffle(same); shuffle(other);
  var pk = same.slice(0, 3);
  if (pk.length < 3) pk = pk.concat(other.slice(0, 3 - pk.length));
  seen = {}; opts = [c].concat(pk).filter(function(x){ if (seen[x[key]]) return false; seen[x[key]] = 1; return true; });
  quiz.opts = shuffle(opts);
  quiz.picked = null;
}
function quizHint(c){
  if (!quiz || quiz.lv < 1 || quiz.picked !== null) return '';
  var t;
  if (quiz.kind === 'read') t = 'значение: ' + c.meaning;
  else if (quiz.dir === 'jp') t = (c.reading && c.reading !== c.jp) ? 'чтение: ' + c.reading : 'перевод начинается с «' + String(c.meaning || '?').charAt(0) + '…»';
  else t = 'начинается с «' + (c.reading || c.jp).charAt(0) + '»';
  return '<div class="qhint">💡 Подсказка · ' + esc(t) + '</div>';
}
function heartsHTML(){
  if (!quiz.maxHearts) return quiz.sess.combo >= 2 ? '🔥×' + quiz.sess.combo : '&nbsp;';
  var s = '';
  for (var i = 0; i < quiz.maxHearts; i++) s += i < quiz.hearts ? '❤️' : '🖤';
  return '<span class="hearts">' + s + '</span>';
}
function renderQuiz(){
  if (!quiz){ go('home'); return; }
  var app = $('#app'), total = quiz.queue.length;
  var top = '<div class="study-top"><button class="btn sec sm" data-act="quizExit">✕</button>' +
    '<div class="qprog"><i style="width:' + Math.round(quiz.i / total * 100) + '%"></i></div>' +
    '<div class="counts">' + heartsHTML() + '</div></div>';
  if (quiz.done || quiz.i >= total){ renderQuizEnd(top); return; }
  if (quiz.typed){ renderTyped(top); return; }
  var q = quiz.queue[quiz.i], c = byId(q.id), ru = quiz.dir === 'ru' && quiz.kind !== 'read';
  var label = quiz.type === 'boss' ? 'БОСС · ' : ((quiz.type === 'level' || quiz.type === 'skip') ? quiz.label + ' · ' : '');
  var html = top + '<div class="qcard"><div class="ask">' + label + (quiz.kind === 'read' ? 'Как читается?' : (ru ? 'Как это по-японски?' : 'Что это значит?')) + (q.retry ? ' · повтор ошибки' : '') + '</div>' +
    (ru ? '<div class="jp ruf">' + esc(c.meaning) + '</div>' : '<div class="jp">' + esc(c.jp) + '</div>') +
    '<div class="tools" style="position:absolute;top:8px;right:10px"><button class="ib" data-act="speak" title="Озвучить (S)">🔊</button></div></div>' + quizHint(c);
  html += '<div class="opts">' + quiz.opts.map(function(o, i){
    var cls = 'opt';
    if (quiz.picked !== null){
      if (o.id === c.id) cls += ' right';
      else if (i === quiz.picked) cls += ' wrong';
      else cls += ' dim';
    }
    var inner = quiz.kind === 'read' ? '<span class="t j">' + esc(o.reading) + '</span>' : ru ? '<span class="t j">' + esc(o.jp) + (o.reading && o.reading !== o.jp ? '<small>' + esc(o.reading) + '</small>' : '') + '</span>'
                   : '<span class="t">' + esc(o.meaning) + '</span>';
    return '<button class="' + cls + '" data-opt="' + i + '"><span class="n">' + (i + 1) + '</span>' + inner + '</button>';
  }).join('') + '</div>';
  if (quiz.picked !== null){
    var ok = quiz.opts[quiz.picked].id === c.id;
    html += '<div class="fb ' + (ok ? 'ok' : 'no') + '"><div>' + (ok ? '<b>Верно!</b>' : '<b>Неверно</b>') +
      '<div class="small muted">' + esc(c.jp) + (c.reading && c.reading !== c.jp ? ' (' + esc(c.reading) + ')' : '') + ' — ' + esc(c.meaning) + '</div></div>' +
      '<button class="btn' + (ok ? '' : ' sec') + '" data-act="quizNext">Дальше <kbd>Пробел</kbd></button></div>' +
      (!ok && quiz.expl && quiz.expl.text ? '<div class="why">💡 ' + esc(quiz.expl.text) + '</div>' : '');
  }
  app.innerHTML = html;
}
function renderQuizEnd(top){
  var s = quiz.sess, acc = quiz.firstTotal ? Math.round(quiz.firstCorrect / quiz.firstTotal * 100) : 0;
  var missed = quiz.missed.map(byId).filter(Boolean), perfect = missed.length === 0;
  var icon, title, note = '';
  if (quiz.type === 'boss'){
    if (quiz.result === 'pass'){ icon = '👑'; title = 'Босс повержен!'; note = 'Вы победили босса, весь путь закреплён. Бонус +150 XP.'; }
    else { icon = '💀'; title = 'Босс победил'; note = 'Закончились сердца. Повторите слова и попробуйте ещё раз.'; }
  } else if (quiz.type === 'skip'){
    if (quiz.result === 'pass'){ icon = '⚡'; title = 'Экстерн сдан!'; note = 'Все главы до этой засчитаны, можно начинать новую.' + (quiz.bonus ? ' Бонус +' + quiz.bonus + ' XP.' : ''); }
    else { icon = '💔'; title = 'Экстерн не сдан'; note = 'Закончились жизни. Пройдите главы по порядку или попробуйте ещё раз.'; }
  } else if (quiz.type === 'end'){
    if (quiz.result === 'pass'){ icon = '🏆'; title = quiz.label + ' пройден!'; note = 'Точность ' + acc + '% (нужно от 80%).' + (quiz.bonus ? ' Бонус +' + quiz.bonus + ' XP.' : ''); }
    else { icon = '😅'; title = 'Почти!'; note = 'Точность ' + acc + '%, нужно от 80%. Повторите слова главы и попробуйте снова.'; }
  } else if (quiz.type === 'level'){
    if (quiz.result === 'pass'){ icon = '🏆'; title = quiz.label + ' пройден!'; note = 'Точность ' + acc + '% (нужно от 80%).' + (quiz.bonus ? ' Бонус +' + quiz.bonus + ' XP.' : ''); }
    else { icon = '😅'; title = 'Почти!'; note = 'Точность ' + acc + '%, нужно от 80%. Повторите слова и попробуйте снова.'; }
  } else { icon = perfect ? '🏅' : '🎉'; title = perfect ? 'Без единой ошибки!' : 'Тест завершён'; }
  var back = quiz.from === 'path' ? 'К карте' : 'На главную';
  $('#app').innerHTML = top + '<div class="panel empty"><div class="big">' + icon + '</div><h2>' + title + '</h2>' +
    (note ? '<p class="muted">' + note + '</p>' : '') +
    '<div class="sum"><div><b>' + acc + '%</b><span>точность</span></div><div><b>+' + s.xp + '</b><span>XP</span></div><div><b>×' + s.best + '</b><span>лучшее комбо</span></div></div>' +
    (missed.length ? '<h3 style="text-align:center">Ошибки (' + missed.length + ')</h3><div style="text-align:center">' + missed.map(function(c){
      return '<div class="wl"><div class="rj">' + esc(c.jp) + '</div><div class="rm"><div class="rr">' + esc(c.reading) + '</div><div>' + esc(c.meaning) + '</div></div></div>';
    }).join('') + '</div>' : '') +
    '<div class="row-f" style="justify-content:center;margin-top:16px"><button class="btn" data-act="quizAgain">' + (quiz.type === 'boss' ? 'Ещё раз с боссом' : (quiz.type === 'skip' ? 'Попробовать ещё раз' : 'Ещё раз')) + '</button>' +
    (missed.length ? '<button class="btn sec" data-act="cramMissed">Потренировать ошибки</button>' : '') +
    '<button class="btn sec" data-act="quizExit">' + back + '</button></div></div>';
}
function awardBonus(xp){
  var st = state.stats, d = getDay(todayKey()), lv = level(st.xp);
  st.xp += xp; d.xp += xp;
  if (quiz) quiz.sess.xp += xp;
  if (level(st.xp) > lv){ toast('⭐ Новый уровень: ' + level(st.xp) + ' — ' + lvlTitle(level(st.xp))); }
}
function quizFinish(){
  quiz.done = true;
  var acc = quiz.firstTotal ? quiz.firstCorrect / quiz.firstTotal : 0, big = false;
  if (quiz.type === 'level'){
    quiz.result = acc >= 0.8 ? 'pass' : 'fail';
    if (quiz.result === 'pass'){ if (!state.path.cleared[quiz.level]){ state.path.cleared[quiz.level] = Date.now(); quiz.bonus = quiz.bonusXp; awardBonus(quiz.bonusXp); } big = true; }
  } else if (quiz.type === 'end'){
    quiz.result = acc >= 0.8 ? 'pass' : 'fail';
    if (quiz.result === 'pass'){ if (!state.path.cleared[quiz.level]){ state.path.cleared[quiz.level] = Date.now(); quiz.bonus = quiz.bonusXp; awardBonus(quiz.bonusXp); } big = true; }
  } else if (quiz.type === 'skip'){
    quiz.result = quiz.failed ? 'fail' : 'pass';
    if (quiz.result === 'pass'){ if ((state.path.skipTo || 0) < quiz.level){ state.path.skipTo = quiz.level; quiz.bonus = quiz.bonusXp; awardBonus(quiz.bonusXp); } big = true; }
  } else if (quiz.type === 'boss'){
    quiz.result = quiz.failed ? 'fail' : 'pass';
    state.path.bossBest = Math.max(state.path.bossBest || 0, Math.round(acc * 100));
    if (quiz.result === 'pass'){ state.path.bossWon = state.path.bossWon || Date.now(); awardBonus(150); big = true; }
  }
  if (quiz.missed.length === 0 && quiz.firstTotal >= 10 && quiz.result !== 'fail'){
    var a = unlock('quiz100');
    if (a) achPop(a);
    big = true;
  }
  endSession(quiz.sess);
  checkAch().forEach(function(a2){ toast('🏆 Достижение: ' + a2.t); big = true; });
  save();
  refreshMini();
  if (big){ confetti(quiz.type === 'boss' ? 220 : 140); sfx('goal'); }
  achCheckNow(1800);
}
function quizPick(i){
  if (!quiz || quiz.picked !== null || quiz.done || quiz.typed) return;
  var q = quiz.queue[quiz.i], c = byId(q.id);
  if (!quiz.opts[i]) return;
  quiz.picked = i;
  var ok = quiz.opts[i].id === c.id;
  if (CR){
    var qk = quiz.kind === 'read' ? 'read' : (quiz.dir === 'jp' ? 'meaning' : 'recall');
    CR.noteTrap(state.stats, qk, ok);
    if (ok){ quiz.wrongRun = 0; quiz.expl = null; }
    else {
      CR.noteCardMiss(c, qk);
      quiz.wrongRun = (quiz.wrongRun || 0) + 1; quiz.cm[c.id] = (quiz.cm[c.id] || 0) + 1;
      quiz.expl = CR.explain(c, quiz.opts[i], quiz.kind === 'read' ? 'read' : (quiz.dir === 'jp' ? 'meaning' : 'jp'), state.cards);
    }
  }
  var res = record(c, ok ? 2 : 0, 2, false, quiz.sess);
  if (ok){
    quiz.correct++;
    if (!q.retry) quiz.firstCorrect++;
  } else {
    if (quiz.missed.indexOf(c.id) < 0) quiz.missed.push(c.id);
    if (quiz.maxHearts) quiz.hearts = Math.max(0, quiz.hearts - 1);
    else if (!q.retry) quiz.queue.push({id: c.id, retry: true});
  }
  save();
  renderQuiz();
  refreshMini();
  afterRecord(res, ok);
  if (ok && state.settings.autoSpeak) speakCard(c);
}
function quizNext(){
  if (!quiz || quiz.picked === null) return;
  if (quiz.maxHearts && quiz.hearts <= 0){ quiz.failed = true; quizFinish(); renderQuiz(); return; }
  quiz.i++;
  if (quiz.i >= quiz.queue.length) quizFinish(); else prepQuestion();
  renderQuiz();
}


/* ============ Ввод ответа: ромадзи → кана и проверка ============ */
var RT = null;
function buildRT(){
  var t = {}, rows = {k: 'かきくけこ', g: 'がぎぐげご', s: 'さしすせそ', z: 'ざじずぜぞ', t: 'たちつてと', d: 'だぢづでど', n: 'なにぬねの',
                      h: 'はひふへほ', b: 'ばびぶべぼ', p: 'ぱぴぷぺぽ', m: 'まみむめも', r: 'らりるれろ'}, V = 'aiueo', r, i;
  for (i = 0; i < 5; i++) t[V[i]] = 'あいうえお'[i];
  for (r in rows) for (i = 0; i < 5; i++) t[r + V[i]] = rows[r][i];
  t.ya = 'や'; t.yu = 'ゆ'; t.yo = 'よ'; t.wa = 'わ'; t.wo = 'を'; t.wi = 'うぃ'; t.we = 'うぇ';
  t.shi = 'し'; t.chi = 'ち'; t.tsu = 'つ'; t.fu = 'ふ'; t.ji = 'じ';
  t.fa = 'ふぁ'; t.fi = 'ふぃ'; t.fe = 'ふぇ'; t.fo = 'ふぉ'; t.thi = 'てぃ'; t.dhi = 'でぃ'; t.tsa = 'つぁ';
  t.xtu = 'っ'; t.xtsu = 'っ'; t.ltu = 'っ'; t.ltsu = 'っ';
  var dg = {ky: 'き', gy: 'ぎ', sh: 'し', sy: 'し', ch: 'ち', ty: 'ち', cy: 'ち', j: 'じ', jy: 'じ', zy: 'じ', ny: 'に', hy: 'ひ', by: 'び', py: 'ぴ', my: 'み', ry: 'り', dy: 'ぢ', fy: 'ふ'},
      sm = {a: 'ゃ', u: 'ゅ', o: 'ょ', e: 'ぇ'}, d, v;
  for (d in dg) for (v in sm) t[d + v] = dg[d] + sm[v];
  return t;
}
function romajiToKana(s){
  if (!RT) RT = buildRT();
  s = s.replace(/ā/g, 'aa').replace(/ī/g, 'ii').replace(/ū/g, 'uu').replace(/ē/g, 'ee').replace(/ō/g, 'ou');
  var out = '', i = 0, n = s.length, ch, nx, len, sub, hit;
  while (i < n){
    ch = s.charAt(i);
    if (!/[a-z'\-]/.test(ch)){ out += ch; i++; continue; }
    if (ch === '-'){ out += 'ー'; i++; continue; }
    if (ch === "'"){ i++; continue; }
    if (ch === 'n'){
      nx = s.charAt(i + 1);
      if (nx === "'"){ out += 'ん'; i += 2; continue; }
      if (nx === 'n'){
        if (/[aiueoy]/.test(s.charAt(i + 2))){ out += 'ん'; i += 1; } else { out += 'ん'; i += 2; }
        continue;
      }
      if (!/[aiueoy]/.test(nx)){ out += 'ん'; i++; continue; }
    }
    nx = s.charAt(i + 1);
    if (nx === ch && /[bcdfghjklmpqrstvwxyz]/.test(ch)){ out += 'っ'; i++; continue; }
    if (ch === 't' && nx === 'c' && s.charAt(i + 2) === 'h'){ out += 'っ'; i++; continue; }
    hit = false;
    for (len = 4; len >= 1 && !hit; len--){
      sub = s.substr(i, len);
      if (RT[sub]){ out += RT[sub]; i += len; hit = true; }
    }
    if (!hit){ out += ch; i++; }
  }
  return out;
}
var VOWK = {a: 'あかがさざただなはばぱまやゃらわぁ', i: 'いきぎしじちぢにひびぴみりぃ', u: 'うくぐすずつづぬふぶぷむゆゅるぅゔ', e: 'えけげせぜてでねへべぺめれぇ', o: 'おこごそぞとどのほぼぽもよょろをぉ'};
function vowelKana(ch){
  var k;
  for (k in VOWK) if (VOWK[k].indexOf(ch) >= 0) return 'あいうえお'['aiueo'.indexOf(k)];
  return '';
}
// Приводит запись к единому виду: без пробелов и знаков, катакана → хирагана, ー → гласная, мелкие различия (ち/てぃ, を/お, おう/おお) сглажены.
function normJa(s){
  s = String(s).normalize('NFKC').toLowerCase();
  s = s.replace(/[ァ-ヶ]/g, function(c){ return String.fromCharCode(c.charCodeAt(0) - 0x60); });
  s = s.replace(/[\s~〜（）()\[\]{}「」『』…\.,。、・!?！？"'’“”\-+＋\/:：;；]/g, '');
  var out = '', i, ch, v;
  for (i = 0; i < s.length; i++){
    ch = s.charAt(i);
    if (ch === 'ー' && out.length){ v = vowelKana(out.charAt(out.length - 1)); out += v || 'ー'; }
    else out += ch;
  }
  out = out.replace(/てぃ/g, 'ち').replace(/でぃ/g, 'じ').replace(/ぢ/g, 'じ').replace(/づ/g, 'ず').replace(/を/g, 'お');
  out = out.replace(/([おこごそぞとどのほぼぽもよょろ])う/g, '$1お').replace(/([えけげせぜてでねへべぺめれ])い/g, '$1え');
  return out;
}
function userForms(val){
  var v = String(val).normalize('NFKC').toLowerCase().trim(), f = [normJa(v)];
  if (/[a-zāīūēō]/.test(v)) f.push(normJa(romajiToKana(v)));
  return f;
}
// Все допустимые записи слова: кандзи/кана и чтение, варианты через «/», скобки и «～» необязательны.
function answerForms(c){
  var forms = {};
  [String(c.jp), String(c.reading)].forEach(function(str){
    // скобки необязательны: без скобок и без их содержимого; затем делим по «/»
    [str.replace(/[（(][^）)]*[）)]/g, ''), str.replace(/[（）()]/g, '')].forEach(function(base){
      base.split(/[\/／]/).forEach(function(p){
        var vs = [p], cut = p.replace(/[～〜~].*$/, '');
        if (cut && cut !== p) vs.push(cut);
        vs.forEach(function(x){ var n = normJa(x); if (n) forms[n] = 1; });
      });
    });
  });
  return Object.keys(forms);
}
function checkAnswer(c, val){
  var u = userForms(val), m = String(c.meaning).trim().toLowerCase(), cands = [c];
  state.cards.forEach(function(x){ if (x.id !== c.id && String(x.meaning).trim().toLowerCase() === m) cands.push(x); });
  return cands.some(function(x){ return answerForms(x).some(function(f){ return u.indexOf(f) >= 0; }); });
}
function hintText(c){
  var r = String(c.reading).split(/[\/／]/)[0].replace(/[～〜（）()…＋.\s]/g, '');
  return r.charAt(0) + new Array(Math.max(0, r.length - 1) + 1).join('○') + ' (' + r.length + ' кана)';
}
function typedPreview(val){
  var v = String(val).normalize('NFKC').toLowerCase();
  if (!/[a-zāīūēō]/.test(v)) return '';
  var k = romajiToKana(v);
  return k && k !== v ? '→ ' + esc(k) : '';
}
function renderTyped(top){
  var q = quiz.queue[quiz.i], c = byId(q.id), answered = quiz.picked !== null;
  var label = quiz.type === 'boss' ? 'БОСС · ' : quiz.label + ' · ';
  var html = top + '<div class="qcard"><div class="ask">' + esc(label) + 'Напишите по-японски' + (quiz.maxHearts ? '' : ' · ' + (quiz.i + 1) + '/' + quiz.queue.length) + '</div>' +
    '<div class="jp ruf">' + esc(c.meaning) + '</div></div>';
  html += '<div class="typebox"><input id="typeIn" type="text" lang="ja" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" ' +
    'placeholder="каной, кандзи или ромадзи" class="' + (answered ? (quiz.lastOk ? 'ok' : 'no') : '') + '"' + (answered ? ' readonly' : '') + ' value="' + esc(quiz.input) + '">';
  if (!answered){
    html += '<div class="small muted tprev" id="typePrev">' + typedPreview(quiz.input) + '</div>' +
      (quiz.hint ? '<div class="small" style="color:var(--gold)">Подсказка: ' + esc(hintText(c)) + '</div>' : '') +
      '<div class="row-f"><button class="btn" data-act="typeSubmit">Проверить <kbd>Enter</kbd></button>' +
      (quiz.hint ? '' : '<button class="btn sec" data-act="typeHint">Подсказка</button>') +
      '<button class="btn sec" data-act="typeGiveUp">Не знаю</button></div></div>';
  } else {
    html += '</div><div class="fb ' + (quiz.lastOk ? 'ok' : 'no') + '"><div>' + (quiz.lastOk ? '<b>Верно!</b>' : '<b>Неверно</b>') +
      '<div class="small" style="margin-top:2px"><span class="jp">' + esc(c.jp) + '</span>' + (c.reading && c.reading !== c.jp ? ' (' + esc(c.reading) + ')' : '') + ' — ' + esc(c.meaning) + '</div>' +
      (!quiz.lastOk && quiz.input ? '<div class="small muted">Ваш ответ: ' + esc(quiz.input) + '</div>' : '') + '</div>' +
      '<div class="row-f"><button class="ib" data-act="speak" title="Озвучить (S)">🔊</button><button class="btn' + (quiz.lastOk ? '' : ' sec') + '" data-act="quizNext">Дальше <kbd>Пробел</kbd></button></div></div>';
  }
  $('#app').innerHTML = html;
  if (!answered){ var el = $('#typeIn'); if (el) el.focus(); }
}
function typedSubmit(giveUp){
  if (!quiz || !quiz.typed || quiz.picked !== null || quiz.done) return;
  var q = quiz.queue[quiz.i], c = byId(q.id), el = $('#typeIn'), val = giveUp ? '' : (el ? el.value : quiz.input);
  if (!giveUp && !String(val).trim()){ toast('Впишите ответ'); return; }
  var ok = !giveUp && checkAnswer(c, val);
  quiz.input = giveUp ? '' : val;
  quiz.picked = 1; quiz.lastOk = ok;
  var res = record(c, ok ? 2 : 0, 2, false, quiz.sess);
  if (ok){
    quiz.correct++;
    if (!quiz.hint) quiz.firstCorrect++;
  } else {
    if (quiz.missed.indexOf(c.id) < 0) quiz.missed.push(c.id);
    if (quiz.maxHearts) quiz.hearts = Math.max(0, quiz.hearts - 1);
  }
  save();
  renderQuiz();
  refreshMini();
  afterRecord(res, ok);
  if (ok && state.settings.autoSpeak) speakCard(c);
}
document.addEventListener('input', function(e){
  if (!e.target || e.target.id !== 'typeIn' || !quiz) return;
  quiz.input = e.target.value;
  var pv = $('#typePrev'); if (pv) pv.innerHTML = typedPreview(e.target.value);
});
document.addEventListener('keydown', function(e){
  if (!e.target || e.target.id !== 'typeIn' || !quiz || !quiz.typed) return;
  if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229){ e.preventDefault(); typedSubmit(false); }
});
/* ============ Карта уровней (путь Genki): главы → мини-уровни → итог главы ============ */
var LEVEL_WORDS = 12, LEVEL_MIX = 5, STUDY_MIX = 6, REV_Q = 25, REV_AT = [6, 12, 18], SKIP_Q = 40, SKIP_HEARTS = 5, BOSS_Q = 50, BOSS_HEARTS = 5;
var LAYOUT = null;
var LVL_ASSIGN = {"1": "009004000000000011139886415428882222263886543332344453114554454555545455555613336113638775979477778881947777738364913499", "2": "330020004021110112333114122012333032123300232334411122441", "3": "0003222222114101221132033112142340023121343320430004440241", "4": "50485230300226144177834433222323340184444433123133333374464655106565125464606661120077772501277788884887788", "5": "311100000001001222244121130222424122013333431233133440424434434", "6": "0110424031033331313144404422222110010003000343111322314330444442", "7": "341000003300150351221051320002230211244320323423152404554424141531524432", "8": "0003131011325511114666301122222626323336233043466644464464160046650552552261405030", "9": "66642200000026421651132263310220542012333024441143404134555025501065606064446565", "10": "614043500210000600624122113626211327631760235423024117733231420115566765665561435763475747370155255", "11": "1025300200061042211342123532113262223623333432322221241413144440656555554545046166666166", "12": "50006306446104466056155171211623623237735232537666342245024402314440666650066273756577277575714337452", "13": "026630665010026631111511040402020161302323324425440410253155405201565656665054", "14": "200230020322021131232113313322330124241322331124344434334404", "15": "0004001150616636656121152222211212113233436113000624442244633354055604552666555664056", "16": "10101000003521312121011021522222324324133543343404304153445554452535", "17": "4504060003000001531601111325511452541242223213033441113442222233446666561153431116566023", "18": "10020003303132044233311312022401221141444230244430302213340111442", "19": "22032202020032214211141111303312103123330034314443242430414444", "20": "3003311101011302431152404233221220125030334433351043344043355555255514", "21": "13300055024111150533152325002212223332155323233435545454554502543414", "22": "04200022013004013421110000242321412111333124332234244444430323", "23": "031113000330010100224144124242222331130323044134444231"};
function chapterTags(n){
  var t = [(n <= 12 ? 'Genki 1 - Lesson ' : 'Genki 2 - Lesson ') + n];
  if (n === 1) t.unshift('Genki 1 - Intro');
  return t;
}
function chapterTitle(n){
  return '';
}
// Раскладка строится один раз из встроенного словаря: порядок слов стабилен, поэтому уровни не «ездят».
function layout(){
  if (LAYOUT) return LAYOUT;
  var chapters = [], nodes = [], ch, s;
  for (ch = 1; ch <= 23; ch++){
    var tags = chapterTags(ch), keys = [];
    VOCAB.entries.forEach(function(e){ if (tags.indexOf(VOCAB.tags[e[0]]) >= 0) keys.push(e[1] + '|' + e[2]); });
    var k = Math.max(1, Math.round(keys.length / LEVEL_WORDS)), lv = [], asg = LVL_ASSIGN[ch], okA = !!asg && asg.length === keys.length;
    if (okA){
      for (s = 0; s < k; s++) lv.push([]);
      keys.forEach(function(kk, i){ var q = parseInt(asg.charAt(i), 16); if (lv[q]) lv[q].push(kk); else okA = false; });
      for (s = 0; s < k; s++) if (!lv[s].length) okA = false;
    }
    if (!okA){
      lv = [];
      for (s = 0; s < k; s++) lv.push(keys.slice(Math.floor(keys.length * s / k), Math.floor(keys.length * (s + 1) / k)));
    }
    chapters.push({n: ch, tags: tags, keys: keys, levels: lv});
    lv.forEach(function(ks, si){
      nodes.push({type: 'lvl', ch: ch, sub: si + 1, subs: k, key: 'L' + ch + '.' + (si + 1), keys: ks, earlier: [].concat.apply([], lv.slice(0, si))});
    });
    nodes.push({type: 'end', ch: ch, key: 'E' + ch, keys: keys, earlier: []});
    if (REV_AT.indexOf(ch) >= 0){
      var from = ch - 5, rk = [];
      for (var c2 = from; c2 <= ch; c2++) rk = rk.concat(chapters[c2 - 1].keys);
      nodes.push({type: 'rev', ch: ch, from: from, to: ch, key: 'R' + ch, keys: rk, earlier: []});
    }
  }
  LAYOUT = {chapters: chapters, nodes: nodes};
  return LAYOUT;
}
function keyIndex(){
  var m = {};
  state.cards.forEach(function(c){ m[c.jp + '|' + c.reading] = c; });
  return m;
}
function cardsOf(keys, idx){
  var out = [];
  keys.forEach(function(k){ if (idx[k]) out.push(idx[k]); });
  return out;
}
function isKnown(c){ return c.reps >= 2 && c.interval >= 6; }
function nodeStats(nd, idx){
  var cs = cardsOf(nd.keys, idx), seen = 0, known = 0, nw = 0, due = 0, now = Date.now();
  cs.forEach(function(c){
    if (isNew(c)) nw++;
    else { seen++; if (isKnown(c)) known++; if (c.nextReview <= now) due++; }
  });
  var total = cs.length, sp = total ? seen / total : 0, kp = total ? known / total : 0;
  var skipped = (state.path.skipTo || 0) > nd.ch;
  var cleared = !!state.path.cleared[nd.key] || (nd.type === 'lvl' && !!state.path.cleared[nd.ch]);
  // Уровень проходится ТОЛЬКО тестом (или экстерном). Изучение слов на прохождение и звёзды не влияет.
  var passed = skipped || (nd.type === 'lvl' ? (total === 0 || cleared) : cleared);
  var sm = (state.path.story && state.path.story[nd.key]) || {};
  var st1 = nd.type === 'lvl' && passed, st2 = st1 && !!sm[1], st3 = st2 && !!sm[2];
  var stars = (st1 ? 1 : 0) + (st2 ? 1 : 0) + (st3 ? 1 : 0);
  return {nd: nd, key: nd.key, type: nd.type, total: total, seen: seen, known: known, nw: nw, due: due, sp: sp, kp: kp,
          stars: stars, story1: !!sm[1], story2: !!sm[2], cleared: cleared, skipped: skipped, passed: passed};
}
// Однократная миграция старого прогресса: уровни, пройденные по старому правилу (80% слов), засчитываем как сданные тестом,
// а старый «Мастер» превращается в историю 1.
function migratePathV2(){
  var P = state.path;
  if (!P.story) P.story = {};
  if (P.v2) return;
  var L = layout(), idx = keyIndex();
  L.nodes.forEach(function(nd){
    if (nd.type !== 'lvl') return;
    var cs = cardsOf(nd.keys, idx), seen = 0;
    cs.forEach(function(c){ if (!isNew(c)) seen++; });
    if (cs.length && seen / cs.length >= 0.8 && !P.cleared[nd.key] && !P.cleared[nd.ch]) P.cleared[nd.key] = Date.now();
    if (P.master && P.master[nd.key]){ P.story[nd.key] = P.story[nd.key] || {}; if (!P.story[nd.key][1]) P.story[nd.key][1] = P.master[nd.key]; }
  });
  P.v2 = true;
  save();
}
function pathInfo(){
  migratePathV2();
  var L = layout(), idx = keyIndex(), nodes = L.nodes.map(function(nd){ return nodeStats(nd, idx); });
  var passedN = 0, seenAll = 0, totalAll = 0, cur = -1, i;
  nodes.forEach(function(l, k){
    l.idx = k;
    l.unlocked = k === 0 || nodes[k - 1].passed;
    if (l.passed) passedN++;
    if (l.type === 'lvl'){ seenAll += l.seen; totalAll += l.total; }
  });
  for (i = 0; i < nodes.length; i++){ if (!nodes[i].passed){ cur = i; break; } }
  var chapters = L.chapters.map(function(ch){
    var ls = nodes.filter(function(l){ return l.type === 'lvl' && l.nd.ch === ch.n; });
    var en = nodes.filter(function(l){ return l.type === 'end' && l.nd.ch === ch.n; })[0];
    var done = ls.filter(function(l){ return l.passed; }).length, sp = 0, tot = 0;
    ls.forEach(function(l){ sp += l.seen; tot += l.total; });
    return {n: ch.n, levels: ls.length, done: done, frac: tot ? sp / tot : 0, all: done === ls.length && !!en && en.passed,
            gold: ls.every(function(l){ return l.stars >= 3; }) && !!en && en.cleared};
  });
  var lvlNodes = nodes.filter(function(l){ return l.type === 'lvl'; });
  var boss = {unlocked: passedN === nodes.length, won: !!state.path.bossWon, best: state.path.bossBest || 0};
  return {nodes: nodes, chapters: chapters, passedN: passedN, cur: cur, boss: boss, seen: seenAll, total: totalAll,
          lvlTotal: lvlNodes.length, lvlPassed: lvlNodes.filter(function(l){ return l.passed; }).length};
}
function pathPassedRange(a, b){
  var info = pathInfo();
  for (var i = a - 1; i < b; i++){ var c = info.chapters[i]; if (!c || !c.levels || !c.all) return false; }
  return true;
}
function builtinIds(){
  return state.cards.filter(function(c){ return BUILTIN_TAG.test(c.tag); }).map(function(c){ return c.id; });
}
function nodeByKey(key){
  var nodes = layout().nodes;
  for (var i = 0; i < nodes.length; i++) if (nodes[i].key === key) return nodes[i];
  return null;
}
function nodeName(nd){
  if (nd.type === 'rev') return 'Повторение: главы ' + nd.from + '–' + nd.to;
  if (nd.type === 'end') return 'Итог главы ' + nd.ch;
  return 'Уровень ' + nd.ch + '.' + nd.sub;
}
function levelIds(key){
  var nd = nodeByKey(key); if (!nd) return [];
  return cardsOf(nd.keys, keyIndex()).map(function(c){ return c.id; });
}
// Слова прошлых уровней этой главы: сначала самые «слабые» (малый интервал), среди равных — случайные.
function earlierPick(nd, n, idx){
  var cs = cardsOf(nd.earlier || [], idx).filter(function(c){ return !isNew(c); });
  shuffle(cs);
  cs.sort(function(a, b){ return a.interval - b.interval; });
  return cs.slice(0, n);
}
function earlierAny(nd, n, idx){
  var cs = cardsOf(nd.earlier || [], idx);
  return shuffle(cs.slice()).slice(0, n);
}
function startLevelTest(key){
  var nd = nodeByKey(key); if (!nd) return;
  var idx = keyIndex(), ids;
  if (nd.type === 'end'){
    ids = shuffle(cardsOf(nd.keys, idx).map(function(c){ return c.id; }));
    if (ids.length < 4){ toast('В этой главе слишком мало слов для теста'); return; }
    startQuizPool(ids, {type: 'end', typed: true, level: key, label: lvlMeta(nd)[0], bonusXp: 50, from: 'path'});
    return;
  }
  if (nd.type === 'rev'){
    var cs = cardsOf(nd.keys, idx);
    ids = shuffle(cs.map(function(c){ return c.id; })).slice(0, REV_Q);
  } else {
    ids = cardsOf(nd.keys, idx).map(function(c){ return c.id; });
    earlierAny(nd, LEVEL_MIX, idx).forEach(function(c){ if (ids.indexOf(c.id) < 0) ids.push(c.id); });
    shuffle(ids);
  }
  if (ids.length < 4){ toast('В этом уровне слишком мало слов для теста'); return; }
  startQuizPool(ids, {type: 'level', level: key, label: nd.type === 'rev' ? 'Тест: ' + nodeName(nd) : 'Тест уровня ' + nd.ch + '.' + nd.sub,
                      bonusXp: nd.type === 'rev' ? 60 : 30, from: 'path'});
}
// Экстерн: 40 вопросов, 5 жизней; 50% слов из предыдущей главы, 50% — из всех глав до неё.
function startSkip(ch){
  var L = layout(), idx = keyIndex(), i;
  if (ch < 2 || ch > 23) return;
  var prev = shuffle(cardsOf(L.chapters[ch - 2].keys, idx).slice()), earlier = [];
  for (i = 1; i <= ch - 2; i++) earlier = earlier.concat(cardsOf(L.chapters[i - 1].keys, idx));
  shuffle(earlier);
  var half = SKIP_Q / 2, a = prev.slice(0, half), b = earlier.slice(0, half);
  if (a.length < half) b = earlier.slice(0, SKIP_Q - a.length);
  if (b.length < half) a = prev.slice(0, SKIP_Q - b.length);
  var ids = shuffle(a.concat(b).map(function(c){ return c.id; }));
  if (ids.length < 10){ toast('Для экстерна не хватает слов'); return; }
  startQuizPool(ids, {type: 'skip', level: ch, label: 'Экстерн: глава ' + ch, bonusXp: 80, hearts: SKIP_HEARTS, from: 'path'});
}
function levelStudy(key){
  var nd = nodeByKey(key); if (!nd) return;
  var idx = keyIndex(), now = Date.now(), map = {};
  cardsOf(nd.keys, idx).forEach(function(c){ map[c.id] = 1; });
  if (nd.type === 'lvl'){
    // подмешиваем слова прошлых уровней главы: делаем их «просроченными», чтобы они встретились в этом занятии
    earlierPick(nd, STUDY_MIX, idx).forEach(function(c){
      map[c.id] = 1;
      if (c.nextReview > now) c.nextReview = now;
    });
    save();
  }
  startReview({ids: map}, 'path');
  if (study){ study.levelKey = key; render(); }
}
function levelPractice(key){
  var nd = nodeByKey(key); if (!nd) return;
  var idx = keyIndex(), cs = cardsOf(nd.keys, idx), ids;
  if (nd.type === 'rev'){
    var seen = cs.filter(function(c){ return !isNew(c); });
    seen.sort(function(a, b){ return a.interval - b.interval; });
    ids = shuffle((seen.length >= 10 ? seen.slice(0, 30) : cs.slice(0, 30)).map(function(c){ return c.id; }));
  } else {
    ids = cs.map(function(c){ return c.id; });
    earlierAny(nd, STUDY_MIX, idx).forEach(function(c){ if (ids.indexOf(c.id) < 0) ids.push(c.id); });
  }
  startCramPool(ids, 'path');
  if (study){ study.levelKey = key; render(); }
}
function startBoss(){
  var ids = builtinIds();
  if (ids.length < 20){ toast('Для босса нужно не меньше 20 слов'); return; }
  startQuizPool(shuffle(ids.slice()).slice(0, Math.min(BOSS_Q, ids.length)), {type: 'boss', typed: true, from: 'path', hearts: BOSS_HEARTS});
}
function curLabel(info){
  if (info.cur < 0) return info.boss.won ? 'Все уровни и босс пройдены!' : 'Все уровни пройдены — вас ждёт босс';
  var nd = info.nodes[info.cur].nd, nm = lvlMeta(nd)[0];
  return 'Сейчас: «' + nm + '»';
}
function starsHTML(n){
  var s = '';
  for (var i = 0; i < 3; i++) s += i < n ? '★' : '<span class="off">★</span>';
  return s;
}
function ringSVG(size, frac){
  var R = size / 2 - 4, C = 2 * Math.PI * R;
  return '<svg class="nring" width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '"><circle class="rbg" cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + R + '"/>' +
    '<circle class="rfg" cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + R + '" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + (C * (1 - Math.min(1, frac))).toFixed(1) +
    '" transform="rotate(-90 ' + size / 2 + ' ' + size / 2 + ')"/></svg>';
}
var SHAPES = ['maru', 'ema', 'hishi', 'kikko', 'koban', 'sq'];
var SHAPE_D = {
  maru: 'M42 6a36 36 0 1 0 .01 0Z',
  ema: 'M42 6L76 26V75H8V26Z',
  hishi: 'M42 5L79 42L42 79L5 42Z',
  kikko: 'M42 5L76 24V60L42 79L8 60V24Z',
  koban: 'M42 4C63 4 77 21 77 42C77 63 63 80 42 80C21 80 7 63 7 42C7 21 21 4 42 4Z',
  sq: 'M17 7H67Q77 7 77 17V67Q77 77 67 77H17Q7 77 7 67V17Q7 7 17 7Z'
};
var DECO = ['sakura', 'bamboo', 'lantern', 'tree', 'koi', 'momiji', 'cloud', 'furin', 'fan', 'moon'];
function shapeSVG(kind, skipId){
  var d = SHAPE_D[kind] || SHAPE_D.maru, defs = '', st1 = '', st2 = '';
  if (skipId != null){
    defs = '<defs><linearGradient id="skA' + skipId + '" x1="0" x2="1" y1="0" y2="0"><stop offset=".5" stop-color="#d9493c"/><stop offset=".5" stop-color="#3a322e"/></linearGradient>' +
      '<linearGradient id="skB' + skipId + '" x1="0" x2="1" y1="0" y2="0"><stop offset=".5" stop-color="#8c2a22"/><stop offset=".5" stop-color="#1a1513"/></linearGradient></defs>';
    st1 = ' style="fill:url(#skA' + skipId + ');stroke:url(#skA' + skipId + ')"'; st2 = ' style="fill:url(#skB' + skipId + ');stroke:url(#skB' + skipId + ')"';
  }
  return '<svg class="nshape" viewBox="0 0 84 84" aria-hidden="true">' + defs + '<path class="sh2" d="' + d + '" transform="translate(0 5)"' + st2 + '/><path class="sh1" d="' + d + '"' + st1 + '/>' +
    '<path class="rim" d="' + d + '" transform="translate(42 42) scale(.8) translate(-42 -42)"/></svg>';
}
function bandsHTML(bands, H){
  return bands.map(function(b, i){
    var m = CH_META[b.k] || CH_META[1], p = PAL[m[3]], bot = b.b != null ? b.b : H;
    return '<div class="chbg" style="top:' + (b.t - 6) + 'px;height:' + (bot - b.t + (i ? 0 : 6)) + 'px;--b1:' + p.s1 + ';--b2:' + p.s2 + ';--bx:' + p.ca + '"></div>';
  }).join('');
}
var _pathTok = 0;
function kanjiNum(n){ var d = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九']; if (n < 10) return d[n]; if (n === 10) return '十'; if (n < 20) return '十' + d[n - 10]; return d[Math.floor(n / 10)] + '十' + d[n % 10]; }
function renderPath(){
  var info = pathInfo(), nodes = info.nodes, W = 300, ROW = 184, SROW = 206, BAN = 154;
  var offs = [0, 44, 70, 44, 0, -44, -70, -44], y = 8, items = [], pts = [], idx = 0, i, lastCh = 0, deco = '';
  var bands = [], iy = [], curY = -1;
  function P(h){ items.push(h); iy.push(y); }
  function startBand(k){ if (bands.length) bands[bands.length - 1].b = y; bands.push({k: k, t: y}); }
  function banner(ch, cls, title, seal, eye){
    startBand(ch);
    P('<div class="pbanner rv ' + cls + '" style="top:' + y + 'px;--bx:' + PAL[(CH_META[ch] || CH_META[1])[3]].ca + '">' + sceneSVG(ch, '', true) + '<div class="pbtitle"><span class="pbseal">' + seal + '</span><span class="pbtx"><i>' + eye + '</i><b>' + esc(title) + '</b></span></div></div>');
    y += BAN;
  }
  nodes.forEach(function(l, k){
    var nd = l.nd, isCur = info.cur === k, meta = lvlMeta(nd), special = nd.type !== 'lvl';
    if (nd.type === 'lvl' && nd.ch !== lastCh){
      lastCh = nd.ch;
      var cm = CH_META[nd.ch] || [];
      banner(nd.ch, 'chb', cm[0] || '', '<em>' + nd.ch + '</em>', 'ГЛАВА ' + nd.ch + ' · <span class="jp">第' + kanjiNum(nd.ch) + '章</span>');
    } else if (nd.type === 'rev'){
      banner('r' + nd.ch, 'chb revb', meta[0], '<em class="k">復</em>', 'ПОВТОРЕНИЕ · ГЛАВЫ ' + nd.from + '–' + nd.to);
    }
    var S = nd.type === 'rev' ? 100 : 84, cx = W / 2 + offs[idx % 8], cy = y + S / 2 + 6;
    if (isCur) curY = y;
    pts.push({cx: cx, cy: cy, passed: l.passed});
    var shape = nd.type === 'rev' ? 'ema' : SHAPES[(nd.ch * 5 + (nd.sub || 0) * 3 + k) % SHAPES.length];
    var skip = !l.unlocked && nd.type === 'lvl' && nd.sub === 1 && nd.ch > 1;
    var cls = 'node rv ' + (nd.type === 'lvl' ? 'sh-' + shape : nd.type) + (l.unlocked ? '' : ' lock') + (skip ? ' skip' : '') + (l.passed ? ' passed' : '') +
      (l.stars >= 3 && !special ? ' gold' : '') + (isCur ? ' cur' : '');
    var body, cap, num = '';
    if (nd.type === 'end'){
      body = '<span class="sealbox">' + (l.passed ? '済' : (l.unlocked ? '試' : '封')) + '</span>';
    } else {
      body = shapeSVG(shape, skip ? k : null) + iconSVG(meta[1], 'nicon');
    }
    cap = '<div class="ncap"><span class="nname">' + esc(meta[0]) + '</span><span class="nsub">' +
      (nd.type === 'lvl' ? '<span class="nst">' + starsHTML(l.stars) + '</span>' : (l.passed ? 'пройдено' : '')) + '</span>' +
      (nd.type === 'lvl' ? '<i class="npb" title="Изучено слов"><b style="width:' + Math.round(l.sp * 100) + '%"></b></i>' : '') + '</div>';
    P('<button class="' + cls + '" style="left:' + (cx - S / 2) + 'px;top:' + (cy - S / 2) + 'px;width:' + S + 'px;height:' + S + 'px" data-act="openLevel" data-lvl="' + l.key + '" aria-label="' + esc(meta[0]) + '">' +
      (isCur ? '<div class="bub">НАЧАТЬ</div>' : '') + body + (l.passed ? '<i class="tick">✓</i>' : '') + (skip ? '<i class="skp" title="Можно пропустить (экстерн)">«</i>' : (!l.unlocked ? '' : '')) + cap + '</button>');
    if (false){
      var di = DECO[(nd.ch * 3 + idx) % DECO.length];
      items.push('<div class="deco rv" style="top:' + (cy - 18) + 'px;' + (offs[idx % 8] > 0 ? 'left:6px' : 'right:6px') + '">' + iconSVG(di, 'dico') + '</div>');
    }
    y += special ? SROW : ROW; idx++;
  });
  var bn = info.boss, bs = 124;
  startBand('boss');
  P('<div class="pbanner rv chb bossb" style="top:' + y + 'px;--bx:#ffb03a">' + sceneSVG('boss', 'b', true) + '<div class="pbtitle"><span class="pbseal"><em class="k">鬼</em></span><span class="pbtx"><i>ФИНАЛ · 最終</i><b>' + esc(BOSS_NAME) + '</b></span></div></div>');
  y += BAN;
  var bcx = W / 2, bcy = y + bs / 2 + 6, bcur = info.cur < 0 && !bn.won;
  pts.push({cx: bcx, cy: bcy, passed: bn.won});
  if (curY < 0 && info.cur < 0) curY = y;
  P('<button class="node rv boss' + (bn.unlocked ? '' : ' lock') + (bn.won ? ' gold' : '') + (bcur ? ' cur' : '') + '" style="left:' + (bcx - bs / 2) + 'px;top:' + (bcy - bs / 2) + 'px;width:' + bs + 'px;height:' + bs + 'px" data-act="openLevel" data-lvl="boss" aria-label="Босс">' +
    (bcur ? '<div class="bub">В БОЙ!</div>' : '') + shapeSVG('kikko') + iconSVG('oni', 'nicon') +
    '<div class="ncap"><span class="nname">' + esc(BOSS_NAME) + '</span><span class="nsub">' + (bn.won ? 'побеждён' : (bn.best ? 'рекорд ' + bn.best + '%' : 'финальный босс')) + '</span></div></button>');
  var H = bcy + bs / 2 + 100, path = '';
  for (i = 0; i < pts.length - 1; i++){
    var a = pts[i], b = pts[i + 1], col = a.passed ? '#dcae45' : '#7a6454', dash = a.passed ? ' stroke-dasharray="14 8"' : ' stroke-dasharray="4 9"';
    path += '<path d="M' + a.cx + ' ' + a.cy + ' C' + a.cx + ' ' + (a.cy + 90) + ' ' + b.cx + ' ' + (b.cy - 90) + ' ' + b.cx + ' ' + b.cy + '" fill="none" stroke="' + col + '" stroke-width="' + (a.passed ? 5 : 4) + '" stroke-linecap="round"' + dash + '/>';
  }
  // полоса прогресса: сегмент на главу (1…23), сегменты повторений и босс
  var curNode = info.cur >= 0 ? nodes[info.cur].nd : null, segs = '', segN = 0;
  info.chapters.forEach(function(c){
    var curs = curNode && curNode.type !== 'rev' && curNode.ch === c.n;
    segs += '<div class="seg' + (c.gold ? ' gold' : (c.all ? ' done' : '')) + (curs ? ' curs' : '') + '" title="' + esc((CH_META[c.n] || [])[0] || '') + '"><i style="width:' + Math.round((c.all ? 1 : Math.min(0.97, c.frac)) * 100) + '%"></i></div>';
    segN++;
    if (REV_AT.indexOf(c.n) >= 0){
      var rv = nodes.filter(function(l){ return l.key === 'R' + c.n; })[0], rcur = curNode && curNode.type === 'rev' && curNode.ch === c.n;
      segs += '<div class="seg rv' + (rv.passed ? ' done' : '') + (rcur ? ' curs' : '') + '" title="Повторение"><i style="width:' + (rv.passed ? 100 : 0) + '%"></i></div>';
      segN++;
    }
  });
  segs += '<div class="seg boss' + (bn.won ? ' gold' : '') + '" title="Босс"><i style="width:' + (bn.won ? 100 : 0) + '%"></i></div>';
  segN++;
  var pct = info.total ? Math.round(info.seen / info.total * 100) : 0;
  var head = !curNode ? (bn.won ? 'Путь пройден!' : 'Босс!') : (curNode.type === 'rev' ? (REV_META[curNode.ch] || '') : ((CH_META[curNode.ch] || [])[0] || ''));
  var lim = Math.max(1100, window.innerHeight * 1.8), now = [], rest = [], tok = ++_pathTok;
  if (curY < 0) curY = 0;
  items.forEach(function(h, q){ (Math.abs(iy[q] - curY) <= lim ? now : rest).push({h: h, y: iy[q]}); });
  $('#app').innerHTML =
    '<div class="pathbar"><div class="pbtop"><b><span class="kz">道</span> Лексика</b><span>' + head + '</span></div>' +
      '<div class="segs" style="grid-template-columns:repeat(' + segN + ',1fr)">' + segs + '</div>' +
      '<div class="pbsub"><span>Уровней пройдено ' + info.lvlPassed + ' / ' + info.lvlTotal + ' · слов изучено ' + pct + '% (' + info.seen + ' / ' + info.total + ')</span><span class="grow"></span>' +
      '<button class="btn sec sm" data-act="toCurrent">К текущему</button></div></div>' +
    '<div class="pathwrap" id="pwrap" style="height:' + H + 'px">' + bandsHTML(bands, H) + '<svg class="pathsvg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + path + '</svg>' + now.map(function(o){ return o.h; }).join('') + '</div>' +
    '<p class="muted small" style="text-align:center">Уровень открывается, когда сдан тест предыдущего. ★ — тест сдан, ★★ — история 1, ★★★ — история 2. Изучение слов на звёзды не влияет. Экстерн: нажмите на первый уровень главы.</p>';
  observeRv(); fillScenes();
  scrollToCurrent(false);
  (function fillRest(){
    if (tok !== _pathTok || !rest.length) return;
    var wrap = document.getElementById('pwrap'); if (!wrap) return;
    var mid = window.pageYOffset + window.innerHeight / 2 - (wrap.getBoundingClientRect().top + window.pageYOffset);
    rest.sort(function(a, b){ return Math.abs(a.y - mid) - Math.abs(b.y - mid); });
    wrap.insertAdjacentHTML('beforeend', rest.splice(0, 8).map(function(o){ return o.h; }).join(''));
    observeRv(true); fillScenes();
    (window.requestIdleCallback ? function(f){ requestIdleCallback(f, {timeout: 120}); } : function(f){ setTimeout(f, 30); })(fillRest);
  })();
}
function scrollToCurrent(smooth){
  var el = document.querySelector('.node.cur') || document.querySelector('.node.boss');
  if (!el){ var all = document.querySelectorAll('.node.passed'); el = all.length ? all[all.length - 1] : null; }
  if (!el) return;
  var hh = ($('header.top') ? $('header.top').offsetHeight : 56) + 130;
  var top = el.getBoundingClientRect().top + window.pageYOffset - Math.max(hh, window.innerHeight * 0.35);
  try { window.scrollTo({top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto'}); } catch (e) { window.scrollTo(0, Math.max(0, top)); }
}
/* ============ Мастер: мини-история с пропусками ============ */
var MST_PASS = 0.8, MST_GAPS = 6, MST_DIST = 3;
var MST_FR = {
  A: {
    v: [['ゆきさんは{X}ことがすきだ。', 'Юки любит: {m}.'], ['けんさんは{X}ことができない。', 'Кэн не умеет: {m}.'], ['{X}ことは、とてもたいせつだ。', '«{m}» — это очень важно.'],
        ['あしたも、{X}つもりだ。', 'Завтра я тоже собираюсь: {m}.'], ['{X}まえに、てをあらう。', 'Перед действием «{m}» я мою руки.'], ['{X}ときは、きをつけてください。', 'Когда «{m}», будьте осторожны.']],
    a: [['このへやは{X}。', 'Эта комната — «{m}».'], ['きょうは{X}ひだった。', 'Сегодня был день, когда «{m}».'], ['けんさんのかばんは、とても{X}。', 'Сумка Кэна очень «{m}».'],
        ['ゆきさんは{X}ものがすきだ。', 'Юки нравятся вещи, которые «{m}».'], ['この本は{X}と思う。', 'Я думаю, эта книга «{m}».'], ['あのいえは{X}。', 'Тот дом — «{m}».']],
    n: [['ゆきさんは「{X}」ということばをならった。', 'Юки выучила слово «{m}».'], ['けんさんは「{X}」をノートにかいた。', 'Кэн записал в тетрадь «{m}».'], ['「{X}」は、よくつかうことばだ。', '«{m}» — часто используемое слово.'],
        ['せんせいは「{X}」についてはなした。', 'Учитель рассказал про «{m}».'], ['ゆきさんは「{X}」をこえにだしてよんだ。', 'Юки прочитала вслух «{m}».'], ['けんさんは「{X}」をなんどもいった。', 'Кэн несколько раз повторил «{m}».']],
    intro: ['きょう、ゆきさんはけんさんといっしょに、としょかんでにほんごをべんきょうした。', 'Сегодня Юки вместе с Кэном занималась японским в библиотеке.'],
    outro: ['たくさんことばをおぼえて、たのしいいちにちだった。', 'Выучили много слов — день получился весёлым.']
  },
  B: {
    v: [['{X}こと、できる？', 'Ты можешь: {m}?'], ['うん、{X}ことがすきだよ。', 'Да, я люблю: {m}.'], ['{X}まえに、なにをする？', 'Что ты делаешь перед «{m}»?'],
        ['{X}つもりだよ。', 'Я собираюсь: {m}.'], ['{X}ときは、どうするの？', 'Что делать, когда «{m}»?'], ['{X}ことは、むずかしいね。', '«{m}» — это непросто.']],
    a: [['それは{X}？', 'Это «{m}»?'], ['うん、とても{X}よ。', 'Да, очень «{m}».'], ['{X}ものがすき？', 'Любишь то, что «{m}»?'],
        ['きょうは{X}ね。', 'Сегодня «{m}», да?'], ['この本は{X}と思う？', 'Как думаешь, эта книга «{m}»?'], ['あれも{X}よ。', 'Вон то тоже «{m}».']],
    n: [['『{X}』って、どういういみ？', 'Что значит «{m}»?'], ['『{X}』は、よくきくことばだね。', '«{m}» — слово, которое часто слышишь.'], ['『{X}』を、もういちどいって。', 'Скажи «{m}» ещё раз.'],
        ['うん、『{X}』だよ。', 'Да, это «{m}».'], ['『{X}』を、ノートにかこう。', 'Запишем «{m}» в тетрадь.'], ['『{X}』は、にほんごでよくつかう？', 'Часто ли в японском говорят «{m}»?']],
    intro: ['ゆきさんとけんさんは、きょうしつではなしている。', 'Юки и Кэн разговаривают в классе.'],
    outro: ['ありがとう。またあした！', 'Спасибо. До завтра!']
  }
};
var MST_NOT_ADJ = /(なさい|ください|きれい|きらい|ていねい|キレイ|綺麗)$/;
function mstEligible(nd){ return !!nd && nd.type === 'lvl'; }
function mstKind(c){
  var m = String(c.meaning || '').split(';')[0].replace(/\s*\(.*?\)\s*/g, ' ').trim(), jp = c.jp || '', w1 = m.split(' ')[0].replace(/[,.:]+$/, '');
  if (/(ть|ться|тись|чь|йти)$/.test(w1) && /[うくぐすつぬむぶる]$/.test(jp)) return 'v';
  if (/い$/.test(jp) && /い$/.test(c.reading || '') && !MST_NOT_ADJ.test(jp) && /(ый|ий|ой|ая|яя|ое|ее|но|ко|во|ро)$/.test(m) && jp.length >= 2) return 'a';
  return 'n';
}
function mstMeaning(c){ return String(c.meaning || '').split(';')[0].replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim() || c.meaning; }
function mstHash(str){ var h = 2166136261; for (var i = 0; i < str.length; i++){ h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function mstRng(a){ return function(){ a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function mstShuf(arr, rnd){ var a = arr.slice(), i, j, t; for (i = a.length - 1; i > 0; i--){ j = Math.floor(rnd() * (i + 1)); t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function mstWords(key){
  var all = levelIds(key).map(byId).filter(Boolean);
  var ok = all.filter(function(c){ return c.jp.length <= 14 && !/[～〜…]/.test(c.jp); });
  return ok.length >= 4 ? ok : all;
}
// детерминированный выбор слов для истории v (0 или 1): вторая история берёт в первую очередь слова, которых не было в первой
function mstPick(key, v){
  var words = mstWords(key), n = Math.min(MST_GAPS, words.length), rnd0 = mstRng(mstHash(key + 'A'));
  var ord0 = mstShuf(words, rnd0), a = ord0.slice(0, n);
  if (v === 0) return {gaps: a, rest: ord0.slice(n)};
  var rest = ord0.slice(n), rnd1 = mstRng(mstHash(key + 'B'));
  var ord1 = mstShuf(rest, rnd1).concat(mstShuf(a, rnd1)).slice(0, n);
  var left = words.filter(function(c){ return ord1.indexOf(c) < 0; });
  return {gaps: ord1, rest: left};
}
function mstBuild(key, v){
  var P = mstPick(key, v), F = MST_FR[v ? 'B' : 'A'], rnd = mstRng(mstHash(key + 'F' + v));
  var cnt = {v: 0, a: 0, n: 0}, off = {v: Math.floor(rnd() * 6), a: Math.floor(rnd() * 6), n: Math.floor(rnd() * 6)};
  var sents = [{jp: F.intro[0], ru: F.intro[1], gap: -1}];
  P.gaps.forEach(function(c, gi){
    var k = mstKind(c), list = F[k], fr = list[(off[k] + cnt[k]++) % list.length];
    var parts = fr[0].split('{X}');
    sents.push({pre: parts[0], post: parts[1] || '', ru: fr[1].replace('{m}', mstMeaning(c)), gap: gi});
  });
  sents.push({jp: F.outro[0], ru: F.outro[1], gap: -1});
  if (v){ sents.forEach(function(s, i){ if (i > 0) s.spk = i % 2 ? 'ゆき' : 'けん'; }); }
  var dist = P.rest.slice(0, MST_DIST);
  return {v: v, sents: sents, gaps: P.gaps.map(function(c){ return c.id; }), bank: mstShuf(P.gaps.concat(dist), rnd).map(function(c){ return c.id; })};
}
function mstFullText(T){
  var gw = T.gaps.map(function(id){ return byId(id).jp; });
  return T.sents.map(function(s){ return s.gap < 0 ? s.jp : s.pre + gw[s.gap] + s.post; }).join('');
}

var mst = null;
function mstPal(ch){
  var m = CH_META[ch] || CH_META[1], p = PAL[m[3]];
  return {s1: p.s1, s2: p.s2, ca: p.ca};
}
function mstOpen(key, vWant){
  var info = pathInfo(), l = null;
  info.nodes.forEach(function(x){ if (x.key === key) l = x; });
  if (!l || !mstEligible(l.nd) || !l.passed){ toast('Истории открываются после сдачи теста уровня'); return; }
  state.path.master = state.path.master || {}; state.path.story = state.path.story || {};
  var sm = state.path.story[key] || {}, v = vWant;
  if (v == null) v = !sm[1] ? 0 : (!sm[2] ? 1 : 0);
  if (v === 1 && !sm[1]){ toast('Сначала пройдите историю 1'); return; }
  mst = {key: key, nd: l.nd, meta: lvlMeta(l.nd), v: v, checked: false, sel: -1};
  mstLoad(v);
  var ov = document.getElementById('mstov');
  if (!ov){ ov = document.createElement('div'); ov.id = 'mstov'; ov.className = 'mstov'; document.body.appendChild(ov); mstBind(ov); }
  var pl = mstPal(l.nd.ch);
  ov.style.setProperty('--b1', pl.s1); ov.style.setProperty('--b2', pl.s2); ov.style.setProperty('--bx', pl.ca);
  ov.classList.remove('closing'); ov.classList.add('open');
  mstRender();
  var bx = ov.querySelector('.mstbox'); if (bx) bx.scrollTop = 0;
}
function mstLoad(v){ gListenStop();
  mst.v = v; mst.T = mstBuild(mst.key, v);
  mst.placed = mst.T.gaps.map(function(){ return null; }); mst.checked = false; mst.sel = -1; mst.res = null;
}
function mstClose(){ gListenStop();
  var ov = document.getElementById('mstov');
  if (!ov || !ov.classList.contains('open')) return;
  try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {}
  var done = function(){ ov.classList.remove('open'); ov.classList.remove('closing'); mst = null; if (view === 'path') render(); };
  if (window.__noAnim || (window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches)){ done(); return; }
  ov.classList.add('closing'); setTimeout(done, 260);
}
function mstWordHTML(id, cls){
  var c = byId(id);
  return '<span class="mw ' + (cls || '') + '"><b>' + esc(c.jp) + '</b>' + (c.reading && c.reading !== c.jp ? '<i>' + esc(c.reading) + '</i>' : '') + '</span>';
}
function mstRender(){
  var ov = document.getElementById('mstov'); if (!ov || !mst) return;
  var T = mst.T, nd = mst.nd, ch = nd.ch, iconKey = mst.meta[1];
  var story = T.sents.map(function(s){
    var jp, lab = s.spk ? '<span class="spk">' + s.spk + '</span>' : '';
    if (s.gap < 0) jp = esc(s.jp);
    else if (mst.checked){
      // после проверки показываем ПОЛНЫЙ правильный текст; ошибочный выбор — зачёркнут рядом
      var pid2 = mst.placed[s.gap], right = T.gaps[s.gap], wrong = pid2 !== right;
      jp = esc(s.pre) + '<span class="gap full ok" style="cursor:default">' + mstWordHTML(right, 'in') + '</span>' + esc(s.post) +
        (wrong && pid2 != null ? '<span class="fix" style="color:#b3392f"><s>' + esc(byId(pid2).jp) + '</s></span>' : '');
    } else {
      var pid = mst.placed[s.gap], st = '';
      if (mst.sel === s.gap) st = ' sel';
      var inner = pid != null ? mstWordHTML(pid, 'in') : '<span class="ph">＿＿＿</span>';
      jp = esc(s.pre) + '<button class="gap' + (pid != null ? ' full' : '') + st + '" data-gap="' + s.gap + '" aria-label="пропуск ' + (s.gap + 1) + '">' + inner + '</button>' + esc(s.post);
    }
    return '<div class="ms' + (s.gap >= 0 ? ' hasgap' : '') + '">' + lab + '<div class="mjp">' + jp + '</div><div class="mru">' + esc(s.ru) + '</div></div>';
  }).join('');
  var used = {}; mst.placed.forEach(function(p){ if (p != null) used[p] = 1; });
  var bank = T.bank.map(function(id){
    return used[id] ? '<span class="mchip used" data-used="1">' + mstWordHTML(id) + '</span>' : '<button class="mchip" data-chip="' + id + '">' + mstWordHTML(id) + '</button>';
  }).join('');
  var filled = mst.placed.every(function(p){ return p != null; });
  var res = '';
  if (mst.checked && mst.res){
    var r = mst.res, pct = Math.round(r.acc * 100);
    res = '<div class="mres ' + (r.pass ? 'pass' : 'fail') + '"><div class="mbig">' + (r.pass ? '📖 История ' + (mst.v + 1) + ' пройдена!' : 'Почти…') + '</div><div>Верно ' + r.ok + ' из ' + r.n + ' · ' + pct + '%' +
      (r.pass ? (r.first ? ' · +' + r.xp + ' XP' : '') : ' · нужно от 80%') + '</div>' +
      '<p class="small">' + (r.pass ? 'Ниже — полная история с правильными словами. Прочитайте её и нажмите «Послушать». Когда будете готовы — «Дальше».' : 'Ниже — полная история с правильными словами. Прочитайте и послушайте её, затем попробуйте ещё раз.') + '</p></div>';
  }
  var btns = '';
  if (!mst.checked) btns = '<button class="btn fire" data-act="mstCheck"' + (filled ? '' : ' disabled') + '>Проверить</button><button class="btn sec" data-act="mstReset">Сбросить</button>';
  else btns = '<button class="btn sec" data-act="mstListen">🔊 Послушать историю</button>' + (mst.res.pass ? '<button class="btn fire" data-act="mstFinish">Дальше →</button>' : '<button class="btn fire" data-act="mstRetry">Ещё раз</button>');
  var smx = (state.path.story && state.path.story[mst.key]) || {}, mastered = !!smx[mst.v + 1];
  ov.innerHTML = '<div class="mstbox' + (mst.hints ? ' hints' : '') + '"><div class="msthead">' + sceneSVG(ch, 'g') + '<div class="mhin"><span class="mbadge">' + iconSVG(iconKey, 'nicon') + '</span><div class="mht"><small>' + '★'.repeat(mst.v + 2) + (mastered ? ' · ✓' : '') + '</small><b>' + esc(mst.meta[0]) + '</b></div>' +
    '<button class="qbtn mq" data-act="mstHint" aria-label="Подсказка">?</button><button class="mx" data-act="mstClose" aria-label="Закрыть">✕</button></div></div>' +
    '<div class="mstbody">' + gTipHTML() + '<p class="mhelp">' + (mst.v ? 'Диалог' : 'Дневник') + ': перетащите слова из банка в пропуски (или нажмите слово — оно встанет в выбранный пропуск). Под каждой фразой — подсказка-перевод. После проверки вы увидите историю целиком и сможете её послушать.</p>' +
    res + '<div class="mstory">' + story + '</div></div>' +
    (mst.checked ? '' : '<div class="mbank" id="mbank">' + bank + '</div>') +
    '<div class="mbtns">' + btns + '</div></div>';
}
function mstId(str){ var r = null; mst.T.bank.forEach(function(x){ if (String(x) === String(str)) r = x; }); return r; }
function mstPlace(gi, id){
  var cur = mst.placed.indexOf(id);
  if (cur >= 0) mst.placed[cur] = null;
  mst.placed[gi] = id; mst.sel = -1;
  var nx = mst.placed.indexOf(null); if (nx >= 0) mst.sel = nx;
  mstRender();
}
function mstFirstFree(){ return mst.sel >= 0 && mst.placed[mst.sel] == null ? mst.sel : mst.placed.indexOf(null); }
function mstCheck(){
  if (!mst || mst.checked || mst.placed.indexOf(null) >= 0) return;
  var n = mst.T.gaps.length, ok = 0;
  mst.T.gaps.forEach(function(id, i){ if (mst.placed[i] === id) ok++; });
  var acc = n ? ok / n : 0, pass = acc >= MST_PASS, first = false, xp = 25;
  state.path.master = state.path.master || {}; state.path.story = state.path.story || {};
  if (pass){
    var sm = state.path.story[mst.key] = state.path.story[mst.key] || {};
    if (!sm[mst.v + 1]){ sm[mst.v + 1] = Date.now(); first = true; awardBonus(xp); popXP(xp); }
    if (mst.v === 0 && !state.path.master[mst.key]) state.path.master[mst.key] = Date.now();
  }
  save();
  mst.checked = true; mst.res = {ok: ok, n: n, acc: acc, pass: pass, first: first, xp: xp};
  mstRender();
  if (!pass) sfx('bad');
  var bx = document.querySelector('#mstov .mstbox'); if (bx) bx.scrollTop = 0;
}
function mstBind(ov){
  var drag = null;
  function clr(){ drag = null; document.querySelectorAll('.mdrag').forEach(function(x){ x.remove(); }); ov.querySelectorAll('.gap.over').forEach(function(x){ x.classList.remove('over'); }); }
  window.addEventListener('pointercancel', clr); window.addEventListener('blur', clr);
  ov.addEventListener('click', function(e){
    if (!mst || mst.checked) return;
    if (drag && drag.moved) return;
    var g = e.target.closest('[data-gap]'), c = e.target.closest('[data-chip]');
    if (g){
      var gi = +g.dataset.gap;
      if (mst.placed[gi] != null){ mst.placed[gi] = null; mst.sel = gi; } else mst.sel = (mst.sel === gi ? -1 : gi);
      mstRender();
    } else if (c){
      var t = mstFirstFree(); if (t < 0) return;
      mstPlace(t, mstId(c.dataset.chip));
    }
  });
  // перетаскивание (мышь и палец)
  ov.addEventListener('pointerdown', function(e){
    if (!mst || mst.checked) return;
    var src = e.target.closest('[data-chip],[data-gap]'); if (!src) return;
    var id = src.dataset.chip != null ? mstId(src.dataset.chip) : (mst.placed[+src.dataset.gap]);
    if (id == null) return;
    clr();
    drag = {id: id, from: src.dataset.gap != null ? +src.dataset.gap : -1, x: e.clientX, y: e.clientY, moved: false, el: null, pid: e.pointerId};
  });
  window.addEventListener('pointermove', function(e){
    if (!drag || !mst) return;
    if (!drag.moved){
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < 9) return;
      drag.moved = true;
      var el = document.createElement('div'); el.className = 'mdrag'; el.innerHTML = mstWordHTML(drag.id);
      document.body.appendChild(el); drag.el = el;
    }
    e.preventDefault();
    drag.el.style.left = e.clientX + 'px'; drag.el.style.top = e.clientY + 'px';
    var t = document.elementFromPoint(e.clientX, e.clientY), g = t && t.closest ? t.closest('[data-gap]') : null;
    ov.querySelectorAll('.gap.over').forEach(function(x){ x.classList.remove('over'); });
    if (g) g.classList.add('over');
  }, {passive: false});
  window.addEventListener('pointerup', function(e){
    if (!drag) return;
    var d = drag; drag = null;
    if (!d.moved) return;
    if (d.el && d.el.parentNode) d.el.parentNode.removeChild(d.el);
    ov.querySelectorAll('.gap.over').forEach(function(x){ x.classList.remove('over'); });
    if (!mst) return;
    var t = document.elementFromPoint(e.clientX, e.clientY), g = t && t.closest ? t.closest('[data-gap]') : null;
    if (g){
      var gi = +g.dataset.gap, occ = mst.placed[gi];
      if (d.from >= 0){ mst.placed[d.from] = occ; mst.placed[gi] = d.id; mst.sel = -1; mstRender(); }
      else { if (occ != null) mst.placed[gi] = null; mstPlace(gi, d.id); }
    } else if (d.from >= 0){ mst.placed[d.from] = null; mst.sel = d.from; mstRender(); }
    setTimeout(function(){ drag = null; }, 0);
    d.moved = true; window.__mstDragEnd = Date.now();
  });
  ov.addEventListener('click', function(e){ if (window.__mstDragEnd && Date.now() - window.__mstDragEnd < 80){ e.stopPropagation(); } }, true);
}
function celebrateMaster(){
  if (!mst || !mst.res || !mst.res.pass) return;
  achCheckNow(1800);
  var r = mst.res, pl = mstPal(mst.nd.ch), info = pathInfo(), l = null;
  info.nodes.forEach(function(x){ if (x.key === mst.key) l = x; });
  var stars = l ? l.stars : 1, hasNext = mst.v === 0 && l && !l.story2;
  sfx('goal'); confetti(190);
  $('#celBox').innerHTML = '<div class="mcel" style="--bx:' + pl.ca + ';--b1:' + pl.s1 + ';--b2:' + pl.s2 + '">' +
    '<div class="mstamp">済</div><h2>' + (stars >= 3 ? 'Уровень пройден на 3 звезды!' : 'История ' + (mst.v + 1) + ' пройдена!') + '</h2><div class="mcn">' + esc(mst.meta[0]) + '</div>' +
    '<div class="mstars">' + [1, 2, 3].map(function(i){ return '<span class="' + (i <= stars ? 'on' : '') + '" style="animation-delay:' + (0.5 + i * 0.22) + 's">★</span>'; }).join('') + '</div>' +
    '<p class="muted">★ тест · ★★ история 1 · ★★★ история 2<br>Верно ' + r.ok + ' из ' + r.n + ' · ' + Math.round(r.acc * 100) + '%' + (r.first ? ' · +' + r.xp + ' XP' : '') + '</p>' +
    '<div class="row-f" style="justify-content:center;margin-top:12px">' + (hasNext ? '<button class="btn" data-act="mstNextStory">История 2 → ★★★</button>' : '') + '<button class="btn fire" data-act="mstDone">К карте</button></div></div>';
  $('#celebrate').classList.add('open');
}
function mstRetry(){ if (!mst) return; mstLoad(mst.v); mstRender(); var bx0 = document.querySelector('#mstov .mstbox'); if (bx0) bx0.scrollTop = 0; }
function mstFinish(){ if (mst && mst.res && mst.res.pass) celebrateMaster(); }
function mstNextStory(){ if (!mst) return; closeAnim($('#celebrate')); mstLoad(1); mstRender(); var bx1 = document.querySelector('#mstov .mstbox'); if (bx1) bx1.scrollTop = 0; }
function mstNext(){ if (!mst) return; mstLoad((mst.v + 1) % 2); mstRender(); var bx = document.querySelector('#mstov .mstbox'); if (bx) bx.scrollTop = 0; }
function mstListen(){
  if (!mst) return; gListenStop();
  var T = mst.T, gw = T.gaps.map(function(id){ return byId(id).jp; }), st = {stop: false}, gen = gGen, yu = castById('yuki'), ke = castById('ken');
  function pieces(arr, cm, done){
    (function one(k){
      if (st.stop || gen !== gGen) return;
      if (k >= arr.length){ done(); return; }
      var pc = arr[k], go = function(){ one(k + 1); };
      if (pc.url) gSpeakClip(pc.url, pc.text, 1.0, go, cm, function(){ speakWait(pc.text, 1.0, go, cm, 1); });
      else speakWait(pc.text, 1.0, go, cm);
    })(0);
  }
  (function next(i){
    if (st.stop || gen !== gGen || i >= T.sents.length) return;
    var s = T.sents[i], cm = mst.v ? (i % 2 ? yu : ke) : yu;
    var after = function(){ if (st.stop || gen !== gGen) return; setTimeout(function(){ next(i + 1); }, 500); };
    if (s.gap < 0){ speakWait(s.jp, 1.0, after, cm); return; }
    var c = byId(T.gaps[s.gap]), wt = c ? ttsText(c) : '', wu = gWordUrl(wt, cm.id), pre = String(s.pre || '').trim(), post = String(s.post || '').trim();
    if (wu && (!pre || gClipUrl(pre, cm)) && (!post || gClipUrl(post, cm))){
      var arr = []; if (pre) arr.push({text: pre}); arr.push({url: wu, text: wt}); if (post) arr.push({text: post});
      pieces(arr, cm, after);
    } else speakWait(s.pre + gw[s.gap] + s.post, 1.0, after, cm);
  })(0);
}

function closeLvl(){ closeAnim($('#lvlModal')); }
function openLevel(key){
  var info = pathInfo(), html;
  if (key === 'boss'){
    var ok = info.boss.unlocked;
    html = '<div style="text-align:center"><span class="sheetbadge boss">' + iconSVG('oni', 'nicon') + '</span><h2>' + esc(BOSS_NAME) + '</h2><div class="muted small">Босс: супер-комплексное повторение</div>' +
      '<p class="muted small">' + BOSS_Q + ' слов из всей лексики Genki I и II. Каждое слово нужно написать самому: каной, кандзи или ромадзи. У вас ' + BOSS_HEARTS + ' сердец: каждая ошибка отнимает одно. Закончатся — босс победил. ' +
      'За победу +150 XP.</p></div>' +
      (info.boss.best ? '<p class="small muted" style="text-align:center">Лучший результат: ' + info.boss.best + '%' + (info.boss.won ? ' · босс побеждён 👑' : '') + '</p>' : '');
    if (ok) html += '<div class="row-f" style="justify-content:center"><button class="btn fire big" data-act="bossFight">' + (info.boss.won ? 'Сразиться снова' : 'В бой!') + '</button><button class="btn sec" data-act="closeLvl">Закрыть</button></div>';
    else html += '<p style="text-align:center">🔒 Босс откроется, когда вы пройдёте все главы, итоговые тесты и повторения (или сдадите экстерн в последнюю главу).</p>' +
      '<div class="row-f" style="justify-content:center"><button class="btn sec" data-act="closeLvl">Закрыть</button></div>';
  } else {
    var l = null;
    info.nodes.forEach(function(x){ if (x.key === key) l = x; });
    if (!l) return;
    var nd = l.nd, rev = nd.type === 'rev', end = nd.type === 'end', ws = levelIds(key).map(byId).filter(Boolean), meta = lvlMeta(nd);
    var sub = rev ? 'Тест по словам глав ' + nd.from + '–' + nd.to :
      (end ? 'Глава ' + nd.ch + ' · ' + chapterTitle(nd.ch) + ' · все слова главы' : 'Глава ' + nd.ch + ' · ' + chapterTitle(nd.ch) + ' · уровень ' + nd.sub + ' из ' + nd.subs);
    var st = l.passed ? 'ps' : (l.unlocked ? 'av' : 'lk'), eye, med, lvl;
    if (rev){ eye = 'ПОВТОРЕНИЕ · ГЛАВЫ ' + nd.from + '–' + nd.to; med = '<em class="k">復</em>'; lvl = 'Тест по словам глав ' + nd.from + '–' + nd.to; }
    else if (end){ eye = 'ГЛАВА ' + nd.ch + ' · ' + esc((CH_META[nd.ch] || [])[0] || chapterTitle(nd.ch)); med = '<em class="k">' + (l.passed ? '済' : '試') + '</em>'; lvl = 'Итоговый тест · все ' + l.total + ' слов главы'; }
    else { eye = 'ГЛАВА ' + nd.ch + ' · ' + esc((CH_META[nd.ch] || [])[0] || chapterTitle(nd.ch)); med = '<em>' + nd.sub + '</em>'; lvl = 'Уровень ' + nd.sub + ' из ' + nd.subs; }
    var badge = '<span class="shmed ' + st + '">' + med + '<span class="shico">' + iconSVG(meta[1], 'nicon') + '</span></span>';
    html = '<div class="sheethead sh2">' + badge + '<div class="shtx"><span class="shey">' + eye + '</span><h2>' + esc(meta[0]) + '</h2><span class="shlv">' + lvl + '</span></div></div>' +
      '<div class="lvlstats"><div><b>' + l.total + '</b><span>слов</span></div><div><b>' + l.seen + '</b><span>изучено</span></div><div><b>' + l.known + '</b><span>закреплено</span></div></div>' +
      '<div class="mbar"><i style="width:' + (l.sp * 100) + '%;background:#3d5399"></i><i style="width:' + (l.kp * 100) + '%;background:var(--good)"></i></div>' +
      '<p class="small" style="margin:8px 0;color:var(--gold);font-size:18px">' + (rev || end ? '' : starsHTML(l.stars).replace(/<span class="off">★<\/span>/g, '☆')) +
      (l.skipped && !l.cleared ? (rev || end ? '' : ' · ') + 'засчитано экстерном ⚡' : (l.cleared ? (rev || end ? '' : ' · ') + 'тест сдан ✓' : '')) + '</p>';
    if (!l.unlocked){
      var prev = info.nodes[l.idx - 1];
      html += '<p>🔒 Закрыто. ' + (prev && prev.type === 'rev' ? 'Сдайте тест повторения.' : (prev && prev.type === 'end' ? 'Сдайте итоговый тест предыдущей главы.' : 'Сдайте тест предыдущего уровня.')) + '</p>';
      if (nd.type === 'lvl' && nd.sub === 1 && nd.ch > 1){
        html += '<div class="skipbox"><b>⚡ Экстерн</b><p class="small muted" style="margin:4px 0 8px">Хотите начать главу ' + nd.ch + ' сразу? Сдайте тест: ' + SKIP_Q + ' вопросов, ' + SKIP_HEARTS + ' жизней. ' +
          '50% слов — из главы ' + (nd.ch - 1) + ', 50% — из всех глав до неё. Каждая ошибка отнимает жизнь. Сдадите — все предыдущие главы будут засчитаны (+80 XP).</p>' +
          '<button class="btn fire" data-act="skipTest" data-ch="' + nd.ch + '">Начать экстерн</button></div>';
      }
      html += '<div class="row-f" style="margin-top:8px"><button class="btn sec" data-act="closeLvl">Закрыть</button></div>';
    } else if (end){
      html += '<div class="row-f"><button class="btn" data-act="lvlTest" data-lvl="' + key + '">Пройти итоговый тест (' + l.total + ')</button>' +
        '<button class="btn sec" data-act="lvlStudy" data-lvl="' + key + '">Повторить' + (l.due || l.nw ? ' (' + (l.due + l.nw) + ')' : '') + '</button>' +
        '<button class="btn sec" data-act="lvlPractice" data-lvl="' + key + '">Практика</button>' +
        '<button class="btn sec" data-act="closeLvl" style="margin-left:auto">Закрыть</button></div>' +
        '<p class="small muted">Итоговый тест: все ' + l.total + ' слов главы. Каждое нужно написать самому — каной, кандзи или ромадзи (латиницей). Нужно от 80% с первой попытки (+50 XP).</p>';
    } else {
      var qn = rev ? Math.min(REV_Q, l.total) : Math.min(l.total, 99) + (nd.earlier.length ? Math.min(LEVEL_MIX, nd.earlier.length) : 0);
      html += '<div class="row-f">' +
        (rev ? '<button class="btn" data-act="lvlTest" data-lvl="' + key + '">Пройти тест (' + qn + ')</button><button class="btn sec" data-act="lvlStudy" data-lvl="' + key + '">Повторить просроченные' + (l.due ? ' (' + l.due + ')' : '') + '</button><button class="btn sec" data-act="lvlPractice" data-lvl="' + key + '">Практика</button>' :
          '<button class="btn big" data-act="lvlTest" data-lvl="' + key + '">🏆 Пройти тест (' + qn + ')</button><button class="btn sec big" data-act="lvlStudy" data-lvl="' + key + '">📚 Выучить слова' + (l.nw + l.due ? ' (' + (l.nw + l.due) + ')' : '') + '</button><button class="btn sec" data-act="lvlPractice" data-lvl="' + key + '">Практика</button>') +
        '<button class="btn sec" data-act="closeLvl" style="margin-left:auto">Закрыть</button></div>' +
        '<p class="small muted">' + (rev ? 'Тест: ' + qn + ' вопросов из слов ' + (nd.to - nd.from + 1) + ' глав, нужно от 80% с первой попытки (+60 XP).' :
          'Тест — главный способ пройти уровень: слова уровня' + (nd.earlier.length ? ' + ' + Math.min(LEVEL_MIX, nd.earlier.length) + ' из прошлых уровней главы' : '') + ', нужно от 80% с первой попытки (+30 XP). ' +
          '«Выучить слова» — по желанию: прогресс слов идёт в общую базу карточек, но на звёзды не влияет.') + '</p>';
    }
    if (mstEligible(nd)){
      var s1 = l.story1, s2 = l.story2;
      html += '<div class="starbox"><div class="strow ' + (l.passed ? 'got' : '') + '"><b>★</b><span>Тест уровня</span><em>' + (l.passed ? (l.cleared ? 'сдан ✓' : 'засчитан ⚡') : 'не сдан') + '</em></div>' +
        '<div class="strow ' + (s1 ? 'got' : '') + '"><b>★★</b><span>История 1 · «Дневник»</span>' +
          (l.passed ? '<button class="btn sm mstbtn" data-act="mstOpen" data-lvl="' + key + '" data-v="0">' + (s1 ? 'Ещё раз ✓' : 'Начать') + '</button>' : '<em>🔒 после теста</em>') + '</div>' +
        '<div class="strow ' + (s2 ? 'got' : '') + '"><b>★★★</b><span>История 2 · «Диалог»</span>' +
          (l.passed && s1 ? '<button class="btn sm mstbtn" data-act="mstOpen" data-lvl="' + key + '" data-v="1">' + (s2 ? 'Ещё раз ✓' : 'Начать') + '</button>' : '<em>🔒 после истории 1</em>') + '</div></div>' +
        '<p class="small muted" style="margin:6px 0 0">История — мини-текст с пропусками: вставьте слова уровня (от 80% верно), затем прочитайте её целиком и послушайте.</p>';
    }
    html += '<details style="margin-top:6px"><summary>Слова ' + (end ? 'главы' : 'уровня') + ' (' + ws.length + ')</summary>' + ws.slice(0, 200).map(function(c){
      var dot = isNew(c) ? '' : (isKnown(c) ? ' k' : ' s');
      return '<div class="wl"><div class="rj">' + esc(c.jp) + '</div><div class="rm"><div class="rr">' + esc(c.reading) + '</div><div>' + esc(c.meaning) + '</div></div><span class="dot' + dot + '"></span></div>';
    }).join('') + (ws.length > 200 ? '<p class="muted small">…и ещё ' + (ws.length - 200) + '</p>' : '') + '</details>';
  }
  var _t = document.createElement('div'), _hp = []; _t.innerHTML = html;
  _t.querySelectorAll('p.small.muted, p.muted.small').forEach(function(p){ if (p.closest('.skipbox') || /Лучший результат/.test(p.textContent)) return; _hp.push(p.textContent); p.parentNode.removeChild(p); });
  $('#lvlBox').innerHTML = '<button class="gpx qx" data-act="closeLvl" aria-label="Закрыть">✕</button>' + (_hp.length ? gHelpBtn(_hp.join('\n\n')) : '') + _t.innerHTML;
  if (/🔒/.test(html)) sfx('lock');
  $('#lvlModal').classList.add('open');
}
window.__jp = {mstBuild: mstBuild, mstFullText: mstFullText, mstKind: mstKind, mstOpen: mstOpen, mstState: function(){ return mst; }, layout: layout, nodeByKey: nodeByKey, keyIndex: keyIndex, cardsOf: cardsOf, dueList: dueList, byId: byId, save: save,
  quiz: function(){ return quiz; }, study: function(){ return study; }, checkAnswer: checkAnswer, romajiToKana: romajiToKana, normJa: normJa,
  consts: function(){ return {LEVEL_MIX: LEVEL_MIX}; }};

/* ============ Прогресс ============ */
var progDay = null;
var progTab = 'new';
function dayStatsChips(d){
  var nonNew = d.ok + d.fail;
  var acc = nonNew ? Math.round(d.ok / nonNew * 100) + '%' : '—';
  return '<div class="chiprow"><div><b>' + d.answered + '</b><span>ответов</span></div><div><b>' + d.intro.length + '</b><span>новых слов</span></div>' +
    '<div><b>' + acc + '</b><span>точность повторов</span></div><div><b>+' + d.xp + '</b><span>XP</span></div></div>';
}
function wordRow(c, g, n, mode){
  var lab = mode === 2 ? (g > 0 ? 'верно' : 'ошибка') : ['Снова', 'Трудно', 'Хорошо', 'Легко'][g];
  return '<div class="wl"><div class="rj">' + esc(c.jp) + '</div><div class="rm"><div class="rr">' + esc(c.reading) + '</div><div>' + esc(c.meaning) + '</div></div>' +
    '<span class="badge b' + g + '">' + lab + (n > 1 ? ' ×' + n : '') + '</span></div>';
}
function dayPanelHTML(key){
  var d = state.stats.days[key], isToday = key === todayKey();
  var head = '<div class="dayhead"><button class="btn sec sm" data-act="dayprev">◀</button><h3>' + (isToday ? 'Сегодня · ' : '') + esc(prettyDate(key)) + '</h3>' +
    '<button class="btn sec sm" data-act="daynext"' + (isToday ? ' disabled' : '') + '>▶</button></div>';
  if (!d || !d.answered) return head + '<p class="muted">В этот день занятий не было.</p>';
  var html = head + dayStatsChips(d);
  var agg = {}, order = [];
  d.log.forEach(function(e){
    if (!agg[e[0]]){ agg[e[0]] = {n: 0, g: 0, mode: 0}; order.push(e[0]); }
    agg[e[0]].n++; agg[e[0]].g = e[1]; agg[e[0]].mode = e[3];
  });
  if (!d.log.length) return html + '<p class="muted small">Подробный список слов для этого дня уже не хранится.</p>';
  var newIds = d.intro.filter(function(id){ return byId(id); });
  var allIds = order.filter(function(id){ return byId(id); });
  html += '<div class="tabs"><button class="tab' + (progTab === 'new' ? ' on' : '') + '" data-act="tabnew">Новые слова (' + newIds.length + ')</button>' +
    '<button class="tab' + (progTab === 'all' ? ' on' : '') + '" data-act="taball">Все слова за день (' + allIds.length + ')</button></div>';
  var ids = progTab === 'new' ? newIds : allIds, LIM = 300;
  if (!ids.length) html += '<p class="muted small">' + (progTab === 'new' ? 'Новых слов в этот день не начинали.' : 'Нет данных.') + '</p>';
  else {
    html += ids.slice(0, LIM).map(function(id){ var a = agg[id] || {n: 1, g: 2, mode: 0}; return wordRow(byId(id), a.g, a.n, a.mode); }).join('');
    if (ids.length > LIM) html += '<p class="muted small">…и ещё ' + (ids.length - LIM) + '</p>';
    html += '<div class="row-f" style="margin-top:12px"><button class="btn sm" data-act="cramDay">Повторить эти слова</button></div>';
  }
  return html;
}
function heatHTML(){
  var weeks = 20, tk = todayKey(), days = state.stats.days, goal = state.settings.dailyGoal;
  var dow = (new Date().getDay() + 6) % 7;
  var start = addDays(tk, -dow - (weeks - 1) * 7), cells = '';
  for (var i = 0; i < weeks * 7; i++){
    var k = addDays(start, i), d = days[k], cls = 'hc';
    if (dayNum(k) > dayNum(tk)){ cls += ' fut'; }
    else if (d && d.answered){
      var a = d.answered;
      cls += a >= goal * 2 ? ' l4' : a >= goal ? ' l3' : a >= goal / 2 ? ' l2' : ' l1';
      if (d.goalDone) cls += ' gd';
    }
    if (k === progDay) cls += ' sel';
    cells += '<div class="' + cls + '" data-act="pickday" data-day="' + k + '" title="' + k + (d ? ': ' + d.answered + ' ответов' : '') + '"></div>';
  }
  return '<div class="heatwrap" id="heatwrap"><div class="heat">' + cells + '</div></div>' +
    '<div class="legend">меньше <span class="hc"></span><span class="hc l1"></span><span class="hc l2"></span><span class="hc l3"></span><span class="hc l4"></span> больше · рамка — цель выполнена</div>';
}
function barsHTML(vals, labs, goalLine){
  var mx = Math.max.apply(null, vals.concat([1]));
  var cols = vals.map(function(v, i){
    return '<div class="col"><div class="v">' + (v || '') + '</div><div class="b' + (goalLine && v >= goalLine ? ' gd' : '') + '" style="height:' + Math.round(v / mx * 92) + '%"></div></div>';
  }).join('');
  return '<div class="bars">' + cols + '</div><div class="barlab">' + labs.map(function(l){ return '<div>' + l + '</div>'; }).join('') + '</div>';
}
function renderProgress(){
  if (!progDay) progDay = todayKey();
  var tk = todayKey(), cards = state.cards, goal = state.settings.dailyGoal;
  // последние 14 дней
  var v14 = [], l14 = [];
  for (var i = 13; i >= 0; i--){ var k = addDays(tk, -i); v14.push(peekDay(k).answered); l14.push(keyToDate(k).getDate()); }
  // прогноз на 14 дней
  var sod = keyToDate(tk).getTime(), fc = [], fl = [];
  for (i = 0; i < 14; i++){ fc.push(0); fl.push(keyToDate(addDays(tk, i)).getDate()); }
  cards.forEach(function(c){
    if (isNew(c)) return;
    var off = Math.floor((c.nextReview - sod) / DAY);
    if (off < 0) off = 0;
    if (off < 14) fc[off]++;
  });
  // зрелость
  var cnt = {nw: 0, learn: 0, young: 0, mature: 0};
  cards.forEach(function(c){
    if (isNew(c)) cnt.nw++; else if (c.interval < 1) cnt.learn++; else if (c.interval < 21) cnt.young++; else cnt.mature++;
  });
  var tot = Math.max(1, cards.length);
  function seg(n, col){ return '<i style="width:' + (n / tot * 100) + '%;background:' + col + '"></i>'; }
  // удержание за 30 дней
  var ok = 0, fail = 0;
  for (i = 0; i < 30; i++){ var dd = peekDay(addDays(tk, -i)); ok += dd.ok; fail += dd.fail; }
  var ret = (ok + fail) ? Math.round(ok / (ok + fail) * 100) + '%' : '—';
  var sn = snapshot();
  // уроки
  var tags = allTags();
  var lessons = tags.map(function(t){
    var arr = cards.filter(function(c){ return c.tag === t; });
    var seen = arr.filter(function(c){ return !isNew(c); }).length, mat = arr.filter(function(c){ return c.interval >= 21; }).length;
    return '<div class="mrow"><div class="mtop"><b>' + esc(t) + '</b><span class="small muted">' + seen + ' / ' + arr.length + ' изучено · ' + mat + ' в долгой памяти</span></div>' +
      '<div class="mbar"><i style="width:' + (seen / arr.length * 100) + '%;background:#3d5399"></i><i style="width:' + (mat / arr.length * 100) + '%;background:var(--good)"></i></div>' +
      '<div class="row-f" style="margin-top:8px"><button class="btn sec sm" data-act="lessonReview" data-tag="' + esc(t) + '">Повторить</button>' +
      '<button class="btn sec sm" data-act="lessonCram" data-tag="' + esc(t) + '">Практика</button>' +
      '<button class="btn sec sm" data-act="lessonQuiz" data-tag="' + esc(t) + '">Тест</button></div></div>';
  }).join('');
  var achs = ACH.map(function(a){
    var got = state.stats.ach[a.id];
    return '<div class="ach ' + (got ? 'got' : 'lock') + ' t-' + a.tr + '">' + achArt(a) + (got ? '' : '<i class="alk">🔒</i>') + '<small class="aep">' + esc(a.h) + '</small><b>' + esc(a.t) + '</b><span>' + esc(a.d) + '</span>' + (got ? '<em>' + new Date(got).toLocaleDateString('ru-RU') + '</em>' : '') + '</div>';
  }).join('');
  var gotN = Object.keys(state.stats.ach).length;

  $('#app').innerHTML = heroHTML() +
    '<div class="panel" id="dayPanel">' + dayPanelHTML(progDay) + '</div>' +
    '<div class="panel"><h2>Календарь активности</h2>' + heatHTML() + '</div>' +
    '<div class="grid2"><div class="panel"><h3>Ответов за 14 дней</h3>' + barsHTML(v14, l14, goal) + '<p class="small muted" style="margin:8px 0 0">зелёные — цель выполнена</p></div>' +
    '<div class="panel"><h3>Прогноз повторений на 14 дней</h3>' + barsHTML(fc, fl) + '<p class="small muted" style="margin:8px 0 0">первый столбец — на сегодня, включая просроченные</p></div></div>' +
    '<div class="panel"><h2>Состояние колоды</h2>' +
      '<div class="stack">' + seg(cnt.mature, 'var(--good)') + seg(cnt.young, '#5d7de6') + seg(cnt.learn, 'var(--hard)') + seg(cnt.nw, '#3a4152') + '</div>' +
      '<div class="leg"><span style="--c:var(--good)">Зрелые: ' + cnt.mature + '</span><span style="--c:#5d7de6">Молодые: ' + cnt.young + '</span><span style="--c:var(--hard)">Изучаются: ' + cnt.learn + '</span><span style="--c:#3a4152">Новые: ' + cnt.nw + '</span></div>' +
      '<div class="chiprow"><div><b>' + ret + '</b><span>удержание за 30 дней</span></div><div><b>' + sn.answered + '</b><span>всего ответов</span></div><div><b>' + sn.goalDays + '</b><span>дней с целью</span></div><div><b>×' + state.stats.bestCombo + '</b><span>рекорд комбо</span></div></div></div>' +
    '<div class="panel"><h2>Прогресс по урокам</h2>' + lessons + '</div>' +
    '<div class="panel"><h2>Достижения ' + gotN + ' / ' + ACH.length + '</h2><div class="achg">' + achs + '</div></div>';
  var hw = $('#heatwrap'); if (hw) hw.scrollLeft = hw.scrollWidth;
}
function refreshDayPanel(){
  var p = $('#dayPanel'); if (p) p.innerHTML = dayPanelHTML(progDay);
  document.querySelectorAll('.hc[data-day]').forEach(function(el){ el.classList.toggle('sel', el.dataset.day === progDay); });
}

/* ============ Добавление ============ */
var lastTag = DEFAULT_TAG;
function renderAdd(){ renderArchive(); }
function renderAddPanel(){
  $('#app').innerHTML =
    '<div class="panel"><h2>Добавить карточку</h2>' +
    '<form id="addForm" autocomplete="off">' +
      '<label>Японский (кандзи/кана) *</label><input type="text" id="a_jp" required lang="ja">' +
      '<label>Чтение (фуригана/хирагана)</label><input type="text" id="a_reading" lang="ja">' +
      '<label>Перевод *</label><input type="text" id="a_meaning" required>' +
      '<label>Тег / урок</label><input type="text" id="a_tag" list="taglist" value="' + esc(lastTag) + '">' +
      '<div class="row-f" style="margin-top:16px"><button class="btn" type="submit">Добавить</button>' +
      '<span class="muted small" id="addCount">Всего карточек: ' + state.cards.length + '</span></div>' +
    '</form></div>' +
    '<p class="muted small">Совет: чтобы добавить много слов сразу, откройте раздел «Данные» и вставьте CSV или JSON.</p>';
  setTimeout(function(){ var el = $('#a_jp'); if (el) el.focus(); }, 30);
}
function submitAdd(){
  var jp = $('#a_jp').value.trim(), rd = $('#a_reading').value.trim();
  var ms = $('#a_meaning').value.trim(), tg = $('#a_tag').value.trim() || DEFAULT_TAG;
  if (!jp || !ms){ toast('Заполните японский и перевод'); return; }
  state.cards.push(mk(jp, rd, ms, tg));
  lastTag = tg;
  save();
  $('#a_jp').value = ''; $('#a_reading').value = ''; $('#a_meaning').value = '';
  $('#addCount').textContent = 'Всего карточек: ' + state.cards.length;
  refreshTagList();
  $('#a_jp').focus();
  toast('Карточка добавлена: ' + jp);
}

/* ============ Список ============ */
var listState = {q: '', tag: '', status: '', limit: 100};
function renderList(){ renderArchive(); }
function renderListPanel(){
  var tags = allTags();
  var opts = '<option value="">Все теги</option>' + tags.map(function(t){
    return '<option value="' + esc(t) + '"' + (t === listState.tag ? ' selected' : '') + '>' + esc(t) + '</option>';
  }).join('');
  var sts = [['', 'Любой статус'], ['new', 'Новые'], ['due', 'Пора повторять'], ['mature', 'Выучены (≥21 дн)'], ['hard', 'Сложные (ошибок ≥ 3)']];
  var sopts = sts.map(function(s){ return '<option value="' + s[0] + '"' + (s[0] === listState.status ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('');
  $('#app').innerHTML =
    '<div class="panel"><h2>Список всех слов</h2>' +
    '<input type="text" id="l_q" placeholder="Поиск…" value="' + esc(listState.q) + '">' +
    '<div class="grid2" style="margin-top:10px"><div><select id="l_tag">' + opts + '</select></div><div><select id="l_status">' + sopts + '</select></div></div>' +
    '<div class="muted small" id="l_count" style="margin:10px 0"></div>' +
    '<div id="l_items"></div></div>';
  renderListItems();
}
function listFiltered(){
  var q = listState.q.toLowerCase(), now = Date.now();
  return state.cards.filter(function(c){
    if (listState.tag && c.tag !== listState.tag) return false;
    var s = listState.status;
    if (s === 'new' && !isNew(c)) return false;
    if (s === 'due' && (isNew(c) || c.nextReview > now)) return false;
    if (s === 'mature' && c.interval < 21) return false;
    if (s === 'hard' && c.lapses < 3) return false;
    if (!q) return true;
    return (c.jp + ' ' + c.reading + ' ' + c.meaning + ' ' + c.tag).toLowerCase().indexOf(q) >= 0;
  });
}
function status(c){
  if (isNew(c)) return 'новая';
  var d = c.nextReview - Date.now();
  return d <= 0 ? 'пора повторять' : 'повтор через ' + fmt(d);
}
function renderListItems(){
  var items = listFiltered();
  var shown = items.slice(0, listState.limit);
  $('#l_count').textContent = 'Найдено: ' + items.length + (items.length > shown.length ? ' (показано ' + shown.length + ')' : '');
  var html = shown.map(function(c){
    return '<div class="lrow"><div class="rj">' + esc(c.jp) + '</div>' +
      '<div class="rm"><div class="rr">' + esc(c.reading) + '</div><div>' + esc(c.meaning) + '</div>' +
      '<div class="rt">' + esc(c.tag) + ' · ' + status(c) + (c.lapses >= 3 ? ' · <span class="leech">⚠ ошибок: ' + c.lapses + '</span>' : '') + '</div></div>' +
      '<div class="ra"><button class="ib" data-act="speakId" data-id="' + esc(c.id) + '" title="Озвучить">🔊</button>' +
      '<button class="btn sec sm" data-act="edit" data-id="' + esc(c.id) + '">Изменить</button>' +
      '<button class="btn danger sm" data-act="del" data-id="' + esc(c.id) + '">Удалить</button></div></div>';
  }).join('');
  if (items.length > shown.length){
    html += '<div style="text-align:center;margin-top:12px"><button class="btn sec" data-act="more">Показать ещё</button></div>';
  }
  if (!items.length) html = '<p class="muted">Ничего не найдено.</p>';
  $('#l_items').innerHTML = html;
}
var editingId = null;
function openEdit(id){
  var c = byId(id); if (!c) return;
  editingId = id;
  $('#e_jp').value = c.jp; $('#e_reading').value = c.reading;
  $('#e_meaning').value = c.meaning; $('#e_tag').value = c.tag;
  $('#e_info').textContent = 'Интервал: ' + (c.interval ? (c.interval < 1 ? Math.round(c.interval * 24) + ' ч' : Math.round(c.interval) + ' дн') : '—') +
    ' · Легкость: ' + (c.ease || 2.5).toFixed(2) + ' · Повторов: ' + c.reps + ' · Ошибок: ' + c.lapses;
  $('#modal').classList.add('open');
  setTimeout(function(){ $('#e_jp').focus(); }, 30);
}
function closeModal(){ closeAnim($('#modal')); editingId = null; }
function saveEdit(){
  var c = byId(editingId); if (!c) return closeModal();
  var jp = $('#e_jp').value.trim(), ms = $('#e_meaning').value.trim();
  if (!jp || !ms){ toast('Японский и перевод обязательны'); return; }
  c.jp = jp; c.reading = $('#e_reading').value.trim(); c.meaning = ms;
  c.tag = $('#e_tag').value.trim() || DEFAULT_TAG;
  save(); closeModal(); render(); toast('Сохранено');
}
function resetCard(){
  var c = byId(editingId); if (!c) return;
  c.interval = 0; c.ease = 2.5; c.reps = 0; c.lapses = 0; c.nextReview = 0; c.last = 0;
  save(); closeModal(); render(); toast('Прогресс карточки сброшен');
}
function askConfirm(msg, onYes, yesLabel){
  var old = document.getElementById('askm'); if (old) old.parentNode.removeChild(old);
  var m = document.createElement('div'); m.id = 'askm'; m.className = 'modal open'; m.style.zIndex = 90;
  m.innerHTML = '<div class="box" role="alertdialog" aria-modal="true" aria-label="Подтверждение" style="max-width:380px;text-align:center"><div style="font-size:34px" aria-hidden="true">⚠️</div><p style="font-size:16px;margin:8px 0 16px">' + esc(msg) + '</p>' +
    '<div class="row-f" style="justify-content:center"><button class="btn danger" data-ask="y">' + esc(yesLabel || 'Да, сбросить') + '</button><button class="btn sec" data-ask="n">Отмена</button></div></div>';
  m.addEventListener('click', function(e){
    var b = e.target.closest('[data-ask]');
    if (!b && e.target !== m) return;
    e.stopPropagation();
    if (m.parentNode) m.parentNode.removeChild(m);
    if (b && b.dataset.ask === 'y') onYes();
  });
  document.body.appendChild(m);
}
function delCard(id){
  var c = byId(id); if (!c) return;
  askConfirm('Удалить карточку «' + c.jp + '»?', function(){
    state.del = state.del || {}; state.del[id] = Date.now();
    state.cards = state.cards.filter(function(x){ return x.id !== id; });
    save(); renderList(); toast('Удалено');
  }, 'Удалить');
}

/* ============ Данные: настройки, экспорт / импорт ============ */
function renderData(){
  var s = state.settings;
  var goals = [5, 10, 20, 30, 50, 100];
  if (goals.indexOf(s.dailyGoal) < 0) goals.push(s.dailyGoal);
  goals.sort(function(a, b){ return a - b; });
  $('#app').innerHTML = Store.panelHTML() +
    '<div class="panel"><h2>Настройки</h2>' +
      '<div class="grid2"><div><label>Цель дня (карточек) — нужна для ударного режима</label><select id="set_goal">' +
        goals.map(function(g){ return '<option value="' + g + '"' + (g === s.dailyGoal ? ' selected' : '') + '>' + g + '</option>'; }).join('') + '</select></div>' +
      '<div><label>Направление карточек</label><select id="set_dir">' +
        '<option value="jp"' + (s.direction === 'jp' ? ' selected' : '') + '>Японский → перевод</option>' +
        '<option value="ru"' + (s.direction === 'ru' ? ' selected' : '') + '>Перевод → японский</option>' +
        '<option value="mix"' + (s.direction === 'mix' ? ' selected' : '') + '>Вперемешку</option></select></div></div>' +
      '<label>Размер порции повторения (сколько карточек в одном заходе)</label><select id="set_portion">' + [[10, '10 карточек'], [20, '20 карточек'], [30, '30 карточек'], [50, '50 карточек'], [0, 'Без ограничения']].map(function(o){ return '<option value="' + o[0] + '"' + ((s.portion == null ? 20 : s.portion) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>' +
      '<label>Порядок новых слов (связка с грамматикой)</label><select id="set_course">' + [['soft', 'Следовать курсу: до текущего урока + один вперёд'], ['strict', 'Строго: только до текущего урока'], ['off', 'Свободно: все слова по порядку']].map(function(o){ return '<option value="' + o[0] + '"' + ((s.course || 'off') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>' +
      '<label class="chk"><input type="checkbox" id="set_smart"' + (s.smartQuiz !== false ? ' checked' : '') + '> Умные варианты в тестах: ловушки (омофоны, похожие иероглифы), вопросы на чтение, подсказки после ошибок</label>' +
      themePickerHTML() + '<label class="chk"><input type="checkbox" id="set_calm"' + (s.calm ? ' checked' : '') + '> 🌿 Спокойный режим: без фонового рисунка, лепестков и анимаций</label>' +
      '<label class="chk"><input type="checkbox" id="set_swipes"' + (s.swipes !== false ? ' checked' : '') + '> Свайпы на телефоне: влево — «Снова», вправо — «Хорошо» (после показа ответа)</label>' +
      '<label>Лимит новых карточек в день (0 — без лимита)</label><input type="number" id="set_new" min="0" max="1000" value="' + (s.newLimit || 0) + '">' +
      '<label class="chk"><input type="checkbox" id="set_speak"' + (s.autoSpeak ? ' checked' : '') + '> Автоматически озвучивать слово при показе ответа</label>' +
      '<label class="chk"><input type="checkbox" id="set_sound"' + (s.sound ? ' checked' : '') + '> Звуковые эффекты</label>' +
      '<label class="chk"><input type="checkbox" id="set_vib"' + (s.vib !== false ? ' checked' : '') + '> Вибрация и тактильный отклик</label>' +
      '<label class="chk"><input type="checkbox" id="set_petals"' + (s.petals !== false ? ' checked' : '') + '> Лепестки сакуры на фоне</label>' +
      '<label>Лёгкий режим (меньше эффектов и нагрузки на телефоне)</label><select id="set_lite">' +
        '<option value="auto"' + ((s.lite || 'auto') === 'auto' ? ' selected' : '') + '>Авто: включается на телефонах и узких экранах</option>' +
        '<option value="on"' + (s.lite === 'on' ? ' selected' : '') + '>Всегда включён</option>' +
        '<option value="off"' + (s.lite === 'off' ? ' selected' : '') + '>Выключен (полные эффекты)</option></select>' +
      '<label>Озвучка слов</label><select id="set_tts">' +
        '<option value="auto"' + (s.ttsMode === 'auto' ? ' selected' : '') + '>Авто: системный голос, если нет — онлайн</option>' +
        '<option value="system"' + (s.ttsMode === 'system' ? ' selected' : '') + '>Только системный голос</option>' +
        '<option value="online"' + (s.ttsMode === 'online' ? ' selected' : '') + '>Только онлайн (Google Translate)</option></select>' +
      '<div class="row-f" style="margin-top:8px"><button class="btn sec sm" data-act="testTts">🔊 Проверить озвучку</button></div>' +
      '<div class="ttsst" id="ttsStatus"></div>' +
      '<p class="muted small">Системный голос берётся из вашего устройства. Онлайн-режим отправляет озвучиваемое слово на сервис Google Translate и требует интернета. Если звука нет, установите японский голос в настройках системы (язык и речь).</p>' +
    '</div>' +
    '<div class="panel"><h2>Резервная копия</h2>' +
      '<p class="muted small" style="margin-top:-6px">Прогресс всегда сохраняется в браузере, а после входа в аккаунт ещё и в облаке. JSON-копия — на всякий случай: её можно импортировать на любом устройстве.</p>' +
      '<div class="row-f">' +
        '<button class="btn" data-act="export">Экспорт базы (JSON)</button>' +
        '<button class="btn sec" data-act="copyExport">Скопировать JSON</button>' +
        '<button class="btn sec" data-act="importFile">Импорт базы (JSON)</button>' +
      '</div>' +
      '<div style="margin-top:12px"><label style="display:inline;margin-right:14px"><input type="radio" name="imode" value="merge" checked> Объединить с текущей базой</label>' +
      '<label style="display:inline"><input type="radio" name="imode" value="replace"> Заменить всё</label></div>' +
    '</div>' +

    '<div class="panel"><h2>Массовый импорт слов</h2>' +
      '<p class="muted small" style="margin-top:-6px">Вставьте список слов в формате CSV или JSON и нажмите «Импортировать». Либо выберите файл кнопкой «Импорт базы» выше (подходят .json, .csv, .txt).</p>' +
      '<details><summary>Инструкция и формат</summary>' +
        '<p class="small"><b>CSV</b> (разделитель — запятая, точка с запятой или табуляция; можно копировать прямо из Excel / Google Таблиц). Колонки по порядку: японский, чтение, перевод, тег. Первая строка-заголовок необязательна.</p>' +
        '<pre class="code">Японский,Чтение,Перевод,Тег\n猫,ねこ,кошка,Мои слова\n"図書館","としょかん","библиотека","Мои слова"\n誕生日;たんじょうび;день рождения;Мои слова</pre>' +
        '<p class="small"><b>JSON</b> — массив объектов (или полный файл экспорта):</p>' +
        '<pre class="code">[\n  {"jp":"猫","reading":"ねこ","meaning":"кошка","tag":"Мои слова"},\n  {"jp":"犬","reading":"いぬ","meaning":"собака","tag":"Мои слова"}\n]</pre>' +
        '<p class="small muted">Допустимые имена полей: jp / japanese / kanji, reading / kana, meaning / translation, tag / lesson. Дубликаты (одинаковые японский + чтение) при объединении пропускаются.</p>' +
      '</details>' +
      '<textarea id="pasteBox" placeholder="Вставьте CSV или JSON сюда…"></textarea>' +
      '<div class="row-f" style="margin-top:10px"><button class="btn" data-act="importPaste">Импортировать</button>' +
      '<button class="btn sec" data-act="template">Скачать шаблон CSV</button></div>' +
    '</div>' +

    '<div class="panel"><h2>Сервис</h2><div class="row-f">' +
      '<button class="btn sec" data-act="restoreStarter">Добавить недостающие слова Genki I–II (' + VOCAB.entries.length + ')</button>' +
      '<button class="btn danger" data-act="resetProgress">Сбросить прогресс карточек</button>' +
      '<button class="btn danger" data-act="resetStats">Сбросить всё: серия, XP, путь, карточки</button>' +
      '<button class="btn danger" data-act="wipe">Удалить все карточки</button>' +
    '</div></div>' + buildInfoPanel();
}
function buildInfoPanel(){
  var ok = function(c){ var k = gKey(c); return k + (BGI[k] ? ' ✓' : ' ✗'); };
  return '<div class="panel"><h2>Версия сборки</h2><p class="small muted">app.js ' + APP_BUILD + ' · data-images.js ' + (typeof DATA_BUILD !== 'undefined' ? DATA_BUILD : 'старый') + ' · фонов в файле: ' + Object.keys(BGI).length + ' · глав с картинкой: ' + GKEY.filter(function(k, c){ return !!gPhoto(c); }).length + ' из ' + GKEY.length + '</p><p class="small muted">Фоны глав грамматики: 5 → ' + ok(4) + ' · 18 → ' + ok(17) + ' · 22 → ' + ok(21) + '. Должно быть: dojo3, torii3, yokai3.</p></div>';
}
function exportObj(){
  return {app: 'jp-srs', version: 3, exported: new Date().toISOString(), cards: state.cards, settings: state.settings, stats: state.stats, path: state.path, gram: state.gram, gp: state.gp, kj: state.kj};
}
function download(name, text, type){
  var blob = new Blob([text], {type: type || 'application/json'});
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(function(){ document.body.removeChild(a); URL.revokeObjectURL(url); }, 500);
}
function doExport(){
  download('japanese-srs-backup-' + todayKey() + '.json', JSON.stringify(exportObj(), null, 1));
  toast('Экспортировано карточек: ' + state.cards.length);
}
function copyExport(){
  var text = JSON.stringify(exportObj());
  if (navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(text).then(function(){ toast('JSON скопирован в буфер'); },
      function(){ toast('Не удалось скопировать — используйте экспорт в файл'); });
  } else toast('Буфер недоступен — используйте экспорт в файл');
}
function pick(o, keys){
  for (var i = 0; i < keys.length; i++){
    var v = o[keys[i]];
    if (v != null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}
function normalize(o){
  if (!o || typeof o !== 'object') return null;
  var jp = pick(o, ['jp', 'japanese', 'kanji', 'front', 'word']);
  var ms = pick(o, ['meaning', 'translation', 'back', 'ru', 'english', 'definition']);
  if (!jp || !ms) return null;
  var c = mk(jp, pick(o, ['reading', 'kana', 'furigana', 'hiragana']), ms,
             pick(o, ['tag', 'lesson', 'deck', 'tags']) || DEFAULT_TAG, pick(o, ['id']) || undefined);
  ['interval', 'ease', 'reps', 'lapses', 'nextReview', 'last', 'created'].forEach(function(k){
    var v = Number(o[k]);
    if (o[k] != null && isFinite(v)) c[k] = v;
  });
  return c;
}
function parseCSV(text){
  var first = text.split(/\r?\n/)[0] || '';
  var cnt = {'\t': (first.match(/\t/g) || []).length, ';': (first.match(/;/g) || []).length, ',': (first.match(/,/g) || []).length};
  var delim = ',';
  if (cnt['\t'] >= cnt[';'] && cnt['\t'] >= cnt[','] && cnt['\t'] > 0) delim = '\t';
  else if (cnt[';'] > cnt[',']) delim = ';';
  var rows = [], row = [], cell = '', q = false;
  for (var i = 0; i < text.length; i++){
    var ch = text[i];
    if (q){
      if (ch === '"'){
        if (text[i + 1] === '"'){ cell += '"'; i++; } else q = false;
      } else cell += ch;
    } else if (ch === '"' && cell === ''){
      q = true;
    } else if (ch === delim){
      row.push(cell); cell = '';
    } else if (ch === '\n' || ch === '\r'){
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length){ row.push(cell); rows.push(row); }
  rows = rows.filter(function(r){ return r.some(function(x){ return x.trim() !== ''; }); });
  if (rows.length){
    var h = (rows[0][0] || '').trim().toLowerCase();
    if (['japanese', 'jp', 'японский', 'kanji', 'кандзи', 'слово', 'front'].indexOf(h) >= 0) rows.shift();
  }
  return rows.map(function(r){
    return {jp: (r[0] || '').trim(), reading: (r[1] || '').trim(), meaning: (r[2] || '').trim(), tag: (r[3] || '').trim()};
  });
}
function mergeStats(b){
  var a = state.stats;
  if (!b || typeof b !== 'object') return;
  Object.keys(b.days || {}).forEach(function(k){
    var x = a.days[k], y = b.days[k];
    if (!x || (y.answered || 0) > x.answered) a.days[k] = Object.assign({answered: 0, reviews: 0, ok: 0, fail: 0, xp: 0, goalDone: false, intro: [], log: []}, y);
  });
  if ((b.xp || 0) > a.xp) a.xp = b.xp;
  if ((b.best || 0) > a.best) a.best = b.best;
  if ((b.bestCombo || 0) > a.bestCombo) a.bestCombo = b.bestCombo;
  if ((b.lastDay || '') > a.lastDay){ a.lastDay = b.lastDay; a.streak = b.streak || 0; a.freezes = b.freezes != null ? b.freezes : a.freezes; }
  Object.keys(b.ach || {}).forEach(function(k){ if (!a.ach[k]) a.ach[k] = b.ach[k]; });
  Object.keys(b.trap || {}).forEach(function(k){ var t = a.trap || (a.trap = {}), y = b.trap[k] || {}; t[k] = t[k] ? {n: Math.max(t[k].n || 0, y.n || 0), miss: Math.max(t[k].miss || 0, y.miss || 0)} : {n: y.n || 0, miss: y.miss || 0}; });
}
function importText(text, mode){
  text = (text || '').replace(/^﻿/, '').trim();
  if (!text){ toast('Нечего импортировать'); return; }
  var items, extra = null;
  try {
    if (text[0] === '{' || text[0] === '['){
      var o = JSON.parse(text);
      if (Array.isArray(o)) items = o; else { items = o.cards || []; extra = o; }
    } else items = parseCSV(text);
  } catch (e){ toast('Ошибка разбора: ' + e.message); return; }
  var norm = items.map(normalize).filter(Boolean);
  if (!norm.length){ toast('Не найдено ни одной корректной карточки'); return; }

  if (mode === 'replace'){
    askConfirm('Заменить ВСЮ текущую базу (' + state.cards.length + ' карточек) на импортированную (' + norm.length + ')?', function(){
    state.del = state.del || {}; var keepId = {}, tImp = Date.now(); norm.forEach(function(c){ keepId[c.id] = 1; }); state.cards.forEach(function(c){ if (!keepId[c.id]) state.del[c.id] = tImp; });
    state.cards = norm;
    if (extra && extra.stats) state.stats = Object.assign(defStats(), extra.stats);
    if (extra && extra.settings) state.settings = Object.assign(defSettings(), extra.settings);
    if (extra && extra.path) state.path = Object.assign(defPath(), extra.path);
    if (extra && extra.gram) state.gram = extra.gram;
    if (extra && extra.gp) state.gp = extra.gp;
    if (extra && extra.kj) state.kj = normKj(extra.kj);
    state.vocabVersion = VOCAB_VERSION;
    state = normState(payload());
    save(); render();
    toast('База заменена. Карточек: ' + norm.length);
    }, 'Заменить');
    return;
  }
  var byKey = {}, ids = {};
  state.cards.forEach(function(c){ byKey[c.jp + '|' + c.reading] = c; ids[c.id] = c; });
  var added = 0, updated = 0, skipped = 0;
  norm.forEach(function(n){
    var ex = ids[n.id] || byKey[n.jp + '|' + n.reading];
    if (ex){
      if ((n.last || 0) > (ex.last || 0)){
        ['interval', 'ease', 'reps', 'lapses', 'nextReview', 'last'].forEach(function(k){ ex[k] = n[k]; });
        updated++;
      } else skipped++;
    } else {
      state.cards.push(n);
      byKey[n.jp + '|' + n.reading] = n; ids[n.id] = n;
      added++;
    }
  });
  if (extra && extra.stats) mergeStats(extra.stats);
  if (extra && extra.path){
    Object.keys(extra.path.cleared || {}).forEach(function(k){ if (!state.path.cleared[k]) state.path.cleared[k] = extra.path.cleared[k]; });
    if (extra.path.bossWon && !state.path.bossWon) state.path.bossWon = extra.path.bossWon;
    state.path.bossBest = Math.max(state.path.bossBest || 0, extra.path.bossBest || 0);
    state.path.skipTo = Math.max(state.path.skipTo || 0, extra.path.skipTo || 0);
    state.path.master = Object.assign(state.path.master || {}, extra.path.master || {});
    state.path.story = state.path.story || {};
    Object.keys(extra.path.story || {}).forEach(function(k){ state.path.story[k] = Object.assign({}, extra.path.story[k], state.path.story[k] || {}); });
  }
  if (extra && extra.gp) state.gp = Store.mergeVal(state.gp, extra.gp);
  if (extra && extra.kj) state.kj = normKj(Store.mergeKj(state.kj || {}, extra.kj));
  if (extra && extra.gram) state.gram = Store.mergeVal(state.gram, extra.gram);
  state = normState(payload());
  save(); render();
  toast('Добавлено: ' + added + ', обновлено: ' + updated + ', пропущено: ' + skipped);
}
function currentImportMode(){
  var r = document.querySelector('input[name=imode]:checked');
  return r ? r.value : 'merge';
}

/* ============ События ============ */
function anyModalOpen(){ return !!document.querySelector('.modal.open,.mstov.open'); }
document.addEventListener('click', function(e){
  var navBtn = e.target.closest('#nav button');
  if (navBtn){ go(navBtn.dataset.view); return; }

  var gb = e.target.closest('[data-grade]');
  if (gb){ e.stopPropagation(); grade(parseInt(gb.dataset.grade, 10)); return; }
  var ob = e.target.closest('[data-opt]');
  if (ob){ quizPick(parseInt(ob.dataset.opt, 10)); return; }

  var el = e.target.closest('[data-act]');
  if (!el) return;
  var act = el.dataset.act;
  switch (act){
    case 'startReview': startReview(undefined, 'home', portionCap()); break;
    case 'quick': startQuick(+el.dataset.n || 5); break;
    case 'moreCards': if (study){ study.cap += (+el.dataset.n || 5); study.sess.ended = false; renderStudy(); } break;
    case 'goView': go(el.dataset.v); break;
    case 'setTheme': setTheme(el.dataset.id); break;
    case 'cycleTheme': (function(){ var k = 0; for (var q = 0; q < THEMES.length; q++) if (THEMES[q].id === themeOf().id) k = q; setTheme(THEMES[(k + 1) % THEMES.length].id); })(); break;
    case 'toggleCalm': state.settings.calm = !state.settings.calm; save(); applyTheme(); toast(state.settings.calm ? '🌿 Спокойный режим включён' : 'Спокойный режим выключен'); if (view === 'home') renderHome(); break;
    case 'gotoPath': go('path'); break;
    case 'openLevel': openLevel(el.dataset.lvl); break;
    case 'closeLvl': closeLvl(); break;
    case 'mstOpen': closeLvl(); mstOpen(el.dataset.lvl, el.dataset.v != null ? +el.dataset.v : undefined); break;
    case 'mstFinish': mstFinish(); break;
    case 'gpOpen': gpOpen(el.dataset.id); break;
    case 'gpClose': gpClose(); break;
    case 'gpEx': gpEx(); break;
    case 'gpGo': gpPractice(); break;
    case 'gpStudy': gpTheory(); break;
    case 'gpListen': gpListenStart(); break;
    case 'gpListenLock': el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); sfx('lock'); toast('🔒 Сначала пройдите тест — тогда откроется аудирование'); break;
    case 'qhelp': var qp = el.nextElementSibling; if (qp && qp.classList.contains('qpop')){ qp.classList.toggle('open'); el.classList.toggle('on'); sfx('tap'); } break;
    case 'mstHint': if (mst){ mst.hints = !mst.hints; var mb = document.querySelector('#mstov .mstbox'); if (mb) mb.classList.toggle('hints', mst.hints); el.classList.toggle('on', mst.hints); sfx('tap'); } break;
    case 'gpRead': gpStoryRead(); break;
    case 'archTab': archTab = el.dataset.t; renderArchive(); break;
    case 'gaCh': var _c1 = document.getElementById('g_chips'), _sl0 = _c1 ? _c1.scrollLeft : 0; gaCh = +el.dataset.c; renderArchive(); var _c2 = document.getElementById('g_chips'); if (_c2){ _c2.scrollLeft = _sl0; gaSync(_c2); } break;
    case 'gaSt': gaSt = el.dataset.s; renderArchive(); break;
    case 'gaGo': (function(c){ go('gpath'); setTimeout(function(){ gpFocus(c); }, 80); })(+el.dataset.c); break;
    case 'gpZone': if (!gMoved){ var zc = +el.dataset.c; if (!(gNear && gFocusC === zc)) gpFocus(zc); } break;
    case 'gpFit': gpFit(); break;
    case 'gpSay': (function(){ var els = document.querySelectorAll('.gpbox .gjp'); gSaySeq(gvar(GR[gq.c][gq.n.r]).map(function(v, i){ return {text: gtk(v[2]).map(function(t){ return t[0]; }).join(''), el: els[i]}; })); })(); break;
    case 'gpCenter': gpCenter(); break;
    case 'gpZin': case 'gpZout': e.stopPropagation(); gpZoomStep(act === 'gpZin' ? 1 : -1); break;
    case 'gpFull': gpToggleFull(); break;
    case 'gpFuri': gpS().furi = gpS().furi ? 0 : 1; save(); renderGPath(); break;
    case 'gpCelDone': closeAnim($('#celebrate')); gq = null; gnf = false; renderGPath(); break;
    case 'mstRetry': mstRetry(); break;
    case 'mstNextStory': mstNextStory(); break;
    case 'mstClose': mstClose(); break;
    case 'mstDone': closeAnim($('#celebrate')); mstClose(); break;
    case 'mstCheck': mstCheck(); break;
    case 'mstReset': if (mst){ mst.placed = mst.placed.map(function(){ return null; }); mst.sel = -1; mstRender(); } break;
    case 'mstNext': mstNext(); break;
    case 'mstListen': mstListen(); break;
    case 'lvlStudy': closeLvl(); levelStudy(el.dataset.lvl); break;
    case 'lvlPractice': closeLvl(); levelPractice(el.dataset.lvl); break;
    case 'lvlTest': closeLvl(); startLevelTest(el.dataset.lvl); break;
    case 'bossFight': closeLvl(); startBoss(); break;
    case 'skipTest': closeLvl(); startSkip(+el.dataset.ch); break;
    case 'typeSubmit': typedSubmit(false); break;
    case 'typeGiveUp': typedSubmit(true); break;
    case 'typeHint': if (quiz && quiz.typed && quiz.picked === null){ var ti = $('#typeIn'); if (ti) quiz.input = ti.value; quiz.hint = true; renderQuiz(); } break;
    case 'toCurrent': scrollToCurrent(true); break;
    case 'cramSame':
      var cp = state.cards.filter(function(c){ return study ? tagMatch(c, study.tag) : true; }).map(function(c){ return c.id; });
      startCramPool(cp, study ? study.from : 'home'); break;
    case 'quizAgain': quizAgain(); break;
    case 'testTts':
      speak('こんにちは');
      var st1 = $('#ttsStatus'); if (st1) st1.textContent = ttsStatusText();
      break;
    case 'startCram': startCram(); break;
    case 'startQuiz': startQuiz(); break;
    case 'gotoProgress': go('progress'); break;
    case 'chip':
      var t = el.dataset.tag, a = state.settings.cramTags, i = a.indexOf(t);
      if (i >= 0) a.splice(i, 1); else a.push(t);
      save(); renderHome(); break;
    case 'chipall': state.settings.cramTags = []; save(); renderHome(); break;
    case 'flip': flip(); break;
    case 'undo': undo(); break;
    case 'exit': exitStudy(); break;
    case 'quizExit': var qf = quiz ? quiz.from : 'home'; if (quiz) endSession(quiz.sess); quiz = null; go(qf || 'home'); break;
    case 'quizNext': quizNext(); break;
    case 'cramFix': var fx = study && study.sess ? study.sess.missed.slice() : []; study = null; startCramPool(fx, 'home', 0, 'fix'); break;
    case 'cramMissed':
      var ms = quiz ? quiz.missed.slice() : [];
      quiz = null; startCramPool(ms); break;
    case 'speak':
      if (view === 'quiz' && quiz && quiz.queue[quiz.i]) speakCard(byId(quiz.queue[quiz.i].id)); else speakCard(shownCard);
      break;
    case 'speakId': speakCard(byId(el.dataset.id)); break;
    case 'editCur': if (shownCard) openEdit(shownCard.id); break;
    case 'closeCel': closeAnim($('#celebrate')); render(); break;
    case 'pickday': progDay = el.dataset.day; refreshDayPanel(); break;
    case 'dayprev': progDay = addDays(progDay, -1); refreshDayPanel(); break;
    case 'daynext': if (progDay < todayKey()){ progDay = addDays(progDay, 1); refreshDayPanel(); } break;
    case 'tabnew': progTab = 'new'; refreshDayPanel(); break;
    case 'taball': progTab = 'all'; refreshDayPanel(); break;
    case 'cramDay':
      var dd = state.stats.days[progDay], seen = {}, pool = [];
      if (dd) dd.log.forEach(function(x){ if (!seen[x[0]] && byId(x[0])){ seen[x[0]] = 1; pool.push(x[0]); } });
      startCramPool(pool); break;
    case 'lessonReview': state.settings.reviewTag = el.dataset.tag; save(); startReview(); break;
    case 'lessonCram': state.settings.cramTags = [el.dataset.tag]; save(); startCram(); break;
    case 'lessonQuiz': state.settings.cramTags = [el.dataset.tag]; save(); startQuiz(); break;
    case 'more': listState.limit += 100; renderListItems(); break;
    case 'edit': openEdit(el.dataset.id); break;
    case 'del': delCard(el.dataset.id); break;
    case 'saveEdit': saveEdit(); break;
    case 'resetCard': resetCard(); break;
    case 'closeModal': closeModal(); break;
    case 'cloudLogin': Store.ui('login'); break;
    case 'cloudSignup': Store.ui('signup'); break;
    case 'cloudLogout': Store.ui('logout'); break;
    case 'cloudSync': Store.ui('sync'); break;
    case 'gotoData': go('data'); break;
    case 'export': doExport(); break;
    case 'copyExport': copyExport(); break;
    case 'importFile': $('#fileJson').value = ''; $('#fileJson').click(); break;
    case 'importPaste': importText($('#pasteBox').value, currentImportMode()); break;
    case 'template':
      download('words-template.csv', '﻿Японский,Чтение,Перевод,Тег\n猫,ねこ,кошка,Мои слова\n犬,いぬ,собака,Мои слова\n', 'text/csv');
      break;
    case 'restoreStarter':
      var n = addVocabTo(state.cards); save(); render();
      toast(n ? 'Добавлено слов Genki: ' + n : 'Все слова Genki уже в базе');
      break;
    case 'resetProgress':
      askConfirm('Сбросить прогресс ВСЕХ карточек и путь Genki? Сами слова останутся.', function(){
        state.cards.forEach(function(c){ c.interval = 0; c.ease = 2.5; c.reps = 0; c.lapses = 0; c.nextReview = 0; c.last = 0; });
        state.path = defPath(); study = null; save(); render(); toast('Прогресс карточек и путь сброшены');
      });
      break;
    case 'resetStats':
      askConfirm('Сбросить ВСЁ: серию, XP, достижения, историю дней, путь лексики (уровни, тесты, мастера), прогресс кандзи и прогресс всех карточек? Сами слова останутся.', function(){
        state.cards.forEach(function(c){ c.interval = 0; c.ease = 2.5; c.reps = 0; c.lapses = 0; c.nextReview = 0; c.last = 0; });
        state.stats = defStats(); state.path = defPath(); state.kj = normKj({}); study = null; quiz = null; save(); render(); toast('Всё сброшено: путь начинается с нуля');
      });
      break;
    case 'wipe':
      askConfirm('Удалить ВСЕ карточки? Это действие нельзя отменить (кроме импорта резервной копии).', function(){
        state.del = state.del || {}; var tNow = Date.now(); state.cards.forEach(function(c){ state.del[c.id] = tNow; });
        state.cards = []; state.path = defPath(); save(); render(); toast('Все карточки удалены');
      }, 'Удалить всё');
      break;
  }
});

document.addEventListener('change', function(e){
  var id = e.target.id;
  if (id === 'reviewTag'){
    state.settings.reviewTag = e.target.value; save(); renderHome();
  } else if (id === 'quizCount'){
    state.settings.quizCount = parseInt(e.target.value, 10) || 10; save(); renderHome();
  } else if (id === 'l_tag'){
    listState.tag = e.target.value; listState.limit = 100; renderListItems();
  } else if (id === 'l_status'){
    listState.status = e.target.value; listState.limit = 100; renderListItems();
  } else if (id === 'set_goal'){
    state.settings.dailyGoal = parseInt(e.target.value, 10) || 20; save(); toast('Цель дня: ' + state.settings.dailyGoal);
  } else if (id === 'set_dir'){
    state.settings.direction = e.target.value; save();
  } else if (id === 'set_portion'){
    state.settings.portion = parseInt(e.target.value, 10) || 0; save(); toast('Порция: ' + (state.settings.portion || 'без ограничения'));
  } else if (id === 'set_course'){
    state.settings.course = e.target.value; _cpC = null; save(); toast('Порядок новых слов обновлён');
  } else if (id === 'set_smart'){
    state.settings.smartQuiz = e.target.checked; save();
  } else if (id === 'set_calm'){
    state.settings.calm = e.target.checked; save(); applyTheme();
  } else if (id === 'set_swipes'){
    state.settings.swipes = e.target.checked; save();
  } else if (id === 'set_new'){
    state.settings.newLimit = Math.max(0, parseInt(e.target.value, 10) || 0); save();
  } else if (id === 'set_tts'){
    state.settings.ttsMode = e.target.value; save();
  } else if (id === 'set_speak'){
    state.settings.autoSpeak = e.target.checked; save();
  } else if (id === 'set_lite'){
    state.settings.lite = e.target.value; save(); applyLite(true);
  } else if (id === 'set_petals'){
    state.settings.petals = e.target.checked; save(); applyTheme();
  } else if (id === 'set_vib'){
    state.settings.vib = e.target.checked; save(); if (e.target.checked) buzz('ok');
  } else if (id === 'set_sound'){
    state.settings.sound = e.target.checked; save(); if (e.target.checked) sfx('ok');
  } else if (id === 'fileJson'){
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    var rd = new FileReader();
    rd.onload = function(){ importText(String(rd.result), currentImportMode()); };
    rd.onerror = function(){ toast('Не удалось прочитать файл'); };
    rd.readAsText(f, 'utf-8');
  }
});
document.addEventListener('input', function(e){
  if (e.target.id === 'l_q'){ listState.q = e.target.value; listState.limit = 100; renderListItems(); }
});
document.addEventListener('submit', function(e){
  if (e.target.id === 'addForm'){ e.preventDefault(); submitAdd(); }
});

document.addEventListener('keydown', function(e){
  if ($('#celebrate').classList.contains('open')){
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape'){ e.preventDefault(); closeAnim($('#celebrate')); render(); }
    return;
  }
  if (e.key === 'Escape' && mst){ mstClose(); return; }
  if (e.key === 'Escape' && $('#lvlModal').classList.contains('open')){ closeLvl(); return; }
  if (e.key === 'Escape' && $('#modal').classList.contains('open')){ closeModal(); return; }
  if (anyModalOpen()) return;
  var tg = (e.target.tagName || '').toUpperCase();
  if (tg === 'INPUT' || tg === 'TEXTAREA' || tg === 'SELECT') return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (view === 'quiz' && quiz){
    if (e.key >= '1' && e.key <= '4'){ e.preventDefault(); quizPick(parseInt(e.key, 10) - 1); }
    else if (e.key === ' ' || e.key === 'Enter'){
      if (tg === 'BUTTON' && e.key === 'Enter') return;
      e.preventDefault(); if (quiz.picked !== null) quizNext();
    }
    else if (e.key === 's' || e.key === 'S'){ if (quiz.queue[quiz.i]) speakCard(byId(quiz.queue[quiz.i].id)); }
    return;
  }
  var kk = (e.key || '').toLowerCase();
  if (view !== 'study' && view !== 'quiz'){
    if (document.querySelector('#gpov.open,#kjov.open,#kjq.open,#kjw-ov.open')) return;
    if (view === 'listen' && window.Player && Player.key(e)){ e.preventDefault(); return; }
    var NAV = {h: 'home', l: 'path', g: 'gpath', k: 'kanji', p: 'progress', a: 'list', d: 'data', u: 'listen'};
    if (NAV[kk]){ e.preventDefault(); go(NAV[kk]); return; }
    if (view === 'home'){
      if (kk === 'r'){ e.preventDefault(); startReview(undefined, 'home', portionCap()); return; }
      if (kk === 'q'){ e.preventDefault(); startQuick(5); return; }
      if (kk === 't'){ e.preventDefault(); startQuiz(); return; }
    }
    if (e.key === '?') toast('H главная · L лексика · G грамматика · K кандзи · P прогресс · A архив · D данные · R повторение · Q быстрая сессия');
    return;
  }
  if (view === 'study' && study && e.key === 'Escape'){ e.preventDefault(); exitStudy(); return; }
  if (view !== 'study' || !study) return;
  if (e.key === ' ' || e.code === 'Space' || e.key === 'Enter'){
    if (tg === 'BUTTON' && e.key === 'Enter') return;
    e.preventDefault();
    if (!study.flipped) flip();
  } else if (e.key >= '1' && e.key <= '4'){
    if (study.flipped){ e.preventDefault(); grade(parseInt(e.key, 10) - 1); }
  } else if (e.key === 'Backspace' || e.key === 'z' || e.key === 'Z'){
    e.preventDefault(); undo();
  } else if (e.key === 's' || e.key === 'S'){
    speakCard(shownCard);
  }
});
(function(){
  var ts = null;
  function reset(){ if (ts && ts.el){ ts.el.style.transform = ''; ts.el.style.opacity = ''; ts.el.removeAttribute('data-sw'); } ts = null; }
  document.addEventListener('touchstart', function(e){
    if (view !== 'study' || !study || !study.flipped || state.settings.swipes === false || e.touches.length !== 1){ ts = null; return; }
    var f = e.target.closest && e.target.closest('.flash'); if (!f || e.target.closest('.tools')){ ts = null; return; }
    var t = e.touches[0]; ts = {x: t.clientX, y: t.clientY, t: Date.now(), el: f, lock: 0, dx: 0};
  }, {passive: true});
  document.addEventListener('touchmove', function(e){
    if (!ts) return; var t = e.touches[0], dx = t.clientX - ts.x, dy = t.clientY - ts.y;
    if (!ts.lock){
      if (Math.abs(dy) > 14 && Math.abs(dy) >= Math.abs(dx) * 0.6){ reset(); return; }     // это прокрутка — не вмешиваемся
      if (Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 2) ts.lock = 1; else return;
    }
    ts.dx = dx; ts.el.style.transform = 'translateX(' + (dx * 0.6) + 'px) rotate(' + (dx / 45) + 'deg)'; ts.el.style.opacity = String(1 - Math.min(0.45, Math.abs(dx) / 520));
    ts.el.setAttribute('data-sw', dx > 0 ? 'good' : 'again');
  }, {passive: true});
  document.addEventListener('touchend', function(){
    if (!ts) return; var dx = ts.dx, ok = ts.lock && Math.abs(dx) > 110 && (Date.now() - ts.t) < 1000;
    reset(); if (ok) grade(dx > 0 ? 2 : 0);
  }, {passive: true});
  document.addEventListener('touchcancel', reset, {passive: true});
})();
window.addEventListener('resize', function(){ setHH(); var cv = $('#confetti'); if (cv && !confettiOn){ cv.width = window.innerWidth; cv.height = window.innerHeight; } });

(function(){ var t = new Image(); t.onerror = function(){ if (document.getElementById('imgwarn')) return; var d = document.createElement('div'); d.id = 'imgwarn'; d.innerHTML = '<span>⚠ Не найдена папка <b>img/</b> рядом с index.html — фоны глав и приложения не загрузятся. Распакуйте <b>img.zip</b> в папку приложения и обновите страницу (Ctrl+F5).</span><button type="button" aria-label="Закрыть">✕</button>'; d.querySelector('button').onclick = function(){ d.parentNode.removeChild(d); }; document.body.insertBefore(d, document.body.firstChild); }; t.src = 'img/bg-app.jpg'; })();
(function(){
  var bad = [];
  if (typeof DATA_BUILD === 'undefined' || ['v10', 'v12'].indexOf(DATA_BUILD) < 0) bad.push('data-images.js');
  try { var cb = getComputedStyle(document.documentElement).getPropertyValue('--build').replace(/["'\s]/g, ''); if (cb !== APP_BUILD) bad.push('style.css'); } catch (e) {}
  if (!bad.length) return;
  var d = document.createElement('div'); d.id = 'verwarn';
  d.innerHTML = '<span>⚠ Устаревшие файлы: <b>' + bad.join(', ') + '</b>. Замените их в папке приложения и обновите страницу (Ctrl+F5).</span><button type="button" aria-label="Закрыть">✕</button>';
  d.querySelector('button').onclick = function(){ d.parentNode.removeChild(d); };
  document.body.insertBefore(d, document.body.firstChild);
})();
// Длинное слово на карточке/в тесте (например, おはようございます) подгоняем под ширину, чтобы оно не рвалось посередине
function fitJp(){
  var els = document.querySelectorAll('.flash .jp:not(.ruf), .back .jpb, .qcard .jp:not(.ruf)');
  for (var i = 0; i < els.length; i++){
    var el = els[i]; el.style.fontSize = ''; var w = el.clientWidth; if (!w) continue;
    var fs = parseFloat(getComputedStyle(el).fontSize) || 0; if (!fs) continue;
    el.style.whiteSpace = 'nowrap'; var sw = el.scrollWidth; el.style.whiteSpace = '';
    if (sw > w + 1){ el.style.fontSize = Math.max(30, Math.floor(fs * w / sw * 0.97)) + 'px'; }
  }
}
(function(){
  var raf = 0; function sched(){ if (!raf) raf = requestAnimationFrame(function(){ raf = 0; try { fitJp(); } catch (e) {} }); }
  var root = document.getElementById('app'); if (root && window.MutationObserver) new MutationObserver(sched).observe(root, {childList: true, subtree: true});
  window.addEventListener('resize', sched); document.addEventListener('click', sched, true);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(sched);
  sched();
})();
applyLite();
window.addEventListener('resize', function(){ clearTimeout(gLiteT); gLiteT = setTimeout(function(){ applyLite(true); if (LITE && document.getElementById('gmap')) gpApply(); }, 250); });
checkStreak();
save();
Store.bind({
  get: payload,
  apply: function(o){
    state = normState(o); study = null; quiz = null;
    if (view === 'study' || view === 'quiz') view = 'home';
    refreshMini(); render();
  },
  busy: function(){ return view === 'study' || view === 'quiz' || !!document.getElementById('gpov') || !!document.getElementById('mstov'); },
  toast: toast
});
go('home');
if (state.migrated && (state.migrated.added || state.migrated.removed)) setTimeout(function(){ toast('База обновлена по индексу Genki: добавлено ' + state.migrated.added + ', убрано лишних ' + state.migrated.removed); }, 400);

/* ============ Грамматика: 10 регионов, сценка → анатомия → 3 мини-игры ============ */
var GSTEPS = ['story', 'anatomy', 'build', 'fix', 'part'];
var GPO = ['は', 'が', 'に', 'を', 'で', 'も', 'と', 'へ'];
var GRANKS = [[0, '弟子', 'Ученик'], [3, '足軽', 'Асигару'], [6, '侍', 'Самурай'], [10, '武士', 'Воин'], [15, '剣豪', 'Мастер меча'], [22, '大名', 'Даймё'], [30, '將軍', 'Сёгун']];
var GREG = [
 {n: 'Долина Шепчущих Рисовых Полей', i: '🌾', c: '1–2', tp: 'Деревня · базовые связки', a: '#a6f06f', b1: '#1d5a2c', b2: '#6fbf48',
  l: {t: 'は … です / じゃありません',
   st: [['けん：わたし【は】けんです。がくせい【です】。', 'Кэн: Я — Кэн. Я студент.'], ['ゆき：わたし【は】がくせい【じゃありません】。のうふです。', 'Юки: Я не студентка. Я крестьянка.'], ['おじいさん：ここ【は】たんぼ【です】。', 'Старик: Здесь рисовое поле.']],
   an: ['A は B です — «A есть B»', 'は (читается «ва») отмечает тему: о чём речь', 'です — вежливая связка в конце фразы', 'Отрицание: B じゃありません — «A не B»'],
   b: ['Я — студентка.', 'わたしは|がくせいです'], f: ['わたし|を|がくせいです', 1, ['は', 'が', 'で'], 'Я — студентка.'],
   p: [['わたし', 'は', 'がくせいです。', 'Я студент.'], ['これ', 'は', 'たんぼです。', 'Это рисовое поле.'], ['けんさん', 'も', 'がくせいです。', 'Кэн тоже студент.']]}},
 {n: 'Торговый Порт Омоэ', i: '⚓', c: '3–4', tp: 'Порт · указательные слова, покупки', a: '#ffc15e', b1: '#10405c', b2: '#e8883a',
  l: {t: 'これ・それ・あれ и いくら',
   st: [['みせのひと：いらっしゃいませ。', 'Продавец: Добро пожаловать.'], ['ゆき：【これ】はいくらですか。', 'Юки: Сколько стоит вот это?'], ['みせのひと：【それ】はごひゃくえんです。', 'Продавец: То, что у вас, — 500 иен.'], ['ゆき：じゃ、【あれ】を【ください】。', 'Юки: Тогда дайте вон то, дальнее.']],
   an: ['これ — рядом со мной; それ — рядом с вами; あれ — далеко от обоих', 'いくらですか — «сколько стоит?»', 'предмет + を ください — «дайте, пожалуйста…»'],
   b: ['Дайте, пожалуйста, это.', 'これを|ください'], f: ['これ|を|いくらですか', 1, ['は', 'に', 'で'], 'Сколько стоит это?'],
   p: [['これ', 'は', 'いくらですか。', 'Сколько стоит это?'], ['さかな', 'を', 'ください。', 'Дайте рыбу.'], ['みせ', 'で', 'かいます。', 'Покупаю в магазине.']]}},
 {n: 'Бродячий Лес Судзука', i: '🌲', c: '5–7', tp: 'Мистический лес · прошедшее, сравнения', a: '#b9a0ff', b1: '#1c2352', b2: '#237a66',
  l: {t: '〜ました и より',
   st: [['ゆき：きのう、もりに【いきました】。', 'Юки: Вчера я ходила в лес.'], ['けん：もりは【どうでした】か。', 'Кэн: Как там было?'], ['ゆき：うみ【より】もり【のほうが】しずかでした。', 'Юки: В лесу тише, чем на море.']],
   an: ['Вежливое прошедшее: 〜ます → 〜ました; です → でした', 'Отрицание прошлого: 〜ませんでした', 'A より B のほうが 〜 — «B более 〜, чем A»'],
   b: ['Вчера я ходила в лес.', 'きのう|もりに|いきました'], f: ['きのう|もりに|いきます', 2, ['いきました', 'いきません', 'いきませんでした'], 'Вчера я ходила в лес.'],
   p: [['もり', 'に', 'いきました。', 'Я ходила в лес.'], ['ともだち', 'と', 'いきました。', 'Пошла с другом.'], ['すし', 'を', 'たべました。', 'Ела суши.']]}},
 {n: 'Неоновый Сектор Сибуя-2099', i: '🌃', c: '8–9', tp: 'Киберпанк · желания и цели', a: '#ff4df0', b1: '#1a0b3f', b2: '#0b4a6a',
  l: {t: '〜たいです',
   st: [['ゆき：ネオンのまちで【あそびたいです】。', 'Юки: Хочу погулять в неоновом городе.'], ['けん：ぼくはラーメン【が】【たべたいです】。', 'Кэн: А я хочу съесть рамэн.'], ['ゆき：おかねがありません。でも【かえりたくない】です。', 'Юки: Денег нет. Но домой не хочу.']],
   an: ['Основа глагола (как перед ます) + たいです = «хочу …»', 'Отрицание: 〜たくないです — «не хочу»', 'Предмет желания можно отмечать が (или を)'],
   b: ['Я хочу съесть рамэн.', 'わたしは|ラーメンが|たべたいです'], f: ['わたしは|みずが|のむたいです', 2, ['のみたいです', 'のむいたいです', 'のんたいです'], 'Я хочу пить воду.'],
   p: [['ラーメン', 'が', 'たべたいです。', 'Хочу рамэн.'], ['ネオンのまち', 'で', 'あそびたいです。', 'Хочу гулять в неоновом городе.'], ['ともだち', 'に', 'あいたいです。', 'Хочу увидеть друга.']]}},
 {n: 'Горячие Источники Долины Дзэн', i: '♨️', c: '10–11', tp: 'Онсэны · опыт, те-форма', a: '#ffd2a8', b1: '#5a3040', b2: '#e8907a',
  l: {t: '〜たことがあります',
   st: [['けん：おんせんに【はいったことがありますか】。', 'Кэн: Ты когда-нибудь бывала в онсэне?'], ['ゆき：はい、【あります】。', 'Юки: Да, бывала.'], ['ゆき：でも、よるのおんせんには【はいったことがありません】。', 'Юки: Но в ночной онсэн ещё ни разу не заходила.']],
   an: ['Простая прошедшая форма (た) + ことがあります = «был опыт …»', 'Отрицание: 〜たことがありません — «ни разу не …»', 'Часто со словом いちど — «один раз»'],
   b: ['Я бывал в онсэне.', 'おんせんに|はいった|ことが|あります'], f: ['おんせんに|はいる|ことがあります', 1, ['はいった', 'はいって', 'はいります'], 'Я бывал в онсэне.'],
   p: [['おんせん', 'に', 'はいったことがあります。', 'Бывал в онсэне.'], ['ともだち', 'と', 'はいりました。', 'Мылся с другом.'], ['おゆ', 'が', 'あついです。', 'Вода горячая.']]}},
 {n: 'Академия Духовных Клинков', i: '⚔️', c: '12–14', tp: 'Аниме · потенциальная форма, условия', a: '#ff3a3a', b1: '#0c0c0f', b2: '#8a1222',
  l: {t: 'Потенциальная форма и 〜ば',
   st: [['せんせい：きみはかたなが【つかえますか】。', 'Учитель: Ты умеешь владеть мечом?'], ['ゆき：はい、【きれます】。でも、はやく【はしれません】。', 'Юки: Да, режу. Но быстро бегать не могу.'], ['けん：れんしゅうす【れば】、できますよ。', 'Кэн: Если потренироваться — получится.']],
   an: ['Группа 1: последний -u → -eru (かく → かける, はしる → はしれる)', 'Группа 2: -ru → -rareru (たべる → たべられる)', 'する → できる; くる → こられる', 'Объект часто берёт が: にほんごが はなせます', 'Условие: основа -eba (れんしゅうすれば) — «если …»'],
   b: ['Я умею говорить по-японски.', 'にほんごが|はなせます'], f: ['にほんご|を|はなせます', 1, ['が', 'に', 'で'], 'Я умею говорить по-японски.'],
   p: [['にほんご', 'が', 'はなせます。', 'Умею говорить по-японски.'], ['ふたり', 'で', 'れんしゅうします。', 'Тренируемся вдвоём.'], ['かたな', 'を', 'つかいます。', 'Использую меч.']]}},
 {n: 'Ледяной Перевал Хоккайдо', i: '❄️', c: '15–16', tp: 'Зима · наречия степени', a: '#c8f1ff', b1: '#143e68', b2: '#8fd3f4',
  l: {t: 'とても・あまり・ぜんぜん',
   st: [['けん：ほっかいどうは【とても】さむいですね。', 'Кэн: В Хоккайдо очень холодно.'], ['ゆき：でも、かぜは【ぜんぜん】すきじゃありません。', 'Юки: Но ветер совсем не люблю.'], ['けん：【あまり】さむくないですよ。【ちょっと】あるきましょう。', 'Кэн: Не так уж и холодно. Давай немного пройдёмся.']],
   an: ['とても + прилагательное — «очень»', 'あまり + отрицание — «не очень»', 'ぜんぜん + отрицание — «совсем не»', 'ちょっと / すこし — «немного»'],
   b: ['Сегодня очень холодно.', 'きょうは|とても|さむいです'], f: ['きょうは|あまり|さむいです', 1, ['とても', 'ぜんぜん', 'あまり'], 'Сегодня очень холодно.'],
   p: [['ほっかいどう', 'は', 'さむいです。', 'В Хоккайдо холодно.'], ['スキー', 'を', 'します。', 'Катаюсь на лыжах.'], ['バス', 'で', 'いきます。', 'Еду на автобусе.']]}},
 {n: 'Мега-Башня Кибер-Эдо', i: '🏯', c: '17–19', tp: 'Кибер-феодализм · вежливый язык кэйго', a: '#ffd23a', b1: '#1c1300', b2: '#6a4400',
  l: {t: 'Кэйго: めしあがる・いただく・お〜ください',
   st: [['ロボット：いらっしゃいませ。なにを【めしあがります】か。', 'Робот: Добро пожаловать. Что желаете откушать?'], ['ゆき：では、おちゃを【いただきます】。', 'Юки: Тогда выпью чаю (скромно).'], ['ロボット：すこし【おまちください】。', 'Робот: Пожалуйста, подождите немного.']],
   an: ['Почтительный (возвышаем собеседника): いらっしゃる = いる / くる / いく; めしあがる = たべる / のむ', 'Скромный (принижаем себя): いただく = たべる / のむ / もらう; まいる = いく / くる', 'お + основа глагола + ください = «пожалуйста, …» (おまちください)'],
   b: ['Пожалуйста, подождите.', 'すこし|おまち|ください'], f: ['わたしは|おちゃを|めしあがります', 2, ['いただきます', 'いらっしゃいます', 'おまちください'], 'Я выпью чаю (скромно).'],
   p: [['おちゃ', 'を', 'いただきます。', 'Выпью чаю.'], ['おきゃくさま', 'は', 'いらっしゃいます。', 'Гость пришёл.'], ['タワー', 'に', 'まいります。', 'Отправлюсь в башню (скромно).']]}},
 {n: 'Цитадель Штормового Сёгуна', i: '⛈️', c: '20–21', tp: 'Гроза · пассив и каузатив', a: '#8fb8ff', b1: '#2b3250', b2: '#0a0d1c',
  l: {t: 'Пассив 〜られる и каузатив 〜させる',
   st: [['けん：しょうぐん【に】【しかられました】。', 'Кэн: Меня отчитал сёгун.'], ['ゆき：わたしはけらい【に】おしろを【まもらせました】。', 'Юки: Я заставила вассалов охранять замок.'], ['けん：ぼくはかさを【とられました】。', 'Кэн: У меня украли зонт.']],
   an: ['Пассив: гр.1 -u → -areru (しかる → しかられる); гр.2 -ru → -rareru', 'Исполнитель действия отмечается に', 'Каузатив: гр.1 -u → -aseru (まもる → まもらせる); гр.2 -ru → -saseru', 'Каузатив — «заставить / позволить сделать»'],
   b: ['Меня отчитал сёгун.', 'わたしは|しょうぐんに|しかられました'], f: ['わたしは|しょうぐんを|しかられました', 1, ['しょうぐんに', 'しょうぐんを', 'しょうぐんで'], 'Меня отчитал сёгун.'],
   p: [['しょうぐん', 'に', 'しかられました。', 'Меня отчитал сёгун.'], ['かさ', 'を', 'とられました。', 'У меня взяли зонт.'], ['おしろ', 'を', 'まもらせました。', 'Заставила охранять замок.']]}},
 {n: 'Святилище Вечной Луны', i: '🌙', c: '22–23', tp: 'Космос · цитаты и слухи', a: '#e9e0ff', b1: '#0a0a30', b2: '#5a32a0',
  l: {t: '〜と言っていました / 〜そうです',
   st: [['ゆき：かぐやひめは「つきへかえる」【と】【いっていました】。', 'Юки: Принцесса Кагуя говорила: «Вернусь на Луну».'], ['けん：あしたはほしがみえる【そうです】。', 'Кэн: Говорят, завтра будут видны звёзды.'], ['ゆき：かれはここにくる【と】おもいます。', 'Юки: Думаю, он придёт сюда.']],
   an: ['Прямая речь: 「…」と いう — «сказать, что …»', 'Косвенная: простая форма + と いっていました / と おもいます', 'Слух: простая форма + そうです — «говорят, что …»'],
   b: ['Она сказала, что вернётся на Луну.', 'つきへ|かえると|いっていました'], f: ['つきへ|かえるを|いっていました', 1, ['かえると', 'かえるに', 'かえるで'], 'Она сказала, что вернётся на Луну.'],
   p: [['ほし', 'が', 'みえます。', 'Звёзды видны.'], ['つき', 'へ', 'かえります。', 'Возвращаюсь на Луну.'], ['ともだち', 'と', 'はなしました。', 'Говорил с другом.']]}}
];
var gl = null, gTimer = null;
function gData(){
  if (!state.gram || typeof state.gram !== 'object') state.gram = {};
  if (!state.gram.done || typeof state.gram.done !== 'object') state.gram.done = {};
  if (typeof state.gram.reg !== 'number' || !GREG[state.gram.reg]) state.gram.reg = 0;
  return state.gram;
}
function gStars(){ var s = 0, d = gData().done; Object.keys(d).forEach(function(k){ s += (d[k] && d[k].stars) || 0; }); return s; }
function gRank(s){ var r = GRANKS[0]; GRANKS.forEach(function(x){ if (s >= x[0]) r = x; }); return r; }
function gVars(R){ return '--ga:' + R.a + ';--gb1:' + R.b1 + ';--gb2:' + R.b2; }
function gHL(s){ return esc(s).replace(/【/g, '<mark>').replace(/】/g, '</mark>'); }
function gPanel(){
  var g = gData(), R = GREG[g.reg], d = g.done[g.reg];
  return '<div class="gcard glass"><div class="ghead"><span class="gico">' + R.i + '</span><div><h2>' + esc(R.n) + '</h2><p class="small gsub">Главы ' + R.c + ' · ' + esc(R.tp) + '</p></div></div>' +
    '<p class="glesson">Урок: <b>' + esc(R.l.t) + '</b></p><p class="gst">' + (d ? '★'.repeat(d.stars) + '☆'.repeat(3 - d.stars) : '☆☆☆') + '</p>' +
    '<button class="gbtn" data-g="start">' + (d ? 'Пройти снова' : 'Начать урок') + '</button></div>';
}
function gChips(){
  var d = gData().done, cur = gData().reg;
  return GREG.map(function(r, i){ return '<button class="gchip' + (i === cur ? ' on' : '') + '" data-g="reg" data-i="' + i + '" style="--c:' + r.a + '" aria-label="' + esc(r.n) + '"><span>' + r.i + '</span><i>' + (d[i] ? '★' + d[i].stars : '·') + '</i></button>'; }).join('');
}
function gInner(){
  if (gl) return gLesson();
  var st = gStars(), rk = gRank(st);
  return '<div class="grank glass"><span class="gk">' + rk[1] + '</span><div><b>' + rk[2] + '</b><em>★ ' + st + ' / 30 · 10 регионов · 23 главы</em></div></div><div class="gchips">' + gChips() + '</div><div id="gpanel">' + gPanel() + '</div>';
}
function renderGram(){
  var R = GREG[gData().reg];
  $('#app').innerHTML = '<div id="gramroot" class="gram" style="' + gVars(R) + '">' + gInner() + '</div>';
  gAfter();
}
function gRefresh(){
  var r = $('#gramroot'); if (!r) return renderGram();
  r.setAttribute('style', gVars(GREG[gData().reg]));
  r.innerHTML = gInner(); gAfter();
}
function gAfter(){
  if (gl && gl.shake){ gl.shake = 0; var q = $('#gramroot .gq'); if (q){ q.classList.add('shake'); } }
}
function gStart(){
  var R = GREG[gData().reg];
  gl = {s: 'story', h: 5, combo: 0, xp: 0, errs: [], pi: 0, fl: '', pick: '', R: R, q: null};
  gRefresh(); window.scrollTo(0, 0);
}
function gSetup(){
  var l = gl.R.l;
  if (gl.s === 'build'){
    var tok = l.b[1].split('|'), ord = tok.map(function(x, i){ return i; }), k = 0;
    do { ord = shuffle(ord.slice()); k++; } while (tok.length > 1 && k < 8 && ord.join() === tok.map(function(x, i){ return i; }).join());
    gl.q = {tok: tok, ord: ord, ans: []};
  } else if (gl.s === 'fix'){
    gl.q = {tok: l.f[0].split('|'), wi: l.f[1], opts: shuffle(l.f[2].slice())};
  }
}
function gHud(){
  var h = '', i;
  for (i = 0; i < 5; i++) h += i < gl.h ? '❤️' : '🖤';
  var di = GSTEPS.indexOf(gl.s), dots = GSTEPS.map(function(x, k){ return '<i class="' + (k < di ? 'dn' : (k === di ? 'cur' : '')) + '"></i>'; }).join('');
  return '<div class="ghud"><span class="hearts">' + h + '</span><span class="gcombo">' + (gl.combo >= 2 ? '🔥×' + gl.combo : '') + '</span><span>+' + gl.xp + ' XP</span></div><div class="gdots">' + dots + '</div>';
}
function gLesson(){
  var l = gl.R.l, fl = gl.fl === 'ok' ? ' okflash' : '', body = '', q = gl.q, s = gl.s;
  if (s === 'fail') return gEndHTML(false);
  if (s === 'end') return gEndHTML(true);
  if (s === 'story'){
    body = '<h3>Сценка · ' + esc(gl.R.n) + '</h3>' + l.st.map(function(x){ return '<div class="gsline"><div class="gjp">' + gHL(x[0]) + '</div><div class="gru">' + esc(x[1]) + '</div></div>'; }).join('') +
      '<div class="grow"><button class="gbtn sec" data-g="say">🔊 Послушать</button><button class="gbtn" data-g="next">Дальше</button></div>';
  } else if (s === 'anatomy'){
    body = '<h3>Анатомия: ' + esc(l.t) + '</h3><div class="gformula">' + esc(l.an[0]) + '</div><ul class="gul">' + l.an.slice(1).map(function(x){ return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' +
      '<div class="grow"><button class="gbtn" data-g="next">К практике</button></div>';
  } else if (s === 'build'){
    var ans = q.ans.map(function(ti, k){ return '<button class="gtok on" data-g="rm" data-i="' + k + '">' + esc(q.tok[ti]) + '</button>'; }).join('');
    var pool = q.ord.filter(function(ti){ return q.ans.indexOf(ti) < 0; }).map(function(ti){ return '<button class="gtok" data-g="add" data-i="' + ti + '">' + esc(q.tok[ti]) + '</button>'; }).join('');
    body = '<h3>Конструктор предложения</h3><p class="gru">' + esc(l.b[0]) + '</p><div class="gans' + (gl.fl === 'ok' ? ' good' : '') + '">' + (ans || '<span class="gph">Нажимайте блоки по порядку</span>') + '</div><div class="gpool">' + pool + '</div>' +
      '<div class="grow"><button class="gbtn" data-g="chk"' + (q.ans.length < q.tok.length || gl.fl ? ' disabled' : '') + '>Проверить</button><button class="gbtn sec" data-g="clr">Сбросить</button></div>';
  } else if (s === 'fix'){
    var fx = q.tok.map(function(x, k){ return k === q.wi ? (gl.fl === 'ok' ? '<span class="gfix good">' + esc(l.f[2][0]) + '</span>' : '<span class="gfix bad">' + esc(x) + '</span>') : '<span class="gfw">' + esc(x) + '</span>'; }).join('');
    body = '<h3>Почини реплику</h3><p class="gru">В предложении ошибка (красное). Выберите верную замену. ' + esc(l.f[3]) + '</p><div class="gsent">' + fx + '</div>' +
      (gl.fl === 'ok' ? '' : '<div class="gpool">' + q.opts.map(function(o){ return '<button class="gtok' + (gl.pick === o ? ' bad' : '') + '" data-g="opt" data-v="' + esc(o) + '">' + esc(o) + '</button>'; }).join('') + '</div>');
  } else if (s === 'part'){
    var p = l.p[gl.pi];
    body = '<h3>Вставка частиц · ' + (gl.pi + 1) + ' / 3</h3><p class="gru">' + esc(p[3]) + '</p><div class="gsent big">' + esc(p[0]) + '<span class="gblank' + (gl.fl === 'ok' ? ' good' : '') + '">' + (gl.fl === 'ok' ? esc(p[1]) : '＿') + '</span>' + esc(p[2]) + '</div>' +
      (gl.fl === 'ok' ? '' : '<div class="gpool">' + GPO.map(function(o){ return '<button class="gtok' + (gl.pick === o ? ' bad' : '') + '" data-g="opt" data-v="' + o + '">' + o + '</button>'; }).join('') + '</div>');
  }
  return gHud() + '<div class="gq gcard glass' + fl + '">' + body + '</div>';
}
function gMiss(info){
  gl.h--; gl.combo = 0; gl.errs.push(info); gl.shake = 1; sfx('bad');
  if (gl.h <= 0){ gl.s = 'fail'; gl.fl = ''; }
}
function gOk(){ gl.combo++; gl.xp += 5 * (1 + Math.min(3, Math.floor(gl.combo / 3))); gl.fl = 'ok'; sfx('ok'); }
function gNext(){
  var i = GSTEPS.indexOf(gl.s); gl.fl = ''; gl.pick = ''; gl.q = null;
  if (gl.s === 'part' && gl.pi < 2) gl.pi++;
  else if (i < GSTEPS.length - 1){ gl.s = GSTEPS[i + 1]; gSetup(); }
  else { gFinish(); }
  gRefresh();
}
function gFinish(){
  var g = gData(), first = !g.done[g.reg], before = gRank(gStars()), stars = gl.h >= 4 ? 3 : (gl.h >= 2 ? 2 : 1);
  var xp = gl.xp + 20; if (!first) xp = Math.round(xp / 2);
  var prev = g.done[g.reg] ? g.done[g.reg].stars : 0;
  g.done[g.reg] = {stars: Math.max(prev, stars), ts: Date.now()};
  var after = gRank(gStars());
  try { awardBonus(xp); } catch (e) {}
  popXP(xp); save(); sfx('goal'); confetti(160);
  gl.s = 'end'; gl.res = {stars: stars, xp: xp, up: after[0] !== before[0], rank: after};
}
function gEndHTML(win){
  var R = gl.R;
  if (!win){
    var seen = {}, list = gl.errs.filter(function(x){ if (seen[x]) return false; seen[x] = 1; return true; });
    return '<div class="gcard glass gend"><h2>💔 Сердца закончились</h2><p class="small">Работа над ошибками — запомните правильные ответы:</p><ul class="gul">' + list.map(function(x){ return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' +
      '<div class="grow"><button class="gbtn" data-g="start">Начать заново</button><button class="gbtn sec" data-g="back">К регионам</button></div></div>';
  }
  var r = gl.res;
  return '<div class="gcard glass gend"><div class="gstamp">' + R.i + '</div><h2>Регион пройден!</h2><p class="gst big">' + '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars) + '</p><p>+' + r.xp + ' XP · осталось сердец: ' + gl.h + '</p>' +
    '<div class="grankup' + (r.up ? ' up' : '') + '"><span class="gk">' + r.rank[1] + '</span><b>' + (r.up ? 'Новый ранг: ' : 'Ранг: ') + r.rank[2] + '</b></div>' +
    '<div class="grow"><button class="gbtn" data-g="nextreg">' + (gData().reg < GREG.length - 1 ? 'Следующий регион' : 'К регионам') + '</button><button class="gbtn sec" data-g="back">К регионам</button></div></div>';
}
document.addEventListener('click', function(e){
  var b = e.target.closest ? e.target.closest('[data-g]') : null;
  if (!b || view !== 'gram') return;
  var a = b.dataset.g, i = +b.dataset.i, v = b.dataset.v, g = gData();
  if (a === 'reg'){
    g.reg = i; save();
    var root = $('#gramroot');
    if (root && !gl){
      root.setAttribute('style', gVars(GREG[i]));
      $('.gchips', root).innerHTML = gChips(); $('#gpanel', root).innerHTML = gPanel();
    } else gRefresh();
    return;
  }
  if (a === 'start'){ gStart(); return; }
  if (a === 'back'){ gl = null; clearTimeout(gTimer); gRefresh(); return; }
  if (a === 'nextreg'){ if (g.reg < GREG.length - 1) g.reg++; save(); gl = null; gRefresh(); return; }
  if (!gl || gl.fl === 'ok') return;
  var l = gl.R.l, q = gl.q;
  if (a === 'say'){ gSaySeq(l.st.map(function(x){ var nm = (x[0].match(/^([^：]*)：/) || [])[1], id = GSAY_NAMES[nm]; return {text: x[0].replace(/[【】]/g, '').replace(/^[^：]*：/, ''), sp: id ? castById(id) : undefined}; })); return; }
  if (a === 'next'){ gNext(); return; }
  if (a === 'add'){ q.ans.push(i); gRefresh(); return; }
  if (a === 'rm'){ q.ans.splice(i, 1); gRefresh(); return; }
  if (a === 'clr'){ q.ans = []; gRefresh(); return; }
  if (a === 'chk'){
    if (q.ans.map(function(ti){ return q.tok[ti]; }).join('|') === l.b[1]){ gOk(); gRefresh(); gTimer = setTimeout(gNext, 800); }
    else { gMiss('Порядок слов: ' + l.b[1].split('|').join(' ')); if (gl.s === 'build') q.ans = []; gRefresh(); }
    return;
  }
  if (a === 'opt'){
    var okv = gl.s === 'fix' ? l.f[2][0] : l.p[gl.pi][1];
    if (v === okv){ gOk(); gRefresh(); gTimer = setTimeout(gNext, 800); }
    else { gl.pick = v; gMiss(gl.s === 'fix' ? l.f[0].split('|').map(function(x, k){ return k === l.f[1] ? okv : x; }).join(' ') : l.p[gl.pi][0] + okv + l.p[gl.pi][2]); gRefresh(); }
  }
});
})();
