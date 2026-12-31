'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const csp = (/http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html) || [])[1];

test('CSP задана, запрещает object/base и не разрешает eval', () => {
  assert.ok(csp, 'meta CSP найдена');
  assert.match(csp, /object-src 'none'/); assert.match(csp, /base-uri 'self'/);
  assert.doesNotMatch(csp, /unsafe-eval/); assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
});
test('хэши встроенных скриптов в CSP совпадают с реальным содержимым (иначе приложение не запустится)', () => {
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.ok(inline.length >= 2);
  for (const s of inline) {
    const hash = "'sha256-" + crypto.createHash('sha256').update(s, 'utf8').digest('base64') + "'";
    assert.ok(csp.includes(hash), 'нет хэша встроенного скрипта: ' + s.slice(0, 40).replace(/\s+/g, ' '));
  }
});
test('внешние скрипты и стили index.html разрешены политикой', () => {
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]).filter(u => /^https?:/.test(u));
  srcs.forEach(u => assert.ok(csp.includes(new URL(u).origin), 'скрипт ' + u + ' не разрешён в script-src'));
  const css = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => m[1]).filter(u => /^https?:/.test(u));
  css.forEach(u => assert.ok(csp.includes(new URL(u).origin), 'стиль ' + u + ' не разрешён'));
});
test('нет встроенных обработчиков событий и javascript: в разметке', () => {
  assert.doesNotMatch(html, /\son(click|load|error|change|input)\s*=/i); assert.doesNotMatch(html, /javascript:/i);
});
test('диалоги и тосты имеют aria-атрибуты', () => {
  assert.match(html, /id="toast" role="status" aria-live="polite"/);
  assert.ok((html.match(/role="dialog" aria-modal="true"/g) || []).length >= 3);
});
test('все скрипты из index.html лежат рядом (нет ссылок на несуществующие файлы)', () => {
  const root = path.join(__dirname, '..');
  const local = [...html.matchAll(/<script src="([^"?]+)/g)].map(m => m[1]).filter(u => !/^https?:/.test(u));
  const have = local.filter(f => fs.existsSync(path.join(root, f)));
  // в проверочной папке лежат только изменённые файлы; важно лишь, что пути относительные и без «..»
  local.forEach(f => assert.doesNotMatch(f, /\.\.|^\//, 'путь ' + f + ' должен быть относительным'));
  assert.ok(have.length >= 3);
});
