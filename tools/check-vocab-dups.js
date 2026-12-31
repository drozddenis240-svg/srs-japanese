#!/usr/bin/env node
/* Поиск «немых» дублей в словаре:  node tools/check-vocab-dups.js [--json] [путь/к/data-vocab.js]
   Структура записи берётся из data-vocab.js: VOCAB.entries = [урок, слово, чтение, перевод, …].
   Отчёт делится на четыре группы — решение (добавить пометку, объединить или оставить) принимаете вы:
     1) точные повторы «слово|чтение» (в том числе в разных уроках);
     2) одно написание — разные чтения (十分: じゅっぷん / じゅうぶん);
     3) одно чтение — разные написания (омофоны);
     4) разные слова с одинаковым переводом (синонимы: グレー / 灰色, グリーン / 緑).
   Файл словаря не меняется. Код возврата всегда 0: это отчёт, а не проверка. */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');

function analyze(entries) {
  const by = (keyFn) => { const m = new Map(); entries.forEach((e, i) => { const k = keyFn(e); if (!k) return; if (!m.has(k)) m.set(k, []); m.get(k).push(i); }); return m; };
  const rec = i => ({lesson: entries[i][0], jp: entries[i][1], rd: entries[i][2], ru: entries[i][3]});
  const out = {exact: [], sameWriting: [], sameReading: [], sameMeaning: []};
  for (const [k, ix] of by(e => e[1] + '|' + e[2])) if (ix.length > 1) out.exact.push({key: k, items: ix.map(rec)});
  for (const [k, ix] of by(e => e[1])) { const rds = new Set(ix.map(i => entries[i][2])); if (rds.size > 1) out.sameWriting.push({key: k, items: ix.map(rec)}); }
  for (const [k, ix] of by(e => e[2])) { const jps = new Set(ix.map(i => entries[i][1])); if (jps.size > 1) out.sameReading.push({key: k, items: ix.map(rec)}); }
  const norm = s => String(s || '').toLowerCase().replace(/[\s.;,()«»"'!?]+/g, ' ').trim();
  for (const [k, ix] of by(e => norm(e[3]))) { const jps = new Set(ix.map(i => entries[i][1])); if (jps.size > 1) out.sameMeaning.push({key: k, items: ix.map(rec)}); }
  return out;
}
function load(file) {
  const ctx = {window: {}}; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(file, 'utf8') + ';this.V = VOCAB;', ctx);
  if (!ctx.V || !Array.isArray(ctx.V.entries)) throw new Error('в ' + file + ' нет VOCAB.entries');
  return ctx.V.entries;
}
function report(r) {
  const sec = (title, arr, hint) => { let s = '\n## ' + title + ' — ' + arr.length + '\n' + hint + '\n'; arr.forEach(g => { s += '\n- «' + g.key + '»\n' + g.items.map(x => '    · урок ' + x.lesson + ': ' + x.jp + ' (' + x.rd + ') — ' + x.ru).join('\n'); }); return s; };
  return '# Дубли и пересечения в словаре\n' +
    sec('1. Точные повторы', r.exact, 'Одно и то же слово и чтение встречается несколько раз. Обычно достаточно оставить запись в уроке, где слово введено впервые.') +
    sec('2. Одно написание — разные чтения', r.sameWriting, 'Нужна пометка, когда какое чтение употребляется (например, じゅっぷん — счёт минут, じゅうぶん — «достаточно»).') +
    sec('3. Одно чтение — разные написания', r.sameReading, 'Омофоны: к каждой записи добавьте различие в значении или регистре.') +
    sec('4. Разные слова с одинаковым переводом', r.sameMeaning, 'Синонимы (например, カタカナ-слово и родное слово): укажите нюанс употребления или регистр (разговорное / книжное / заимствование).');
}
module.exports = {analyze, load, report};
if (require.main === module) {
  const args = process.argv.slice(2), file = args.filter(a => !a.startsWith('--'))[0] || path.join(fs.existsSync(path.join(__dirname, 'data-vocab.js')) ? __dirname : path.resolve(__dirname, '..'), 'data-vocab.js');
  if (!fs.existsSync(file)) { console.error('Не найден ' + file); process.exit(2); }
  const r = analyze(load(file));
  if (args.includes('--json')) console.log(JSON.stringify(r, null, 2)); else console.log(report(r));
}
