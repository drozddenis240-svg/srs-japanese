#!/usr/bin/env node
/* Валидатор озвучки: audio/manifest.json, sentences.json, words.json, moras.json.
   Запуск (из папки приложения):  node tools/validate-manifest.js [--no-files] [--json]   → код возврата 1, если есть ошибки.
   Годится для CI / проверки перед публикацией. Схема взята из того, что реально пишет tools/gen_voicevox.py:
     дорожка: id, src, credit, sig (+ title, theme, kind, sub — у собственных подборок), segs[];
     реплика: t0, t1 (+ who у историй; jp, ru, rd у собственных подборок).
   Модуль экспортирует функции для тестов. */
'use strict';
const fs = require('fs'), path = require('path');

const CAST_IDS = ['yuki', 'ken', 'haru', 'sota', 'baba', 'jiji', 'misaki', 'take'];
const KINDS = ['vocab', 'ex', 'story'];
const AUDIO_EXT = /\.(mp3|wav|ogg|m4a)$/i;
const KANJI = /[\u3400-\u9fff]/;

/** Читает JSON и понятно объясняет, где он оборван или испорчен. */
function parseJson(text, name) {
  try { return {ok: true, value: JSON.parse(text)}; }
  catch (e) {
    const m = /position (\d+)/.exec(e.message), pos = m ? +m[1] : text.length;
    const tail = text.slice(Math.max(0, text.length - 60)).replace(/\s+/g, ' ');
    const truncated = !/[}\]]\s*$/.test(text);
    return {ok: false, error: name + ': JSON не разобран (' + e.message + ')' + (truncated ? ' — файл похож на оборванный (нет закрывающей скобки), конец: «…' + tail + '». Пересоберите его: python tools/gen_voicevox.py --kind everything --format mp3' : ' около позиции ' + pos)};
  }
}

function isNum(x) { return typeof x === 'number' && isFinite(x); }
function isStr(x) { return typeof x === 'string'; }
function badStr(x) { return /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x); }

