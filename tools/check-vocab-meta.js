#!/usr/bin/env node
/* Проверка data-vocab-meta.js:  node tools/check-vocab-meta.js   (из папки приложения) */
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = fs.existsSync(path.join(__dirname, 'data-vocab.js')) ? __dirname : path.resolve(__dirname, '..'), ctx = {window: {}}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'data-vocab.js'), 'utf8') + ';' + fs.readFileSync(path.join(root, 'data-vocab-meta.js'), 'utf8') + ';this.V = VOCAB; this.M = VOCAB_META;', ctx);
const keys = new Set(ctx.V.entries.map(e => e[1] + '|' + e[2])), POS = /^(гл\. (I \(годан\)|II \(ичидан\)|III \(суру\/куру\))|сущ\.|мест\.|い-прил\.|な-прил\.|нареч\.|союз|частица|счётн\.|приставка|суффикс|междом\.|выраж\.)$/;
const srcKeys = (fs.readFileSync(path.join(root, 'data-vocab-meta.js'), 'utf8').match(/^\s*"[^"\n]+\|[^"\n]*":/gm) || []).map(s => s.trim().slice(1, -2)), seen = new Set();
let bad = 0, n = 0; const err = m => { bad++; console.log('✗', m); };
if (keys.size !== ctx.V.entries.length) err('в data-vocab.js есть повторы «слово|чтение» — нужен ключ с уроком');
srcKeys.forEach(k => { if (seen.has(k)) { bad++; console.log('✗ дубль ключа в файле: ' + k); } seen.add(k); });
for (const k in ctx.M) {
  n++; const m = ctx.M[k];
  if (!keys.has(k)) err('нет такого слова в словаре: ' + k);
  if (!POS.test(m.pos || '')) err('часть речи вне набора: ' + k + ' → ' + m.pos);
  if (!m.exJp || !m.exRu) { err('нет примера/перевода: ' + k); continue; }
  const toks = m.exJp.split(' ').map(t => t.split(':'));
  toks.forEach(t => { if (/[\u4e00-\u9fff]/.test(t[0]) && !t[1]) err('нет чтения у «' + t[0] + '»: ' + k); if (t.length > 2) err('лишнее «:» в ' + t.join(':')); });
  if (toks.length > 14) err('пример длиннее 14 токенов: ' + k);
  if (!/[。]$/.test(m.exJp.trim())) err('пример без «。» в конце: ' + k);
}
const miss = [...keys].filter(k => !ctx.M[k]); if (miss.length) console.log('нет записи для: ' + miss.join(', '));
console.log('проверено записей: ' + n + ' из ' + keys.size + ' слов (ключей в файле: ' + srcKeys.length + '); ошибок: ' + bad);
process.exit(bad ? 1 : 0);
