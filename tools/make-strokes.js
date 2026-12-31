#!/usr/bin/env node
/* Упаковка порядка черт для работы БЕЗ интернета.
   Запуск (нужен интернет и Node 18+), из папки приложения:   node tools/make-strokes.js
   Скачивает данные Hanzi Writer (японская раскладка, hanzi-writer-data-jp на jsDelivr) для всех кандзи из data-kanji.js
   и пишет data-strokes.js (~1–2 МБ). Положите файл рядом с index.html — kanji-write.js подхватит его сам.
   Переменная BASE позволяет указать другой источник (адрес папки с файлами <знак>.json). */
const fs = require('fs'), vm = require('vm'), path = require('path');
const BASE = process.env.BASE || 'https://cdn.jsdelivr.net/npm/hanzi-writer-data-jp@0/';
const root = path.resolve(__dirname, '..');
const ctx = {window: {}}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'data-kanji.js'), 'utf8') + ';this.D = KJ_DATA;', ctx);
const D = ctx.D, re = /[\u4E00-\u9FFF]/g, set = new Set();
(D.locs || []).forEach(l => (l.kanji.match(re) || []).forEach(c => set.add(c)));
(((D.auto && D.auto.pool) || '').match(re) || []).forEach(c => set.add(c));
(((D.auto && D.auto.extra) || '').match(re) || []).forEach(c => set.add(c));
const chars = [...set];
async function get(ch, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(BASE + encodeURIComponent(ch) + '.json');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (!j.strokes || !j.medians) throw new Error('нет strokes/medians');
      return {strokes: j.strokes, medians: j.medians};
    } catch (e) { if (i === tries - 1) throw e; await new Promise(r => setTimeout(r, 400 * (i + 1))); }
  }
}
(async () => {
  const out = {}, bad = []; let i = 0;
  async function worker() { while (i < chars.length) { const ch = chars[i++]; try { out[ch] = await get(ch); } catch (e) { bad.push(ch + ' (' + e.message + ')'); } } }
  await Promise.all(Array.from({length: 6}, worker));
  const keys = chars.filter(c => out[c]);
  const body = keys.map(c => JSON.stringify(c) + ':' + JSON.stringify(out[c])).join(',\n');
  fs.writeFileSync(path.join(root, 'data-strokes.js'),
    '/* Порядок черт кандзи (Hanzi Writer / animCJK, Arphic PL + LGPL). Создано tools/make-strokes.js */\nwindow.KJ_STROKES = {\n' + body + '\n};\n');
  console.log('Готово: ' + keys.length + ' из ' + chars.length + ' знаков → data-strokes.js');
  if (bad.length) console.log('Не скачались:', bad.join(', '));
  process.exit(bad.length ? 1 : 0);
})();
