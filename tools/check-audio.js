#!/usr/bin/env node
/* Проверка озвучки:  node tools/check-audio.js   (из папки приложения; можно и просто из tools/)
   Что проверяет audio/manifest.json:
   • файл из src существует; у WAV длительность из заголовка не меньше последнего t1;
   • таймкоды идут по возрастанию (t0 < t1, нет наложений);
   • story-N: число реплик = числу реплик в GSTORIES (data-grammar.js), поле who совпадает с тем, как приложение
     выбирает троих персонажей (gCastPick + GSEQ), есть credit;
   • vocab-N (встроенная подборка плеера): число реплик = min(24, слов урока N в data-vocab.js), если файл есть;
   • для каждой главы 1…N есть дорожка story-N;
   • «лишние» файлы в audio/, которых нет в манифесте (например, старые .wav после перехода на mp3).
   Ничего не меняет, только читает. Код возврата 1, если есть ошибки (✗); предупреждения (⚠) его не меняют. */
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = fs.existsSync(path.join(__dirname, 'data-grammar.js')) ? __dirname : path.resolve(__dirname, '..');
const AUDIO = path.join(root, 'audio');
let bad = 0, warn = 0;
const err = m => { bad++; console.log('✗', m); }, wrn = m => { warn++; console.log('⚠', m); };

// ---- как в app.js: CAST, gHash, gCastPick, GSEQ ----
const CAST = [['yuki', 'f'], ['ken', 'm'], ['haru', 'f'], ['sota', 'f'], ['baba', 'f'], ['jiji', 'm'], ['misaki', 'f'], ['take', 'm']];
const GSEQ = [0, 1, 0, 1, 2, 1, 0, 2];
function gHash(s) { let h = 0; s = String(s); for (let k = 0; k < s.length; k++) h = (h * 31 + s.charCodeAt(k)) | 0; return Math.abs(h); }
function gCastPick(key) {
  const h = gHash(key), a = CAST[h % CAST.length];
  const other = CAST.filter(x => x[1] !== a[1]), b = other[(h >> 3) % other.length];
  const rest = CAST.filter(x => x !== a && x !== b), c = rest[(h >> 5) % rest.length];
  return [a, b, c];
}

// ---- данные ----
function loadVar(file, name) {
  const f = path.join(root, file); if (!fs.existsSync(f)) return null;
  const ctx = { window: {} }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(f, 'utf8') + ';this.__v = typeof ' + name + ' !== "undefined" ? ' + name + ' : null;', ctx);
  return ctx.__v;
}
let GST = null, VOC = null;
try { GST = loadVar('data-grammar.js', 'GSTORIES'); } catch (e) { wrn('data-grammar.js не прочитан: ' + e.message); }
try { VOC = loadVar('data-vocab.js', 'VOCAB'); } catch (e) { wrn('data-vocab.js не прочитан: ' + e.message); }
if (!GST) wrn('GSTORIES не найден — сверка историй пропущена');

const mfPath = path.join(AUDIO, 'manifest.json');
if (!fs.existsSync(mfPath)) { console.log('✗ нет ' + mfPath); process.exit(1); }
let mf; try { mf = JSON.parse(fs.readFileSync(mfPath, 'utf8')); } catch (e) { console.log('✗ manifest.json не разобран: ' + e.message); process.exit(1); }
if (!mf || !Array.isArray(mf.tracks)) { console.log('✗ в manifest.json нет массива tracks'); process.exit(1); }

function wavSeconds(file) {                       // длительность из заголовка RIFF/WAVE; null — не WAV или не разобрать
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(12); fs.readSync(fd, head, 0, 12, 0);
    if (head.toString('ascii', 0, 4) !== 'RIFF' || head.toString('ascii', 8, 12) !== 'WAVE') return null;
    let pos = 12, rate = 0, ch = 0, bits = 0; const size = fs.fstatSync(fd).size, h = Buffer.alloc(8);
    while (pos + 8 <= size) {
      fs.readSync(fd, h, 0, 8, pos); const id = h.toString('ascii', 0, 4); let len = h.readUInt32LE(4);
      if (id === 'fmt ') { const f = Buffer.alloc(16); fs.readSync(fd, f, 0, 16, pos + 8); ch = f.readUInt16LE(2); rate = f.readUInt32LE(4); bits = f.readUInt16LE(14); }
      if (id === 'data') { if (len === 0xFFFFFFFF || pos + 8 + len > size) len = size - pos - 8; return rate && ch && bits ? len / (rate * ch * bits / 8) : null; }
      pos += 8 + len + (len & 1);
    }
    return null;
  } finally { fs.closeSync(fd); }
}