/** Схема manifest.json. opts.fileExists(src) → bool (необязательно). Возвращает {errors, warnings, stats}. */
function validateManifest(mf, opts) {
  opts = opts || {};
  const errors = [], warnings = [], err = m => errors.push(m), wrn = m => warnings.push(m);
  const stats = {tracks: 0, segs: 0, custom: 0};
  if (!mf || typeof mf !== 'object' || !Array.isArray(mf.tracks)) { err('manifest: нет массива tracks'); return {errors, warnings, stats}; }
  const ids = new Set();
  mf.tracks.forEach((t, ti) => {
    const where = 'дорожка #' + (ti + 1) + (t && t.id ? ' «' + t.id + '»' : '');
    if (!t || typeof t !== 'object') return err(where + ': не объект');
    stats.tracks++;
    if (!isStr(t.id) || !/^[A-Za-z0-9][A-Za-z0-9_\-]*$/.test(t.id)) err(where + ': id должен быть строкой из латиницы, цифр, «-» и «_»');
    else if (ids.has(t.id)) err(where + ': повтор id');
    else ids.add(t.id);
    if (!isStr(t.src) || !AUDIO_EXT.test(t.src)) err(where + ': src должен быть путём к .mp3/.wav/.ogg/.m4a');
    else if (/^(?:[a-z][a-z0-9+.\-]*:|\/|\\)/i.test(t.src) || /(^|[\\/])\.\.([\\/]|$)/.test(t.src) || !/^audio\//.test(t.src)) err(where + ': src «' + t.src + '» должен быть относительным путём внутри audio/ (без «..», схем и абсолютных путей)');
    else if (opts.fileExists && !opts.fileExists(t.src)) err(where + ': нет файла ' + t.src);
    if (!isStr(t.credit) || !t.credit) wrn(where + ': нет credit (подпись голосов VOICEVOX)');
    if (!isStr(t.sig) || !/^[0-9a-f]{16}$/.test(t.sig)) err(where + ': sig должен быть 16 hex-символов');
    const custom = t.title != null || t.theme != null || t.kind != null || t.sub != null;
    if (custom) {
      stats.custom++;
      ['title', 'theme', 'kind'].forEach(k => { if (!isStr(t[k]) || !t[k]) err(where + ': у собственной подборки обязательно поле ' + k); });
      if (isStr(t.kind) && KINDS.indexOf(t.kind) < 0) err(where + ': kind «' + t.kind + '» не из ' + KINDS.join('/'));
      if (t.sub != null && !isStr(t.sub)) err(where + ': sub должен быть строкой');
    }
    if (!Array.isArray(t.segs) || !t.segs.length) return err(where + ': пустой или отсутствующий segs');
    const isStory = /^story-\d+$/.test(t.id || '');
    let prev = 0;
    t.segs.forEach((s, si) => {
      const w = where + ', реплика ' + (si + 1);
      stats.segs++;
      if (!s || typeof s !== 'object') return err(w + ': не объект');
      if (!isNum(s.t0) || !isNum(s.t1)) return err(w + ': t0/t1 должны быть числами');
      if (s.t0 < 0) err(w + ': отрицательный t0');
      if (s.t1 <= s.t0) err(w + ': t1 (' + s.t1 + ') не больше t0 (' + s.t0 + ')');
      if (s.t0 < prev - 1e-6) err(w + ': заходит на предыдущую реплику (t0 ' + s.t0 + ' < ' + prev + ')');
      prev = Math.max(prev, s.t1);
      if (isStory) {
        if (!isStr(s.who)) err(w + ': у реплики истории нет who');
        else if (CAST_IDS.indexOf(s.who) < 0) wrn(w + ': who «' + s.who + '» не из состава ' + CAST_IDS.join(','));
      }
      if (custom) {
        if (!isStr(s.jp) || !s.jp) err(w + ': нет jp');
        if (!isStr(s.ru) || !s.ru) err(w + ': нет ru');
        if (s.rd != null && !isStr(s.rd)) err(w + ': rd должен быть строкой');
        else if (t.kind === 'vocab' && isStr(s.jp) && KANJI.test(s.jp) && !s.rd) wrn(w + ': у слова с кандзи нет чтения rd');   // у примеров (kind «ex») jp — целое предложение, чтения нет по замыслу
      }
      if (s.label != null && !isStr(s.label)) err(w + ': label должен быть строкой');
      ['jp', 'ru', 'rd', 'who'].forEach(k => { if (isStr(s[k]) && (badStr(s[k]) || s[k].length > 400)) err(w + ': поле ' + k + ' содержит управляющие символы или слишком длинное'); });
    });
    if (opts.durationOf) {
      const d = opts.durationOf(t.src), last = t.segs[t.segs.length - 1];
      if (d != null && last && isNum(last.t1)) {
        if (d + 0.05 < last.t1) err(where + ': файл короче таймкодов (' + d.toFixed(2) + ' с < ' + last.t1 + ' с)');
        else if (d - last.t1 > 1.5) wrn(where + ': в конце файла лишние ' + (d - last.t1).toFixed(1) + ' с');
      }
    }
  });
  return {errors, warnings, stats};
}

const FILE_RX = /^[0-9a-f]{14}\.(mp3|wav|ogg|m4a)$/;
/** sentences.json / words.json: {v, fmt, credit, h:{ключ: имя файла}} */
function validateIndex(ix, name, opts) {
  opts = opts || {};
  const errors = [], warnings = [], err = m => errors.push(name + ': ' + m);
  if (!ix || typeof ix !== 'object') { err('не объект'); return {errors, warnings, count: 0}; }
  if (!isNum(ix.v)) err('нет числового v');
  if (['mp3', 'wav', 'ogg', 'm4a'].indexOf(ix.fmt) < 0) err('fmt «' + ix.fmt + '» не из mp3/wav/ogg/m4a');
  if (!ix.h || typeof ix.h !== 'object' || Array.isArray(ix.h)) { err('нет объекта h'); return {errors, warnings, count: 0}; }
  const keys = Object.keys(ix.h);
  keys.forEach(k => {
    const f = ix.h[k];
    if (!isStr(f) || !FILE_RX.test(f)) err('для ключа «' + k.slice(0, 30) + '» некорректное имя файла «' + f + '»');
    else if (opts.fileExists && !opts.fileExists(f)) err('нет файла ' + f);
    if (!k || k.length > 400 || badStr(k)) err('странный ключ «' + k.slice(0, 30) + '»');
  });
  return {errors, warnings, count: keys.length};
}
/** moras.json: {v, m:{имя файла: "начало|д1,д2,…"}} (сотые доли секунды) */
function validateMoras(mo, sentencesIx) {
  const errors = [], err = m => errors.push('moras.json: ' + m);
  if (!mo || typeof mo !== 'object' || !mo.m || typeof mo.m !== 'object') { err('нет объекта m'); return {errors, warnings: [], count: 0}; }
  const known = sentencesIx && sentencesIx.h ? new Set(Object.keys(sentencesIx.h).map(k => sentencesIx.h[k])) : null;
  Object.keys(mo.m).forEach(f => {
    if (!/^[0-9a-f]{14}\.(mp3|wav|ogg|m4a)$/.test(f)) return err('имя «' + f + '» не похоже на клип');
    if (!/^\d+\|[1-9]\d*(,[1-9]\d*)*$/.test(mo.m[f])) err('тайминг «' + f + '» в неверном формате («начало|д1,д2,…»)');
    if (known && !known.has(f)) err('нет такого клипа в sentences.json: ' + f);
  });
  return {errors, warnings: [], count: Object.keys(mo.m).length};
}

function wavSeconds(file) {
  try {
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
    } finally { fs.closeSync(fd); }
  } catch (e) { /* нет файла */ }
  return null;
}

