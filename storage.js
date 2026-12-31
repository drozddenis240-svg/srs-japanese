/* storage.js — единый слой хранения прогресса.
   1) localStorage — быстрый локальный кэш и страховка без интернета (ключ jpsrs.v1, как раньше);
   2) Supabase — облако: вход по e-mail + пароль, автоматическая синхронизация между устройствами.
   Приложение (app.js) работает только через Store.*, напрямую localStorage с прогрессом не трогает. */
(function(){
'use strict';

var KEY = 'jpsrs.v1';          // данные приложения (формат прежний + поле gp)
var META = 'jpsrs.sync.v1';    // служебное: когда последний раз синхронизировались
var TABLE = 'user_progress';
var CFG = window.SRS_CONFIG || {};
var enabled = !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase && window.supabase.createClient);

var sb = null, user = null, hook = null, timer = 0, busy = false, again = false, lastStr = null;
var st = {phase: enabled ? 'out' : 'off', msg: '', at: 0};
var meta = readMeta();

function readMeta(){
  var m = {syncedAt: '', dirty: false, uid: '', t: 0, cid: ''};
  try { var r = localStorage.getItem(META); if (r) m = Object.assign(m, JSON.parse(r)); } catch (e) {}
  if (!m.cid){ m.cid = 'd' + Math.random().toString(36).slice(2, 10); }
  return m;
}
function writeMeta(){ try { localStorage.setItem(META, JSON.stringify(meta)); } catch (e) {} }

/* ---------- локальное хранилище ---------- */
var corruptSeen = false;                 // были ли при чтении повреждённые локальные данные (приложение сообщит об этом пользователю)
function readLocal(){
  var raw = null;
  try {
    raw = localStorage.getItem(KEY);
    if (!raw) return null;
    lastStr = null;
    return JSON.parse(raw);
  } catch (e) {
    corruptSeen = true;
    try { localStorage.setItem(KEY + '_corrupt', String(raw || '')); } catch (e2) {}
    return null;
  }
}
// clean = true — запись из облака: не считать это локальным изменением
function writeLocal(obj, clean){
  var s;
  try { s = JSON.stringify(obj); } catch (e) { return false; }
  if (s === lastStr) return true;
  try { localStorage.setItem(KEY, s); } catch (e) { return false; }
  lastStr = s;
  if (!clean){ meta.dirty = true; meta.t = Date.now(); writeMeta(); schedule(); }
  else writeMeta();
  setStatus();
  return true;
}
function save(obj){ return writeLocal(obj, false); }

/* ---------- слияние (когда изменения были на двух устройствах сразу) ---------- */
function mergeVal(a, b){
  if (a === undefined || a === null) return b;
  if (b === undefined || b === null) return a;
  var ta = typeof a, tb = typeof b;
  if (ta !== tb) return a;
  if (ta === 'number') return Math.max(a, b);
  if (ta === 'boolean') return a || b;
  if (ta === 'string') return a >= b ? a : b;
  if (ta === 'object'){
    var aa = Array.isArray(a), ab = Array.isArray(b);
    if (aa !== ab) return a;
    if (aa) return b.length > a.length ? b : a;
    var o = {}, k;
    for (k in a) if (Object.prototype.hasOwnProperty.call(a, k)) o[k] = mergeVal(a[k], b[k]);
    for (k in b) if (Object.prototype.hasOwnProperty.call(b, k) && !(k in o)) o[k] = b[k];
    return o;
  }
  return a;
}
function mergeCards(a, b){
  var map = {}, order = [];
  (a || []).forEach(function(c){ if (c && c.id != null && !map[c.id]){ map[c.id] = c; order.push(c.id); } });
  (b || []).forEach(function(c){
    if (!c || c.id == null) return;
    var x = map[c.id];
    if (!x){ map[c.id] = c; order.push(c.id); return; }
    var cl = c.last || 0, xl = x.last || 0;
    if (cl > xl || (cl === xl && (c.reps || 0) > (x.reps || 0))) map[c.id] = c;
  });
  return order.map(function(id){ return map[id]; });
}
// «Кандзи»: прогресс (done/lv/opened) сливается по максимуму; частично стёртый слой (scr) — берём вариант с большим процентом;
// текущий ход (run) — более свежий; режим отображения — локальный.
function mergeKj(a, b){
  if (!a) return b; if (!b) return a;
  var x = {}, y = {}, k, out, scr = {}, id;
  for (k in a) if (Object.prototype.hasOwnProperty.call(a, k) && k !== 'scr' && k !== 'run' && k !== 'mode') x[k] = a[k];
  for (k in b) if (Object.prototype.hasOwnProperty.call(b, k) && k !== 'scr' && k !== 'run' && k !== 'mode') y[k] = b[k];
  out = mergeVal(x, y);
  [a.scr, b.scr].forEach(function(m){
    if (!m || typeof m !== 'object') return;
    for (id in m) if (Object.prototype.hasOwnProperty.call(m, id) && m[id] && typeof m[id] === 'object'){
      if (!scr[id] || (m[id].p || 0) > (scr[id].p || 0)) scr[id] = m[id];
    }
  });
  for (id in scr) if (out.opened && out.opened[id]) delete scr[id];
  out.scr = scr;
  var ra = a.run, rb = b.run;
  if (ra && rb) out.run = (rb.ts || 0) > (ra.ts || 0) ? rb : ra; else if (ra || rb) out.run = ra || rb;
  if (a.mode) out.mode = a.mode; else if (b.mode) out.mode = b.mode;
  return out;
}
// «надгробия» удалённых карточек {id: время удаления}: чтобы слияние не воскрешало то, что удалили на другом устройстве
function mergeDel(a, b){
  var out = {}, k;
  [a, b].forEach(function(m){ if (m && typeof m === 'object') for (k in m) if (typeof m[k] === 'number' && m[k] > (out[k] || 0)) out[k] = m[k]; });
  return out;
}
function merge(local, remote){
  var out = {};
  out.del = mergeDel(local.del, remote.del);
  out.cards = mergeCards(local.cards, remote.cards).filter(function(c){
    var t = out.del[c.id];                                   // удалена после создания и после последнего повторения → не возвращаем
    return !(t && t > (c.created || 0) && t >= (c.last || 0));
  });
  ['stats', 'path', 'gram', 'gp'].forEach(function(k){ out[k] = mergeVal(local[k], remote[k]); });
  out.kj = mergeKj(local.kj, remote.kj);
  // серия: берём ту сторону, где день занятий новее
  var ls = local.stats || {}, rs = remote.stats || {};
  if (out.stats && ls.lastDay !== rs.lastDay) out.stats.streak = (ls.lastDay || '') > (rs.lastDay || '') ? ls.streak : rs.streak;
  // настройки: побеждает та сторона, что менялась позже
  out.settings = (meta.t >= (remote._t || 0)) ? (local.settings || remote.settings) : (remote.settings || local.settings);
  out.vocabVersion = mergeVal(local.vocabVersion, remote.vocabVersion);
  return out;
}

/* ---------- облако ---------- */
function ok(){ return enabled && sb && user && hook; }
function schedule(){ if (!ok()) return; clearTimeout(timer); timer = setTimeout(function(){ sync(); }, 5000); }

function apply(o){
  hook.apply(o);
  writeLocal(hook.get(), true);
}
function fail(e){
  var m = (e && e.message) || String(e);
  st.phase = navigator.onLine === false ? 'offline' : 'error'; st.msg = m; setStatus();
}
function done(updatedAt){
  meta.syncedAt = updatedAt; writeMeta();
  st.phase = 'ok'; st.at = Date.now(); st.msg = ''; setStatus();
}

// отправка с проверкой «облако не менялось с момента чтения» — чтобы не затереть чужие изменения
function push(obj, row){
  var t0 = meta.t;
  var data = Object.assign({}, obj, {_t: meta.t || Date.now()});
  var q;
  if (row){
    q = sb.from(TABLE).update({data: data, client_id: meta.cid}).eq('user_id', user.id).eq('updated_at', row.updated_at).select('updated_at');
  } else {
    q = sb.from(TABLE).insert({user_id: user.id, data: data, client_id: meta.cid}).select('updated_at');
  }
  return q.then(function(r){
    if (r.error){
      if (!row && (r.error.code === '23505' || /duplicate/i.test(r.error.message || ''))){ again = true; return; }
      throw r.error;
    }
    if (!r.data || !r.data.length){ again = true; return; }     // кто-то успел записать раньше — прочитаем заново
    if (meta.t === t0) meta.dirty = false;
    done(r.data[0].updated_at);
  });
}

function sync(){
  if (!ok()) return Promise.resolve();
  if (busy){ again = true; return Promise.resolve(); }
  if (navigator.onLine === false){ st.phase = 'offline'; setStatus(); return Promise.resolve(); }
  busy = true; again = false; st.phase = 'sync'; setStatus();
  return sb.from(TABLE).select('data,updated_at').eq('user_id', user.id).maybeSingle().then(function(r){
    if (r.error) throw r.error;
    var row = r.data, local = hook.get();                                  // читаем состояние уже ПОСЛЕ ответа сервера
    if (!row) return push(local, null);                                   // в облаке ещё пусто
    var changedRemote = row.updated_at !== meta.syncedAt;
    if (!changedRemote){
      if (meta.dirty) return push(local, row);
      return done(row.updated_at);
    }
    if (hook.busy && hook.busy()){                                         // идёт урок/тест — не подменяем данные под ногами
      st.phase = 'ok'; setStatus(); clearTimeout(timer); timer = setTimeout(function(){ sync(); }, 20000); return;
    }
    var rd = row.data || {};
    if (!meta.dirty){                                                      // у нас без изменений — просто берём облако
      apply(rd); meta.dirty = false; done(row.updated_at);
      if (hook.toast) hook.toast('☁ Загружен прогресс из облака');
      return;
    }
    var merged = merge(local, rd);                                         // менялось и тут, и там
    apply(merged); meta.dirty = true; meta.t = Date.now();
    if (hook.toast) hook.toast('☁ Данные с двух устройств объединены');
    return push(hook.get(), row);
  }).catch(fail).then(function(){
    busy = false;
    if (again){ again = false; return sync(); }
  });
}

function boot(){
  try {
    sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: false}});
  } catch (e) { enabled = false; st.phase = 'off'; setStatus(); return; }
  sb.auth.onAuthStateChange(function(ev, session){
    setTimeout(function(){ onSession(session ? session.user : null, ev); }, 0);
  });
  sb.auth.getSession().then(function(r){ onSession(r && r.data && r.data.session ? r.data.session.user : null, 'INIT'); });
  document.addEventListener('visibilitychange', function(){ if (!document.hidden) sync(); else if (meta.dirty) sync(); });
  window.addEventListener('online', function(){ sync(); });
  window.addEventListener('pagehide', function(){ if (meta.dirty) sync(); });
  setInterval(function(){ if (!document.hidden) sync(); }, 90000);
}
function onSession(u, ev){
  var was = user && user.id;
  user = u;
  if (!u){ st.phase = 'out'; st.msg = ''; refreshPanel(); setStatus(); return; }
  if (meta.uid && meta.uid !== u.id){
    // на этом устройстве лежат данные другого аккаунта: сохраняем копию и начинаем с чистого листа
    try { var raw = localStorage.getItem(KEY); if (raw) localStorage.setItem(KEY + '.of.' + meta.uid, raw); } catch (e) {}
    meta.syncedAt = ''; meta.dirty = false; meta.uid = u.id; writeMeta();
    hook.apply(null); writeLocal(hook.get(), true);
  } else if (!meta.uid){ meta.uid = u.id; writeMeta(); }
  if (was !== u.id) refreshPanel();
  sync();
}