const seen = new Set(), used = new Set(), storyIds = new Set(); let segsTotal = 0;
mf.tracks.forEach(t => {
  const id = t && t.id; if (!id) return err('дорожка без id');
  if (seen.has(id)) err('повтор id: ' + id); seen.add(id);
  if (!t.src) return err(id + ': нет src');
  if (!Array.isArray(t.segs) || !t.segs.length) return err(id + ': нет segs');
  segsTotal += t.segs.length;
  const f = path.join(root, t.src); used.add(path.resolve(f));
  if (!fs.existsSync(f)) err(id + ': нет файла ' + t.src);
  else {
    const size = fs.statSync(f).size; if (!size) err(id + ': пустой файл ' + t.src);
    else if (/\.wav$/i.test(f)) {
      const d = wavSeconds(f), last = t.segs[t.segs.length - 1].t1;
      if (d == null) err(id + ': заголовок WAV не разобран');
      else if (d + 0.05 < last) err(id + ': файл короче таймкодов (' + d.toFixed(2) + ' с < ' + last + ' с)');
      else if (d - last > 1.5) wrn(id + ': в конце файла лишние ' + (d - last).toFixed(1) + ' с тишины');
    }
  }
  let prev = 0;
  t.segs.forEach((s, i) => {
    if (!(isFinite(s.t0) && isFinite(s.t1) && s.t1 > s.t0)) err(id + ' #' + (i + 1) + ': плохие t0/t1');
    else if (s.t0 < prev - 1e-6) err(id + ' #' + (i + 1) + ': таймкод заходит на предыдущую реплику');
    prev = s.t1;
  });
  if (!t.credit) wrn(id + ': нет credit (подпись голосов VOICEVOX)');
  let m = /^story-(\d+)$/.exec(id);
  if (m && GST) {
    const n = +m[1]; storyIds.add(n);
    if (n < 1 || n > GST.length) err(id + ': в GSTORIES нет главы ' + n);
    else {
      const st = GST[n - 1];
      if (st.s.length !== t.segs.length) err(id + ': реплик в манифесте ' + t.segs.length + ', в GSTORIES ' + st.s.length + ' — плеер проигнорирует таймкоды');
      const cs = gCastPick((n - 1) + '-s'); let wrong = 0;
      t.segs.forEach((s, i) => { const exp = cs[GSEQ[i % GSEQ.length] % cs.length][0]; if (s.who !== exp) wrong++; });
      if (wrong) err(id + ': у ' + wrong + ' реплик who не совпадает с распределением в приложении');
    }
  }
  m = /^vocab-(\d+)$/.exec(id);
  if (m && VOC && Array.isArray(VOC.entries)) {
    const n = +m[1], cnt = Math.min(24, VOC.entries.filter(e => e[0] === n).length);
    if (cnt !== t.segs.length) wrn(id + ': реплик ' + t.segs.length + ', слов урока в data-vocab.js (до 24) — ' + cnt + '. Плеер берёт слова из ваших карточек: при другом числе таймкоды будут проигнорированы');
  }
});
if (GST) for (let n = 1; n <= GST.length; n++) if (!storyIds.has(n)) wrn('нет озвучки для истории ' + n);


// ---- индексы клипов: audio/sentences.json (папка s/) и audio/words.json (папка w/) ----
['sentences', 'words'].forEach(name => {
  const f = path.join(AUDIO, name + '.json'); if (!fs.existsSync(f)) { wrn('нет audio/' + name + '.json (озвучка ' + (name === 'words' ? 'слов для карточек' : 'предложений грамматики') + ' не сгенерирована)'); return; }
  let idx; try { idx = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return err(name + '.json не разобран: ' + e.message); }
  const dir = path.join(AUDIO, name === 'words' ? 'w' : 's'), h = idx.h || {}, keys = Object.keys(h); let miss = 0;
  keys.forEach(k => { const fp = path.join(dir, h[k]); used.add(path.resolve(fp)); if (!fs.existsSync(fp) || !fs.statSync(fp).size) miss++; });
  if (miss) err(name + '.json: нет файлов для ' + miss + ' из ' + keys.length + ' записей');
  else console.log('✓ ' + name + '.json: ' + keys.length + ' клипов, все файлы на месте');
  if (fs.existsSync(dir)) {
    const extra = fs.readdirSync(dir).filter(x => /\.(mp3|wav|ogg|m4a)$/i.test(x) && !used.has(path.resolve(dir, x)));
    if (extra.length) wrn(path.basename(dir) + '/: ' + extra.length + ' лишних файлов вне индекса (старые версии, можно удалить)');
  }
});
if (fs.existsSync(AUDIO)) {
  const extra = fs.readdirSync(AUDIO).filter(f => /\.(wav|mp3|ogg|m4a)$/i.test(f) && !used.has(path.resolve(AUDIO, f)));
  if (extra.length) wrn('файлы в audio/ вне манифеста (можно удалить): ' + extra.join(', '));
}
console.log('дорожек: ' + mf.tracks.length + ', реплик: ' + segsTotal + '; ошибок: ' + bad + ', предупреждений: ' + warn);
process.exit(bad ? 1 : 0);