function main(argv) {
  const noFiles = argv.indexOf('--no-files') >= 0, asJson = argv.indexOf('--json') >= 0;
  const root = fs.existsSync(path.join(__dirname, 'audio')) ? __dirname : path.resolve(__dirname, '..');
  const AUDIO = path.join(root, 'audio'), out = {errors: [], warnings: [], info: []};
  const exists = rel => fs.existsSync(path.join(root, rel)) && fs.statSync(path.join(root, rel)).size > 0;
  function load(name, required) {
    const f = path.join(AUDIO, name);
    if (!fs.existsSync(f)) { (required ? out.errors : out.warnings).push('нет audio/' + name); return null; }
    const r = parseJson(fs.readFileSync(f, 'utf8'), 'audio/' + name);
    if (!r.ok) { out.errors.push(r.error); return null; }
    return r.value;
  }
  const mf = load('manifest.json', true);
  if (mf) {
    const r = validateManifest(mf, noFiles ? {} : {fileExists: exists, durationOf: src => /\.wav$/i.test(src) ? wavSeconds(path.join(root, src)) : null});
    out.errors.push(...r.errors); out.warnings.push(...r.warnings);
    out.info.push('манифест: дорожек ' + r.stats.tracks + ' (своих подборок ' + r.stats.custom + '), реплик ' + r.stats.segs);
  }
  const sx = load('sentences.json', false), wx = load('words.json', false), mo = load('moras.json', false);
  [[sx, 'sentences.json', 's'], [wx, 'words.json', 'w']].forEach(p => {
    if (!p[0]) return;
    const r = validateIndex(p[0], p[1], noFiles ? {} : {fileExists: f => exists('audio/' + p[2] + '/' + f)});
    out.errors.push(...r.errors); out.warnings.push(...r.warnings); out.info.push(p[1] + ': клипов ' + r.count);
  });
  if (mo) { const r = validateMoras(mo, sx); out.errors.push(...r.errors); out.info.push('moras.json: таймингов ' + r.count); }
  if (asJson) console.log(JSON.stringify(out, null, 2));
  else {
    out.info.forEach(m => console.log('•', m)); out.warnings.forEach(m => console.log('⚠', m)); out.errors.forEach(m => console.log('✗', m));
    console.log('ошибок: ' + out.errors.length + ', предупреждений: ' + out.warnings.length);
  }
  return out.errors.length ? 1 : 0;
}
module.exports = {parseJson, validateManifest, validateIndex, validateMoras, CAST_IDS};
if (require.main === module) process.exit(main(process.argv.slice(2)));