/* ---------- интерфейс ---------- */
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); }
function hhmm(t){ var d = new Date(t); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
function statusText(){
  if (!enabled) return '';
  if (!user) return 'Вы не вошли — прогресс хранится только на этом устройстве';
  if (st.phase === 'sync') return 'Синхронизация…';
  if (st.phase === 'offline') return 'Нет сети — прогресс сохранён на устройстве и уйдёт в облако позже';
  if (st.phase === 'error') return 'Не удалось синхронизировать: ' + st.msg;
  if (meta.dirty) return 'Есть изменения, которые ещё не ушли в облако';
  return st.at ? '☁ Синхронизировано в ' + hhmm(st.at) : '☁ Подключено';
}
function chipClass(){
  if (!enabled || !user) return '';
  if (st.phase === 'error' || st.phase === 'offline') return 'bad';
  if (st.phase === 'sync' || meta.dirty) return 'wait';
  return 'good';
}
function setStatus(){
  var el = document.getElementById('cloudStatus');
  if (el) el.textContent = statusText();
  var chip = document.getElementById('syncchip');
  if (chip){
    var c = chipClass();
    chip.className = 'syncchip' + (enabled && user ? ' on ' + c : '');
    chip.title = statusText();
  }
}
function panelInner(){
  if (!enabled){
    return '<h2>☁ Облако</h2><p class="small muted">Облачная синхронизация выключена. Откройте файл <b>config.js</b> и впишите адрес проекта Supabase и публичный ключ (anon) — после этого здесь появится форма входа. Прогресс при этом уже сохраняется в браузере.</p>';
  }
  if (!user){
    return '<h2>☁ Облако и синхронизация</h2>' +
      '<p class="small muted">Войдите, чтобы прогресс сохранялся в облаке и был одинаковым на ноутбуке и телефоне.</p>' +
      '<div class="grid2"><div><label>E-mail</label><input type="email" id="cloud_email" autocomplete="username" placeholder="you@example.com"></div>' +
      '<div><label>Пароль (от 6 символов)</label><input type="password" id="cloud_pass" autocomplete="current-password" placeholder="••••••"></div></div>' +
      '<div class="row-f" style="margin-top:14px"><button class="btn" data-act="cloudLogin">Войти</button><button class="btn sec" data-act="cloudSignup">Создать аккаунт</button></div>' +
      '<p class="small cloud-msg" id="cloudMsg"></p><p class="small muted" id="cloudStatus">' + esc(statusText()) + '</p>';
  }
  return '<h2>☁ Облако и синхронизация</h2>' +
    '<p>Вы вошли как <b>' + esc(user.email || '') + '</b></p>' +
    '<p class="small muted" id="cloudStatus">' + esc(statusText()) + '</p>' +
    '<div class="row-f"><button class="btn" data-act="cloudSync">Синхронизировать сейчас</button><button class="btn sec" data-act="cloudLogout">Выйти</button></div>' +
    '<p class="small cloud-msg" id="cloudMsg"></p>';
}
function panelHTML(){ return '<div class="panel" id="cloudPanel">' + panelInner() + '</div>'; }
function refreshPanel(){ var p = document.getElementById('cloudPanel'); if (p) p.innerHTML = panelInner(); setStatus(); }
function msg(t, bad){ var m = document.getElementById('cloudMsg'); if (m){ m.textContent = t || ''; m.style.color = bad ? '#ff9aa9' : '#9cf0c0'; } }
function ru(e){
  var m = (e && e.message) || String(e);
  if (/Invalid login credentials/i.test(m)) return 'Неверный e-mail или пароль';
  if (/already registered|already been registered/i.test(m)) return 'Такой e-mail уже зарегистрирован — нажмите «Войти»';
  if (/Email not confirmed/i.test(m)) return 'Подтвердите e-mail по ссылке из письма и войдите снова';
  if (/at least 6/i.test(m)) return 'Пароль должен быть не короче 6 символов';
  if (/valid email|invalid.*email/i.test(m)) return 'Проверьте адрес e-mail';
  if (/rate limit|too many/i.test(m)) return 'Слишком много попыток — подождите минуту';
  if (/fetch|network/i.test(m)) return 'Нет связи с сервером';
  return m;
}
function ui(action){
  if (!enabled || !sb) return;
  if (action === 'sync'){ msg(''); sync().then(function(){ if (st.phase === 'ok') msg('Готово'); }); return; }
  if (action === 'logout'){ sb.auth.signOut().then(function(){ if (hook && hook.toast) hook.toast('Вы вышли из аккаунта. Данные остались на устройстве'); }); return; }
  var e = document.getElementById('cloud_email'), p = document.getElementById('cloud_pass');
  var email = e ? e.value.trim() : '', pass = p ? p.value : '';
  if (!email || !pass){ msg('Введите e-mail и пароль', true); return; }
  if (pass.length < 6){ msg('Пароль должен быть не короче 6 символов', true); return; }
  msg('Подождите…');
  if (action === 'login'){
    sb.auth.signInWithPassword({email: email, password: pass}).then(function(r){
      if (r.error) msg(ru(r.error), true); else if (hook && hook.toast) hook.toast('Вход выполнен');
    }).catch(function(x){ msg(ru(x), true); });
  } else if (action === 'signup'){
    sb.auth.signUp({email: email, password: pass}).then(function(r){
      if (r.error){ msg(ru(r.error), true); return; }
      if (!r.data.session) msg('Мы отправили письмо — подтвердите e-mail по ссылке, затем нажмите «Войти»');
      else if (hook && hook.toast) hook.toast('Аккаунт создан, вы вошли');
    }).catch(function(x){ msg(ru(x), true); });
  }
}
document.addEventListener('keydown', function(ev){
  if (ev.key === 'Enter' && ev.target && (ev.target.id === 'cloud_pass' || ev.target.id === 'cloud_email')) ui('login');
});

function bind(h){
  hook = h;
  if (enabled && !sb) boot();
  setStatus();
}

window.Store = {
  KEY: KEY,
  enabled: enabled,
  readLocal: readLocal,
  save: save,
  mergeVal: mergeVal,
  mergeKj: mergeKj,
  merge: merge,
  bind: bind,
  sync: sync,
  ui: ui,
  panelHTML: panelHTML,
  status: statusText,
  wasCorrupt: function(){ return corruptSeen; }
};
})();
