/* kanji-world.js — единая органическая карта вкладки «Кандзи».

   Подключается после kanji.js. kanji.js передаёт контекст (X) с моделью локаций, прогрессом и листами; сам модуль ничего не пишет
   в хранилище, кроме state.kj.opened / state.kj.scr (через X.S()). Нет файла или ошибка — kanji.js рисует старую карту.

   Мир:
     • центры локаций лежат на извилистой «ленте» (зигзаг по двум рядам), форма каждой локации — ячейка Вороного,
       обрезанная неровным «берегом»; границы между соседями — одна общая рваная кривая, поэтому локации примыкают без щелей.
     • биом зависит от номера локации: пляж → деревня → чайные холмы → Хоккайдо → кварталы → многоэтажки → мегасити.
     • у каждого кружка-уровня своё жилище (набор зависит от биома), у «Итога» — ориентир биома.
     • закрытая локация закрыта облаком-SVG; локация «готова» — облако-canvas, которое стирается пальцем/мышью.
   Хранение стирания: kj.scr[id] = {p: % площади, m: битовая маска (base64), w, h, g: шаг сетки}. Старый формат (без w/h) сбрасывается. */
(function(){
'use strict';

var X = null, MV = null, CAM = {x: 0, y: 0, k: 0.5, init: false}, camRaf = 0, WORLD = null, CV = {}, SC = null, SPR = null;
var GRID = 10, NEED = 0.72, KMAX = 1.9, SEP = [340, 290], DISC = 880;

/* ---------- утилиты ---------- */
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); }
function clamp(x, a, b){ return Math.max(a, Math.min(b, x)); }
function hash(s){ var h = 2166136261, i; s = String(s); for (i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed){ var a = seed >>> 0; return function(){ a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function f1(n){ return Math.round(n * 10) / 10; }

/* ---------- геометрия ---------- */
/* Раскладка «материков» как на эскизе: группы локаций по 2 / 3 / 4 (дальше 3 и 4 по очереди) лежат рядом на одном острове,
   между островами — узкие проливы. Новые острова появляются дальше по спирали, когда открываются новые локации. */
var CH = 70, GSZ = [2, 3, 4], KINDS = ['forest', 'river', 'mountain'];
var TPL = {2: [[-0.7, 0.1], [0.7, -0.1]], 3: [[-0.7, 0.4], [0.65, 0.5], [0, -0.7]], 4: [[-0.72, -0.62], [0.72, -0.56], [-0.68, 0.66], [0.76, 0.62]]};
function gsize(k){ return k < 3 ? GSZ[k] : (k % 2 ? 4 : 3); }
function groupOf(i){ var k = 0, s = 0, m; for (;;){ m = gsize(k); if (i < s + m) return {k: k, j: i - s, m: m, s: s}; s += m; k++; } }
var GC = [[0, 0], [2300, -700], [1500, 1500]];
function gcenter(k){
  if (GC[k]) return GC[k];
  var j, a, th, R, c, ok, dmin;
  for (j = GC.length; j <= k; j++){       // новые материки: по спирали вокруг первых трёх, не ближе 2500 к уже стоящим
    for (a = 0; a < 60; a++){
      th = j * 2.399 + 0.6 + a * 0.35; R = 3000 + 450 * (j - 2) + a * 120;
      c = [1300 + Math.cos(th) * R, 300 + Math.sin(th) * R * 0.85]; ok = true;
      GC.forEach(function(q){ if (Math.hypot(q[0] - c[0], q[1] - c[1]) < 2500) ok = false; });
      if (ok) break;
    }
    GC[j] = c;
  }
  return GC[k];
}
function seedPt(i){
  var g = groupOf(i), c = gcenter(g.k), t = TPL[g.m][g.j], r = rng(hash('kws' + i)), S = 820;
  return [c[0] + t[0] * S + (r() - 0.5) * 150, c[1] + t[1] * S + (r() - 0.5) * 150];
}
function discPoly(c, i){
  var r = rng(hash('kwd' + i)), n = 44, a = [], k, th, rr, p1 = r() * 6.28, p2 = r() * 6.28;
  for (k = 0; k < n; k++){
    th = k / n * 6.2832; rr = DISC * (1 + 0.09 * Math.sin(3 * th + p1) + 0.05 * Math.sin(7 * th + p2) + (r() - 0.5) * 0.04);
    a.push([c[0] + Math.cos(th) * rr, c[1] + Math.sin(th) * rr]);
  }
  return a;
}
function clipHalf(poly, nx, ny, off){          // оставляем точки, где nx·x + ny·y ≤ off
  var out = [], n = poly.length, i, a, b, da, db, t;
  for (i = 0; i < n; i++){
    a = poly[i]; b = poly[(i + 1) % n]; da = nx * a[0] + ny * a[1] - off; db = nx * b[0] + ny * b[1] - off;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)){ t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
function cellPoly(i, pts){
  var c = pts[i], poly = discPoly(c, i), j, d, m;
  for (j = 0; j < pts.length; j++){
    if (j === i) continue;
    d = [pts[j][0] - c[0], pts[j][1] - c[1]]; m = [(pts[j][0] + c[0]) / 2, (pts[j][1] + c[1]) / 2];
    if (Math.hypot(d[0], d[1]) > DISC * 2.2) continue;
    poly = clipHalf(poly, d[0], d[1], d[0] * m[0] + d[1] * m[1] - (groupOf(j).k !== groupOf(i).k ? CH * Math.hypot(d[0], d[1]) : 0));
    if (poly.length < 3) break;
  }
  return poly;
}
// Смещение вдоль общей биссектрисы зависит только от абсолютной позиции s и ключа пары → у обоих соседей кривая одна и та же.
function wobble(key, s){
  var r = rng(hash(key)), p1 = r() * 6.28, p2 = r() * 6.28, p3 = r() * 6.28;
  return 26 * Math.sin(s / 63 + p1) + 13 * Math.sin(s / 27 + p2) + 6 * Math.sin(s / 11 + p3);
}
function jag(key, k){ return (rng(hash(key + '|' + k))() - 0.5) * 9; }
function edgePts(a, b, key, shared){            // точки от a к b (без a, с b)
  var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), out = [], STEP = 20, ux, uy, nx, ny, s0, s1, s, k, t, tp, off, T = 80;
  if (L < 1) return [b];
  ux = dx / L; uy = dy / L; nx = -uy; ny = ux;
  if (shared){
    // нормаль и абсолютная координата s фиксируются по направлению ключа (ключ = "i-j" с i<j; направление линии от меньшего индекса)
    var sg = shared.sign;
    s0 = (a[0] * ux + a[1] * uy); s1 = (b[0] * ux + b[1] * uy);
    var first = Math.ceil(Math.min(s0, s1) / STEP), last = Math.floor(Math.max(s0, s1) / STEP), arr = [];
    for (k = first; k <= last; k++) arr.push(k * STEP);
    if (s1 < s0) arr.reverse();
    arr.forEach(function(sv){
      var da = Math.abs(sv - s0), db = Math.abs(s1 - sv); if (da < 6 || db < 6) return;
      tp = Math.min(1, da / T, db / T); tp = tp * tp * (3 - 2 * tp);
      off = (wobble(key, sv * sg) + jag(key, Math.round(sv * sg))) * tp * sg;
      out.push([a[0] + ux * (sv - s0) + nx * off, a[1] + uy * (sv - s0) + ny * off]);
    });
  } else {
    var n = Math.max(1, Math.round(L / STEP)), r = rng(hash(key));
    var big = L > 140; for (k = 1; k < n; k++){ t = k / n; tp = Math.min(1, Math.min(t, 1 - t) * L / 90); tp = tp * tp * (3 - 2 * tp); off = (r() - 0.5) * 10 + (big ? wobble(key, t * L) * 0.8 * tp : 0); out.push([a[0] + dx * t + nx * off, a[1] + dy * t + ny * off]); }
  }
  out.push(b); return out;
}
function buildCell(i, pts){
  var poly = cellPoly(i, pts), n = poly.length, c = pts[i], pa = [], k, a, b, mid, best, bd, j, d, key, shared, dd;
  var path = [poly[0]];
  for (k = 0; k < n; k++){
    a = poly[k]; b = poly[(k + 1) % n]; mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; best = -1; bd = 1e9;
    for (j = 0; j < pts.length; j++){
      if (j === i) continue;
      d = [pts[j][0] - c[0], pts[j][1] - c[1]]; dd = Math.abs(d[0] * (mid[0] - (pts[j][0] + c[0]) / 2) + d[1] * (mid[1] - (pts[j][1] + c[1]) / 2)) / (Math.hypot(d[0], d[1]) || 1);
      if (dd < bd){ bd = dd; best = j; }
    }
    if (bd < 0.5){
      key = Math.min(i, best) + '-' + Math.max(i, best);
      // направление линии фиксируем «от меньшего индекса к большему» через знак
      var sgn = ((pts[best][0] - c[0]) * (a[1] - b[1]) + (pts[best][1] - c[1]) * (b[0] - a[0])) >= 0 ? 1 : -1;
      var ln = [a[0], a[1]], ux = b[0] - a[0], uy = b[1] - a[1], Ln = Math.hypot(ux, uy) || 1;
      // для общих ребер нужна единая ориентация нормали: берём направление, у которого ux>0 (или uy>0 при ux≈0)
      var flip = (ux < -1e-9 || (Math.abs(ux) <= 1e-9 && uy < 0)) ? -1 : 1;
      shared = {sign: flip};
      pa = pa.concat(edgePts(a, b, key, shared));
    } else pa = pa.concat(edgePts(a, b, 'c' + i + '_' + k, null));
  }
  return {poly: poly, pts: pa};
}
function pathOf(pts){ return 'M' + pts.map(function(p){ return f1(p[0]) + ' ' + f1(p[1]); }).join('L') + 'Z'; }
function bboxOf(pts){ var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; pts.forEach(function(p){ x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }); return {x: x0, y: y0, w: x1 - x0, h: y1 - y0}; }
function inPoly(pts, x, y){ var c = false, i, j; for (i = 0, j = pts.length - 1; i < pts.length; j = i++){ if (((pts[i][1] > y) !== (pts[j][1] > y)) && (x < (pts[j][0] - pts[i][0]) * (y - pts[i][1]) / (pts[j][1] - pts[i][1]) + pts[i][0])) c = !c; } return c; }
function distEdge(poly, x, y){
  var d = 1e18, i, a, b, dx, dy, t, L, px, py, e, n = poly.length;
  for (i = 0; i < n; i++){
    a = poly[i]; b = poly[i + 1 === n ? 0 : i + 1]; dx = b[0] - a[0]; dy = b[1] - a[1]; L = dx * dx + dy * dy || 1;
    t = ((x - a[0]) * dx + (y - a[1]) * dy) / L; t = t < 0 ? 0 : (t > 1 ? 1 : t);
    px = x - a[0] - dx * t; py = y - a[1] - dy * t; e = px * px + py * py; if (e < d) d = e;
  }
  return Math.sqrt(d);
}
// Узлы-уровни: змейка по внутренним точкам ячейки (не ближе margin к краю)
function polyArea(poly){ var a = 0, i, j; for (i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]); return Math.abs(a / 2); }
function bez(a, b, c, d, u){ var v = 1 - u; return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d; }
function curveSamples(pts, step){          // точки вдоль той же кривой Catmull-Rom, что рисует smoothPath
  var out = [], i, p0, p1, p2, p3, c1x, c1y, c2x, c2y, L, n, t, u;
  if (pts.length === 1) return [{x: pts[0].x, y: pts[0].y}];
  for (i = 0; i < pts.length - 1; i++){
    p0 = pts[Math.max(0, i - 1)]; p1 = pts[i]; p2 = pts[i + 1]; p3 = pts[Math.min(pts.length - 1, i + 2)];
    c1x = p1.x + (p2.x - p0.x) / 6; c1y = p1.y + (p2.y - p0.y) / 6; c2x = p2.x - (p3.x - p1.x) / 6; c2y = p2.y - (p3.y - p1.y) / 6;
    L = Math.hypot(p2.x - p1.x, p2.y - p1.y); n = Math.max(2, Math.ceil(L / step));
    for (t = 0; t < n; t++){ u = t / n; out.push({x: bez(p1.x, c1x, c2x, p2.x, u), y: bez(p1.y, c1y, c2y, p2.y, u)}); }
  }
  out.push({x: pts[pts.length - 1].x, y: pts[pts.length - 1].y});
  return out;
}
function nearAny(A, x, y, d){ var j; for (j = 0; j < A.length; j++) if (Math.hypot(x - A[j].x, y - A[j].y) < d) return true; return false; }
/* препятствия на земле локации: река и горы — уровни и дома не должны на них стоять */
function obstacles(cell){
  var g = groupOf(cell.i), kind = KINDS[g.k % 3], out = [], bb = cell.bb, r, i, x, y, k, R;
  if (kind === 'river'){
    R = riverLines(g.k);
    curveSamples(R.main, 55).concat(curveSamples(R.br, 55)).forEach(function(p){
      if (p.x > bb.x - 160 && p.x < bb.x + bb.w + 160 && p.y > bb.y - 160 && p.y < bb.y + bb.h + 160) out.push({x: p.x, y: p.y, r: 84});
    });
  } else if (kind === 'mountain'){
    r = rng(hash('ex' + cell.i));
    for (i = 0; i < 2; i++){ x = bb.x + (0.15 + r() * 0.7) * bb.w; y = bb.y + (0.3 + r() * 0.6) * bb.h; k = 1.2 + r() * 0.7; out.push({x: x, y: y - 40 * k, r: 100 * k + 30}); }
  }
  return out;
}
function placeNodes(cell, n){
  // Уровни идут плавной тропой: сначала «блуждание» по суше, затем упругая релаксация — ровные интервалы, мягкие повороты,
  // обход реки/гор и берега; тропа продолжает путь от предыдущей локации.
  var GR = 26, bb = cell.bb, obst = obstacles(cell), margin = 118, S = [], x, y, tries = 0, best = null, bestScore = -1e9, att;
  // сетка 20 px: расстояние до берега и до препятствий считаем один раз — дальше проверка «свободно ли» мгновенная
  var gw = Math.ceil(bb.w / GR) + 2, gh = Math.ceil(bb.h / GR) + 2, ED = new Float32Array(gw * gh), OD = new Float32Array(gw * gh), useObst = true, gxi, gyi, gq, gpx, gpy, od, oj;
  for (gyi = 0; gyi < gh; gyi++) for (gxi = 0; gxi < gw; gxi++){
    gq = gyi * gw + gxi; gpx = bb.x + gxi * GR; gpy = bb.y + gyi * GR;
    ED[gq] = inPoly(cell.poly, gpx, gpy) ? distEdge(cell.poly, gpx, gpy) : -1;
    od = 1e9; for (oj = 0; oj < obst.length; oj++) od = Math.min(od, Math.sqrt((gpx - obst[oj].x) * (gpx - obst[oj].x) + (gpy - obst[oj].y) * (gpy - obst[oj].y)) - obst[oj].r);
    OD[gq] = od;
  }
  function gidx(px, py){ var ax = Math.round((px - bb.x) / GR), ay = Math.round((py - bb.y) / GR); return (ax < 0 || ay < 0 || ax >= gw || ay >= gh) ? -1 : ay * gw + ax; }
  function edgeD(px, py){ var q = gidx(px, py); return q < 0 ? -1 : ED[q]; }
  function free(px, py, m, ign){ var q = gidx(px, py); return q >= 0 && ED[q] >= m && (ign || !useObst || OD[q] >= 0); }
  while (tries++ < 5){
    S = []; for (x = bb.x; x <= bb.x + bb.w; x += GR) for (y = bb.y; y <= bb.y + bb.h; y += GR) if (free(x, y, margin)) S.push([x, y]);
    if (S.length >= n * 25) break; margin -= 14;
  }
  if (S.length < n * 6){ useObst = false; margin = 90; S = []; for (x = bb.x; x <= bb.x + bb.w; x += GR) for (y = bb.y; y <= bb.y + bb.h; y += GR) if (free(x, y, margin, true)) S.push([x, y]); }
  if (!S.length) S = [[cell.c[0], cell.c[1]]];
  var minY = Math.min.apply(null, S.map(function(p){ return p[1]; })), lab = S.filter(function(p){ return p[1] === minY; })[0];
  cell.lab = [lab[0], lab[1] - 6];
  var yMin = S.filter(function(p){ return p[1] >= minY + 220; }).length >= n * 8 ? minY + 220 : minY;
  var spc = clamp(Math.sqrt(S.length * GR * GR / Math.max(n, 1)) * 1.22, 195, 275);
  var ent = cell.i > 0 ? seedPt(cell.i - 1) : [bb.x, bb.y + bb.h], st = S[0], bd = 1e18;
  S.forEach(function(q){ if (q[1] < yMin) return; var dd = Math.sqrt((q[0] - ent[0]) * (q[0] - ent[0]) + (q[1] - ent[1]) * (q[1] - ent[1])); if (dd < bd){ bd = dd; st = q; } });
  function nearestS(px, py){ var j, d, bdd = 1e18, bp = S[0]; for (j = 0; j < S.length; j++){ d = (S[j][0] - px) * (S[j][0] - px) + (S[j][1] - py) * (S[j][1] - py); if (d < bdd && S[j][1] >= yMin - 1){ bdd = d; bp = S[j]; } } return bp; }
  function walk(r){
    var out = [st.slice()], k, dir = Math.atan2(cell.c[1] - st[1], cell.c[0] - st[0]), cur, bp, bs, t, ang, d, p, sc, md, j, sp, pass;
    for (k = 1; k < n; k++){
      cur = out[out.length - 1]; bp = null; bs = -1e9; sp = spc;
      for (pass = 0; pass < 4 && !bp; pass++){
        for (t = 0; t < 40; t++){
          ang = dir + (r() - 0.5) * 1.9; d = sp * (0.95 + r() * 0.25); p = [cur[0] + Math.cos(ang) * d, cur[1] + Math.sin(ang) * d];
          if (p[1] < yMin || !free(p[0], p[1], margin * 0.92)) continue;
          md = 1e9; for (j = 0; j < out.length - 1; j++) md = Math.min(md, Math.sqrt((p[0] - out[j][0]) * (p[0] - out[j][0]) + (p[1] - out[j][1]) * (p[1] - out[j][1])));
          if (md < sp * 0.78) continue;
          sc = Math.min(md, sp * 2.4) + r() * sp * 0.35; if (sc > bs){ bs = sc; bp = p; }
        }
        sp *= 0.9;
      }
      if (!bp){ bp = nearestS(cur[0] + Math.cos(dir) * spc, cur[1] + Math.sin(dir) * spc); }
      ang = Math.atan2(bp[1] - cur[1], bp[0] - cur[0]); d = Math.atan2(cell.c[1] - bp[1], cell.c[0] - bp[0]);
      dir = Math.atan2(Math.sin(ang) * 0.8 + Math.sin(d) * 0.2, Math.cos(ang) * 0.8 + Math.cos(d) * 0.2);
      out.push(bp);
    }
    return out;
  }
  function relax(P){
    var it, i, j, f, dx, dy, len, k, d, R, o, nx, ny, nb, cnt = P.length, Q;
    for (it = 0; it < 55; it++){
      Q = [];
      for (i = 0; i < cnt; i++){
        f = [0, 0];
        if (i > 0 && i < cnt - 1){ f[0] += ((P[i - 1][0] + P[i + 1][0]) / 2 - P[i][0]) * 0.16; f[1] += ((P[i - 1][1] + P[i + 1][1]) / 2 - P[i][1]) * 0.16; }
        [i - 1, i + 1].forEach(function(q){ if (q < 0 || q >= cnt) return; dx = P[q][0] - P[i][0]; dy = P[q][1] - P[i][1]; len = Math.sqrt((dx) * (dx) + (dy) * (dy)) || 1; k = (len - spc) * 0.3 / len; f[0] += dx * k; f[1] += dy * k; });
        for (j = 0; j < cnt; j++){
          if (Math.abs(i - j) < 2) continue; dx = P[j][0] - P[i][0]; dy = P[j][1] - P[i][1]; d = Math.sqrt((dx) * (dx) + (dy) * (dy)) || 1; R = spc * 0.92;
          if (d < R){ k = (R - d) * 0.42 / d; f[0] -= dx * k; f[1] -= dy * k; }
        }
        for (j = 0; useObst && j < obst.length; j++){
          o = obst[j]; dx = P[i][0] - o.x; if (dx > o.r + 30 || dx < -o.r - 30) continue; dy = P[i][1] - o.y; d = Math.sqrt((dx) * (dx) + (dy) * (dy)) || 1;
          if (d < o.r + 30){ k = (o.r + 30 - d) * 0.35 / d; f[0] += dx * k; f[1] += dy * k; }
        }
        if (i === 0){ f[0] += (st[0] - P[i][0]) * 0.05; f[1] += (st[1] - P[i][1]) * 0.05; }
        if (edgeD(P[i][0], P[i][1]) < margin + 40){ dx = cell.c[0] - P[i][0]; dy = cell.c[1] - P[i][1]; d = Math.sqrt((dx) * (dx) + (dy) * (dy)) || 1; f[0] += dx / d * 5; f[1] += dy / d * 5; }
        nx = P[i][0] + f[0]; ny = Math.max(yMin, P[i][1] + f[1]);
        if (!free(nx, ny, margin * 0.92)){
          nx = P[i][0] + f[0] * 0.35; ny = Math.max(yMin, P[i][1] + f[1] * 0.35);
          if (!free(nx, ny, margin * 0.92)){ nx = P[i][0]; ny = P[i][1]; }
        }
        Q.push([nx, ny]);
      }
      P = Q;
    }
    return P;
  }
  function score(P){
    var md = 1e9, mt = 0, i, j, a1, a2, t;
    for (i = 0; i < P.length; i++) for (j = i + 1; j < P.length; j++) md = Math.min(md, Math.sqrt((P[i][0] - P[j][0]) * (P[i][0] - P[j][0]) + (P[i][1] - P[j][1]) * (P[i][1] - P[j][1])));
    for (i = 1; i < P.length - 1; i++){ a1 = Math.atan2(P[i][1] - P[i - 1][1], P[i][0] - P[i - 1][0]); a2 = Math.atan2(P[i + 1][1] - P[i][1], P[i + 1][0] - P[i][0]); t = Math.abs(a2 - a1); if (t > Math.PI) t = 2 * Math.PI - t; mt = Math.max(mt, t); }
    var cr = 0, a, b2, c, e;
    function cw(p, q, r2){ return (q[0] - p[0]) * (r2[1] - p[1]) - (q[1] - p[1]) * (r2[0] - p[0]); }
    for (i = 1; i < P.length; i++) for (j = i + 2; j < P.length; j++){ a = P[i - 1]; b2 = P[i]; c = P[j - 1]; e = P[j]; if (cw(a, b2, c) * cw(a, b2, e) < 0 && cw(c, e, a) * cw(c, e, b2) < 0) cr++; }
    return {sc: (n > 1 ? md : spc) - mt * 70 - cr * 400, md: md, mt: mt, cr: cr};
  }
  function minPair(P){ var md = 1e9, i, j; for (i = 0; i < P.length; i++) for (j = i + 1; j < P.length; j++) md = Math.min(md, Math.sqrt((P[i][0] - P[j][0]) * (P[i][0] - P[j][0]) + (P[i][1] - P[j][1]) * (P[i][1] - P[j][1]))); return md; }
  var round, good = false;
  for (round = 0; round < 3 && !good; round++){  // если земли не хватает — слегка уменьшаем интервал и пробуем снова
    for (att = 0; att < 6 && !good; att++){
      var P = relax(walk(rng(hash('pn' + cell.i + '|' + round + '|' + att)))), q = score(P);
      if (q.sc > bestScore){ bestScore = q.sc; best = P; }
      good = n < 2 || (q.cr === 0 && q.md >= spc * 0.72 && q.mt < 1.6);   // хороший вариант найден — дальше не ищем (быстрее на слабых устройствах)
    }
    if (!good && (n < 2 || minPair(best) >= spc * 0.85)) break;
    if (!good) spc *= 0.9;
  }
  return best.map(function(p){ return [Math.round(p[0]), Math.round(p[1])]; });
}
function world(n){
  if (WORLD && WORLD.n === n) return WORLD;
  var pts = [], i, cells = [], x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (i = 0; i < n; i++) pts.push(seedPt(i));
  for (i = 0; i < n; i++){
    var bc = buildCell(i, pts), bb = bboxOf(bc.pts);
    cells.push({i: i, c: pts[i], poly: bc.poly, pts: bc.pts, d: pathOf(bc.pts), bb: bb});
    x0 = Math.min(x0, bb.x); y0 = Math.min(y0, bb.y); x1 = Math.max(x1, bb.x + bb.w); y1 = Math.max(y1, bb.y + bb.h);
  }
  WORLD = {n: n, cells: cells, b: {x0: x0 - 80, y0: y0 - 80, x1: x1 + 80, y1: y1 + 80}, nodes: {}};
  return WORLD;
}
// раскладка считается один раз и запоминается на устройстве (localStorage): при следующих запусках карта строится мгновенно
function nodesOf(cell, cnt){
  var W = WORLD;
  if (!W.nodes[cell.i] || W.nodes[cell.i].length !== cnt){
    var ck = 'kwn6.' + cell.i + '.' + cnt + '.' + Math.round(cell.bb.x) + '.' + Math.round(cell.bb.y) + '.' + Math.round(cell.bb.w), hit = null;
    try { hit = JSON.parse(localStorage.getItem(ck) || 'null'); } catch (e) {}
    if (hit && hit.n && hit.n.length === cnt && hit.lab && hit.lab.length === 2){ W.nodes[cell.i] = hit.n; cell.lab = hit.lab; }
    else {
      W.nodes[cell.i] = placeNodes(cell, cnt);
      try { localStorage.setItem(ck, JSON.stringify({n: W.nodes[cell.i], lab: cell.lab})); } catch (e) {}
    }
  }
  return W.nodes[cell.i];
}

/* ---------- биомы ---------- */
var BIOMES = [
  {id: 'beach',   name: 'Море и пляж',    a: '#f6e3a4', b: '#e8c176', edge: '#bd8f45', wall: ['#fff6e0', '#ffd9a0', '#bfe6f0', '#f8c9c0'], roof: ['#3f8fb8', '#c8553d', '#e9b949']},
  {id: 'village', name: 'Деревня',        a: '#b7dc7c', b: '#79b351', edge: '#4d8a3a', wall: ['#e9d3a8', '#d8b98a', '#f1e6cf'], roof: ['#8a6a3c', '#a58a52', '#6b4f2c']},
  {id: 'tea',     name: 'Чайные холмы',   a: '#9fd08a', b: '#4f9b62', edge: '#2f7448', wall: ['#f3ead7', '#e2d3b4', '#efe0c8'], roof: ['#3b4a5a', '#52606e', '#2f3b49']},
  {id: 'north',   name: 'Север, Хоккайдо', a: '#eef5fc', b: '#bcd4ea', edge: '#7ea2c6', wall: ['#a9744a', '#8d5a36', '#c49266'], roof: ['#f8fbff', '#e6f0fa', '#dfeaf6']},
  {id: 'town',    name: 'Жилые кварталы', a: '#dedacd', b: '#b9b3a2', edge: '#8c8672', wall: ['#f3efe6', '#e6c9b0', '#cfdbe8', '#e9d9a8'], roof: ['#b5533f', '#4a6a8f', '#6f7a52']},
  {id: 'apts',    name: 'Многоэтажки',    a: '#c4cde0', b: '#8f9ab8', edge: '#5d6a8d', wall: ['#e8e4dc', '#d9dfea', '#efe0cf'], roof: ['#7b869f', '#a2aabd']},
  {id: 'mega',    name: 'Мегасити',       a: '#646d92', b: '#343c62', edge: '#1d2342', wall: ['#2d3558', '#3d4770', '#242b4a'], roof: ['#8fb4ff', '#ffd45e', '#ff8fb3']}
];
function biomeOf(i, n){ return BIOMES[Math.min(BIOMES.length - 1, Math.floor(i * BIOMES.length / Math.max(n, BIOMES.length)))]; }

/* ---------- жилища: локальные координаты, центр кружка = (0,0), земля на y = 24 ---------- */
function rc(x, y, w, h, f, ex){ return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + f + '"' + (ex || '') + '/>'; }
function pa(d, f, ex){ return '<path d="' + d + '" fill="' + f + '"' + (ex || '') + '/>'; }
function ci(x, y, r, f){ return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + f + '"/>'; }
function win(x, y, w, h, on){ return rc(x, y, w, h, on ? '#ffe9a0' : '#7fa6c9', ' rx="1.5"'); }
function pick(a, r){ return a[Math.floor(r() * a.length)]; }
function tree(x, y, s, c){ return rc(x - 2 * s, y - 8 * s, 4 * s, 9 * s, '#6b4a2a') + ci(x, y - 14 * s, 9 * s, c || '#3f8f4a'); }
function palm(x, y){ return pa('M' + x + ' ' + y + 'Q' + (x + 4) + ' ' + (y - 20) + ' ' + (x + 2) + ' ' + (y - 36), 'none', ' stroke="#8a6232" stroke-width="3"') + pa('M' + (x + 2) + ' ' + (y - 36) + 'q-18 -4 -24 8 q12 -6 24 -2 q18 -8 26 4 q-10 -10 -26 -10z', '#2f9a5a'); }
var DW = {
  beach: [
    function(p){ return rc(-34, -6, 68, 30, p.wall) + pa('M-44 -4L0 -50L44 -4Z', '#d6b25e') + pa('M-30 -4L0 -36L30 -4Z', '#e6c673', ' opacity=".7"') + rc(-8, 8, 16, 16, '#8a5a34') + palm(48, 24); },
    function(p){ return rc(-38, -16, 76, 40, p.wall) + pa('M-44 -16L0 -42L44 -16Z', p.roof) + win(-28, -6, 14, 12) + win(14, -6, 14, 12) + rc(-7, 4, 14, 20, '#4a8fb8') + rc(-40, 20, 80, 4, '#cdb48a'); },
    function(p){ return rc(-26, -40, 6, 64, '#a07844') + rc(20, -40, 6, 64, '#a07844') + rc(-30, -50, 60, 14, p.wall) + pa('M-36 -50L0 -70L36 -50Z', '#e0553d') + rc(-30, -44, 60, 4, '#fff') + rc(-24, -20, 48, 4, '#a07844'); },
    function(p){ return pa('M-40 24L-20 -24L30 -8L30 24Z', '#b99a67') + pa('M-20 -24L40 -16L30 -8Z', '#8a6a3c') + '<path d="M-6 -30Q10 -62 38 -34Z" fill="#e8593d"/>' + rc(8, -34, 2, 56, '#6b4a2a'); }
  ],
  village: [
    function(p){ return rc(-38, -8, 76, 32, p.wall) + pa('M-50 -6L-22 -46L22 -46L50 -6Z', p.roof) + pa('M-40 -6L-18 -38L18 -38L40 -6Z', '#c8a867', ' opacity=".5"') + rc(-9, 4, 18, 20, '#6b4a2a') + win(-30, 2, 12, 10) + win(18, 2, 12, 10); },
    function(p){ return rc(-34, -14, 68, 38, '#c4543f') + pa('M-38 -14L0 -44L38 -14Z', '#8f3a2c') + rc(-12, 2, 24, 22, '#f6efe0') + pa('M-12 2L12 24M12 2L-12 24', 'none', ' stroke="#c4543f" stroke-width="2"') + ci(0, -22, 4, '#f6efe0'); },
    function(p){ return rc(-30, -4, 60, 28, p.wall) + pa('M-48 -4Q-30 -10 -22 -30L22 -30Q30 -10 48 -4Z', p.roof) + rc(-6, 6, 12, 18, '#6b4a2a') + rc(34, -2, 3, 26, '#6b4a2a') + ci(36, 4, 5, '#e0553d'); },
    function(p){ return rc(-24, -2, 48, 26, p.wall) + pa('M-32 -2L0 -30L32 -2Z', p.roof) + rc(-6, 8, 12, 16, '#6b4a2a') + tree(40, 24, 1); }
  ],
  tea: [
    function(p){ return rc(-28, -4, 56, 28, p.wall) + pa('M-48 -2Q-30 -4 -24 -26Q0 -34 24 -26Q30 -4 48 -2Z', p.roof) + rc(-10, 6, 20, 18, '#a9824f') + rc(-28, -4, 56, 3, '#8a6a3c') + ci(-40, 20, 5, '#c9c4b4'); },
    function(p){ var s = ''; [0, 1, 2].forEach(function(t){ var y = 14 - t * 24, w = 34 - t * 7; s += rc(-w + 6, y - 14, w * 2 - 12, 14, p.wall) + pa('M' + (-w - 8) + ' ' + (y - 12) + 'Q' + (-w + 2) + ' ' + (y - 16) + ' 0 ' + (y - 26) + 'Q' + (w - 2) + ' ' + (y - 16) + ' ' + (w + 8) + ' ' + (y - 12) + 'Z', p.roof); }); return s + rc(-12, 8, 24, 16, '#8a6a3c'); },
    function(p){ return rc(-46, -6, 92, 30, p.wall) + pa('M-54 -4L-36 -26L36 -26L54 -4Z', p.roof) + win(-36, 2, 12, 14) + win(-12, 2, 12, 14) + win(12, 2, 12, 14) + win(36 - 12, 2, 8, 14); },
    function(p){ return rc(-12, 0, 24, 24, '#c9c4b4') + rc(-18, -8, 36, 8, '#b1ab9b') + pa('M-24 -8Q0 -34 24 -8Z', '#7a8a7a') + ci(0, -34, 4, '#e0553d') + tree(-40, 24, 1.1, '#e8809f') + tree(40, 24, 1.1, '#3f8f4a'); }
  ],
  north: [
    function(p){ return rc(-34, -8, 68, 32, p.wall, ' stroke="#5e3b20" stroke-width="1"') + '<g stroke="#5e3b20" stroke-width="1">' + [0, 8, 16].map(function(y){ return '<line x1="-34" y1="' + y + '" x2="34" y2="' + y + '"/>'; }).join('') + '</g>' + pa('M-42 -6L0 -44L42 -6L34 -6L0 -34L-34 -6Z', '#f8fbff', ' stroke="#9fb8d2"') + rc(18, -44, 8, 18, '#6b4a2a') + rc(-8, 6, 16, 18, '#4a2f1a') + ci(22, -52, 5, 'rgba(255,255,255,.7)'); },
    function(p){ return pa('M-40 24L0 -52L40 24Z', p.wall) + pa('M-20 -12L0 -52L20 -12Q0 -20 -20 -12Z', '#f8fbff') + rc(-8, 6, 16, 18, '#3a2a1a') + win(-4, -10, 8, 8, true); },
    function(p){ return rc(-42, -10, 40, 34, '#b53f35') + pa('M-46 -10L-22 -34L2 -10Z', '#f2f6fa') + rc(8, -34, 22, 58, '#cfd6de') + pa('M8 -34Q19 -48 30 -34Z', '#8a96a6') + rc(-30, 6, 16, 18, '#f6efe0'); },
    function(p){ return rc(-44, -6, 88, 30, p.wall) + pa('M-50 -4L-30 -30L30 -30L50 -4Z', '#f8fbff', ' stroke="#9fb8d2"') + win(-34, 2, 12, 12, true) + win(-10, 2, 12, 12, true) + win(14, 2, 12, 12, true) + tree(-54, 24, 1, '#2f6a4a'); }
  ],
  town: [
    function(p){ return rc(-30, -18, 60, 42, p.wall) + pa('M-38 -18L0 -46L38 -18Z', p.roof) + win(-22, -10, 12, 12) + win(10, -10, 12, 12) + win(-22, 6, 12, 12) + rc(6, 6, 14, 18, '#7a5a3a'); },
    function(p){ return rc(-20, -30, 40, 54, p.wall) + pa('M-26 -30L0 -46L26 -30Z', p.roof) + '<g stroke="#8a6a3c" stroke-width="1.5">' + [-12, -4, 4, 12].map(function(x){ return '<line x1="' + x + '" y1="-20" x2="' + x + '" y2="-2"/>'; }).join('') + '</g>' + rc(-8, 6, 16, 18, '#6b4a2a'); },
    function(p){ return rc(-38, -22, 76, 46, p.wall) + rc(-42, -26, 84, 6, '#8d99ad') + pa('M-38 -2L-30 -14L30 -14L38 -2Z', p.roof) + win(-30, 4, 16, 12) + rc(-4, 4, 18, 20, '#6a8fb5'); },
    function(p){ return rc(-34, -10, 68, 34, p.wall) + pa('M-42 -10L-18 -34L18 -34L42 -10Z', p.roof) + rc(-8, 4, 16, 20, '#6b4a2a') + win(-28, 0, 12, 12) + win(16, 0, 12, 12) + tree(46, 24, 1, '#5aa04a'); }
  ],
  apts: [
    function(p){ var s = rc(-30, -50, 60, 74, p.wall); [0, 1, 2, 3, 4].forEach(function(r){ [0, 1, 2].forEach(function(c){ s += win(-24 + c * 18, -44 + r * 13, 10, 8, (r + c) % 3 === 0); }); }); return s + rc(-30, -54, 60, 5, p.roof); },
    function(p){ var s = rc(-22, -80, 44, 104, p.wall); [0, 1, 2, 3, 4, 5, 6].forEach(function(r){ [0, 1].forEach(function(c){ s += win(-16 + c * 20, -74 + r * 14, 10, 8, (r * 2 + c) % 4 === 1); }); }); return s + rc(-22, -84, 44, 5, p.roof); },
    function(p){ var s = rc(-34, -36, 68, 60, p.wall) + rc(-24, -52, 48, 16, '#cfc8bb'); [0, 1, 2].forEach(function(r){ [0, 1, 2, 3].forEach(function(c){ s += win(-28 + c * 15, -30 + r * 16, 9, 9, (r + c) % 3 === 2) + rc(-28 + c * 15, -19 + r * 16, 9, 2, '#8a93a6'); }); }); return s; }
  ],
  mega: [
    function(p){ var s = rc(-20, -86, 40, 110, p.wall, ' stroke="#8fb4ff" stroke-width="1"') + rc(-1, -104, 2, 18, '#9ab') + ci(0, -105, 3, '#ff6b6b'); var r = rng(hash(p.seed)); [0, 1, 2, 3, 4, 5, 6, 7].forEach(function(k){ [0, 1, 2].forEach(function(c){ if (r() > 0.4) s += rc(-15 + c * 11, -80 + k * 13, 6, 7, pick(p.roof, r)); }); }); return s; },
    function(p){ var s = rc(-34, -60, 28, 84, p.wall, ' stroke="#8fb4ff" stroke-width="1"') + rc(6, -80, 28, 104, p.wall, ' stroke="#8fb4ff" stroke-width="1"'), r = rng(hash(p.seed)); [0, 1, 2, 3, 4, 5].forEach(function(k){ [0, 1].forEach(function(c){ if (r() > 0.35) s += rc(-29 + c * 12, -54 + k * 13, 6, 7, pick(p.roof, r)); if (r() > 0.35) s += rc(11 + c * 12, -74 + k * 14, 6, 7, pick(p.roof, r)); }); }); return s; },
    function(p){ var s = rc(-30, -30, 60, 54, p.wall) + rc(-22, -52, 44, 22, p.wall) + rc(-14, -70, 28, 18, p.wall) + rc(-1, -86, 2, 16, '#9ab'), r = rng(hash(p.seed)); [0, 1, 2].forEach(function(k){ [0, 1, 2, 3].forEach(function(c){ if (r() > 0.3) s += rc(-25 + c * 13, -24 + k * 16, 7, 8, pick(p.roof, r)); }); }); return s; },
    function(p){ return pa('M-6 24L0 -92L6 24Z', '#c8d4ff') + rc(-14, -50, 28, 8, '#8fb4ff') + rc(-22, -20, 44, 8, '#8fb4ff') + ci(0, -96, 4, '#ff6b6b') + rc(-18, 14, 36, 10, p.wall); }
  ]
};
var LM = {   // ориентиры для уровня «Итог»
  beach: function(p){ return pa('M-14 24L-8 -64L8 -64L14 24Z', '#f6f1e6') + rc(-10, -42, 20, 8, '#e0553d') + rc(-10, -22, 20, 8, '#e0553d') + rc(-12, -78, 24, 14, '#ffd45e', ' rx="3"') + pa('M-14 -78L0 -92L14 -78Z', '#3f8fb8'); },
  village: function(p){ return rc(-30, -12, 60, 36, '#f1e6cf') + pa('M-48 -10Q-30 -14 -24 -36L24 -36Q30 -14 48 -10Z', '#b53f35') + rc(-4, -2, 8, 26, '#6b4a2a') + rc(-60, -2, 5, 26, '#e0553d') + rc(55, -2, 5, 26, '#e0553d') + rc(-62, -2, 124, 4, '#e0553d'); },
  tea: function(p){ var s = ''; [0, 1, 2, 3, 4].forEach(function(t){ var y = 20 - t * 20, w = 36 - t * 6; s += rc(-w + 8, y - 12, w * 2 - 16, 12, '#f3ead7') + pa('M' + (-w - 6) + ' ' + (y - 10) + 'Q' + (-w + 4) + ' ' + (y - 14) + ' 0 ' + (y - 24) + 'Q' + (w - 4) + ' ' + (y - 14) + ' ' + (w + 6) + ' ' + (y - 10) + 'Z', '#3b4a5a'); }); return s; },
  north: function(p){ return rc(-50, -16, 100, 40, '#8d5a36') + pa('M-58 -14L-36 -50L36 -50L58 -14Z', '#f8fbff', ' stroke="#9fb8d2"') + rc(24, -64, 10, 20, '#6b4a2a') + win(-40, -6, 14, 14, true) + win(-16, -6, 14, 14, true) + win(8, -6, 14, 14, true) + tree(-64, 24, 1.3, '#2f6a4a'); },
  town: function(p){ return rc(-46, -34, 92, 58, '#f0ece0') + rc(-14, -56, 28, 22, '#f0ece0') + pa('M-18 -56L0 -74L18 -56Z', '#b5533f') + ci(0, -42, 6, '#ffd45e') + win(-38, -24, 12, 12) + win(-14, -24, 12, 12) + win(14, -24, 12, 12) + win(30 - 6, -24, 12, 12) + rc(-9, 4, 18, 20, '#6b4a2a'); },
  apts: function(p){ var s = rc(-26, -100, 52, 124, '#d9dfea'); [0, 1, 2, 3, 4, 5, 6, 7].forEach(function(r){ [0, 1, 2].forEach(function(c){ s += win(-20 + c * 15, -94 + r * 14, 9, 8, (r + c) % 3 === 0); }); }); return s + rc(-30, -104, 60, 6, '#7b869f'); },
  mega: function(p){ var s = rc(-24, -110, 48, 134, '#2d3558', ' stroke="#ffd45e" stroke-width="1.5"') + rc(-1, -132, 2, 22, '#9ab') + ci(0, -133, 3.5, '#ff6b6b'), r = rng(7); [0, 1, 2, 3, 4, 5, 6, 7, 8].forEach(function(k){ [0, 1, 2].forEach(function(c){ if (r() > 0.3) s += rc(-18 + c * 13, -104 + k * 14, 8, 8, ['#ffd45e', '#8fb4ff', '#ff8fb3'][Math.floor(r() * 3)]); }); }); return s; }
};
function dwellingFor(b, cellI, nodeI, final, seed){
  var r = rng(hash(seed)), p = {wall: pick(b.wall, r), roof: pick(b.roof, r), seed: seed}, list = DW[b.id];
  if (final) return LM[b.id](p);
  return list[(nodeI + cellI * 2) % list.length](p);
}

/* ---------- рельеф локации (внутри clipPath) ---------- */
function terrain(b, cell, avoid){
  var r = rng(hash('tr' + cell.i)), bb = cell.bb, s = '', i, x, y, k, A = avoid || [], cur = [bb.x, bb.y];
  // точки декора не ложатся на тропу и дома: rx() выбирает свободную точку, ry() отдаёт её же y
  function rx(){ var t = 0, px, py; do { px = bb.x + r() * bb.w; py = bb.y + r() * bb.h; } while (++t < 14 && nearAny(A, px, py, 110)); cur = [px, py]; return px; } function ry(){ return cur[1]; }
  function blob(cx, cy, rad, f, op){
    var n = 9, pts = [], j, th, rr;
    for (j = 0; j < n; j++){ th = j / n * 6.283; rr = rad * (0.7 + r() * 0.5); pts.push([cx + Math.cos(th) * rr, cy + Math.sin(th) * rr * 0.75]); }
    return '<path d="' + pathOf(pts).replace(/L/g, 'L') + '" fill="' + f + '" opacity="' + (op || 1) + '"/>';
  }
  function wave(){ var x0 = rx() - 90, y0 = ry(); return '<path d="M' + f1(x0) + ' ' + f1(y0) + 'q22 -14 44 0t44 0t44 0" fill="none" stroke="rgba(255,255,255,.65)" stroke-width="3" stroke-linecap="round"/>'; }
  if (b.id === 'beach'){
    for (i = 0; i < 6; i++) s += blob(rx(), ry(), 70 + r() * 80, '#f9eab8', 0.55);
    for (i = 0; i < 7; i++) s += '<path d="M' + f1(rx()) + ' ' + f1(ry()) + 'q40 -26 90 0" fill="none" stroke="#d9ad60" stroke-width="3" opacity=".5" stroke-linecap="round"/>';
    for (i = 0; i < 5; i++) s += wave();
    for (i = 0; i < 5; i++){ x = rx(); y = ry(); s += '<g transform="translate(' + f1(x) + ' ' + f1(y) + ') scale(.6)">' + palm(0, 0) + '</g>'; }
    for (i = 0; i < 14; i++) s += ci(f1(rx()), f1(ry()), 2 + r() * 2, i % 2 ? '#fff' : '#f0a08a');
  } else if (b.id === 'village'){
    for (i = 0; i < 5; i++) s += blob(rx(), ry(), 70 + r() * 70, ['#d9ec8f', '#9fcf63', '#c7e57b'][i % 3], 0.8);
    for (i = 0; i < 6; i++){ x = rx(); y = ry(); for (k = 0; k < 5; k++) s += '<path d="M' + f1(x - 40) + ' ' + f1(y + k * 9) + 'q40 -10 80 0" fill="none" stroke="#7aa845" stroke-width="2" opacity=".6"/>'; }
    s += blob(cell.c[0] + 60, cell.c[1] + 90, 60, '#7ec3e8', 0.9);
    for (i = 0; i < 12; i++) s += tree(f1(rx()), f1(ry()), 0.9, '#3f8f4a');
  } else if (b.id === 'tea'){
    for (i = 0; i < 4; i++) s += blob(rx(), ry(), 120 + r() * 80, '#7fbd7a', 0.6);
    for (i = 0; i < 8; i++){ x = rx(); y = ry(); for (k = 0; k < 6; k++) s += '<path d="M' + f1(x - 70) + ' ' + f1(y + k * 11) + 'q70 -34 140 0" fill="none" stroke="#2f7448" stroke-width="5" opacity=".55" stroke-linecap="round"/>'; }
    s += '<path d="M' + f1(bb.x) + ' ' + f1(cell.c[1] + 40) + 'Q' + f1(cell.c[0] - 120) + ' ' + f1(cell.c[1] - 60) + ' ' + f1(cell.c[0]) + ' ' + f1(cell.c[1] + 30) + 'T' + f1(bb.x + bb.w) + ' ' + f1(cell.c[1] - 50) + '" fill="none" stroke="#9fd8ee" stroke-width="9" opacity=".8" stroke-linecap="round"/>';
    for (i = 0; i < 6; i++) s += tree(f1(rx()), f1(ry()), 1, i % 3 ? '#3a8f5c' : '#e8809f');
  } else if (b.id === 'north'){
    for (i = 0; i < 7; i++) s += blob(rx(), ry(), 60 + r() * 90, '#ffffff', 0.85);
    s += blob(cell.c[0] - 40, cell.c[1] + 70, 70, '#a9d4ee', 0.9);
    for (i = 0; i < 16; i++){ x = rx(); y = ry(); s += pa('M' + f1(x - 9) + ' ' + f1(y) + 'L' + f1(x) + ' ' + f1(y - 28) + 'L' + f1(x + 9) + ' ' + f1(y) + 'Z', '#2f6a4a') + pa('M' + f1(x - 5) + ' ' + f1(y - 14) + 'L' + f1(x) + ' ' + f1(y - 28) + 'L' + f1(x + 5) + ' ' + f1(y - 14) + 'Z', '#fff'); }
  } else if (b.id === 'town'){
    for (i = 0; i < 4; i++) s += blob(rx(), ry(), 50 + r() * 50, '#a9cf8a', 0.8);
    for (i = 0; i < 6; i++) s += '<path d="M' + f1(rx()) + ' ' + f1(ry()) + 'q60 -50 130 -10t110 40" fill="none" stroke="#f6f3ea" stroke-width="12" stroke-linecap="round" opacity=".85"/>';
    for (i = 0; i < 22; i++){ x = rx(); y = ry(); s += rc(f1(x), f1(y), 14, 10, ['#e6d8c6', '#d0b9a6', '#c3ccd8'][i % 3], ' opacity=".55" rx="2"'); }
  } else if (b.id === 'apts'){
    for (i = 0; i < 5; i++) s += blob(rx(), ry(), 60 + r() * 60, '#8fb58a', 0.55);
    for (i = 0; i < 5; i++) s += '<path d="M' + f1(rx()) + ' ' + f1(ry()) + 'q80 -60 160 -10t100 50" fill="none" stroke="#e8e6e0" stroke-width="16" stroke-linecap="round" opacity=".8"/>';
    for (i = 0; i < 14; i++) s += rc(f1(rx()), f1(ry()), 10, 6, ['#f0b0a0', '#a0c0f0', '#f2f2f2'][i % 3], ' opacity=".7" rx="1"');
  } else {
    for (i = 0; i < 6; i++) s += '<path d="M' + f1(rx()) + ' ' + f1(ry()) + 'q70 -70 150 -20t120 60" fill="none" stroke="' + ['#8fb4ff', '#ffd45e', '#ff8fb3'][i % 3] + '" stroke-width="5" opacity=".55" stroke-linecap="round"/>';
    for (i = 0; i < 60; i++) s += ci(f1(rx()), f1(ry()), 1.6 + r() * 1.8, ['#ffd45e', '#8fb4ff', '#ff8fb3', '#fff'][i % 4]);
  }
  return s + decor(b, cell, avoid) + extras(cell, avoid);
}
/* ---------- детали материков как на эскизе: леса, река, горы; море с волнами ---------- */
function sprig(x, y, k){
  return '<path d="M' + f1(x) + ' ' + f1(y) + 'v' + f1(-30 * k) + 'M' + f1(x - 10 * k) + ' ' + f1(y - 8 * k) + 'l' + f1(10 * k) + ' ' + f1(-10 * k) + 'l' + f1(10 * k) + ' ' + f1(10 * k) +
    'M' + f1(x - 8 * k) + ' ' + f1(y - 20 * k) + 'l' + f1(8 * k) + ' ' + f1(-9 * k) + 'l' + f1(8 * k) + ' ' + f1(9 * k) + '" fill="none" stroke="#2f6a4a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" opacity=".75"/>';
}
function peak(x, y, k){
  var w = 70 * k, h = 90 * k, s = '<g transform="translate(' + f1(x) + ' ' + f1(y) + ')" opacity=".9">' +
    '<path d="M' + f1(-w) + ' 0L0 ' + f1(-h) + 'L' + f1(w) + ' 0Z" fill="#a9a091" stroke="#6f685b" stroke-width="3" stroke-linejoin="round"/>' +
    '<path d="M0 ' + f1(-h) + 'L' + f1(w) + ' 0L' + f1(w * 0.2) + ' 0Z" fill="#8a8272"/>' +
    '<path d="M' + f1(-w * 0.28) + ' ' + f1(-h * 0.72) + 'L0 ' + f1(-h) + 'L' + f1(w * 0.28) + ' ' + f1(-h * 0.72) + 'L' + f1(w * 0.1) + ' ' + f1(-h * 0.8) + 'L' + f1(-w * 0.1) + ' ' + f1(-h * 0.7) + 'Z" fill="#fff"/>';
  [0.3, 0.5, 0.7].forEach(function(t){ s += '<path d="M' + f1(w * (0.1 + t * 0.4)) + ' ' + f1(-h * (1 - t)) + 'l' + f1(w * 0.18) + ' ' + f1(h * 0.12) + '" stroke="#6f685b" stroke-width="2.5" stroke-linecap="round"/>'; });
  return s + '</g>';
}
function riverLines(k){
  var s0 = 0, i, q = [], pts, c0, c1, mid;
  for (i = 0; i < k; i++) s0 += gsize(i);
  for (i = 0; i < gsize(k); i++) q.push(seedPt(s0 + i));
  q.sort(function(a, b){ return a[0] - b[0]; });
  c0 = q[0]; c1 = q[q.length - 1]; mid = q[Math.floor(q.length / 2)];
  pts = [{x: c0[0] - 1100, y: c0[1] - 460}].concat(q.map(function(p, j){ return {x: p[0] + (j % 2 ? 40 : -50), y: p[1] + (j % 2 ? -70 : 80)}; })).concat([{x: c1[0] + 1080, y: c1[1] + 380}]);
  return {main: pts, br: [{x: mid[0] + 10, y: mid[1] + 10}, {x: mid[0] + 200, y: mid[1] - 170}, {x: mid[0] + 470, y: mid[1] - 300}, {x: mid[0] + 800, y: mid[1] - 600}]};
}
function riverSVG(k){
  var R = riverLines(k), d = smoothPath(R.main), br = smoothPath(R.br);
  return '<g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '" stroke="#5aa9d6" stroke-width="40"/><path d="' + d + '" stroke="#bfe8fa" stroke-width="22"/>' +
    '<path d="' + br + '" stroke="#5aa9d6" stroke-width="20"/><path d="' + br + '" stroke="#bfe8fa" stroke-width="9"/></g>';
}
function extras(cell, avoid){
  var g = groupOf(cell.i), kind = KINDS[g.k % 3], r = rng(hash('ex' + cell.i)), bb = cell.bb, s = '', i, x, y, A = avoid || [];
  if (kind === 'forest'){ for (i = 0; i < 18; i++){ x = bb.x + r() * bb.w; y = bb.y + r() * bb.h; if (!inPoly(cell.poly, x, y) || nearAny(A, x, y, 105)) continue; s += sprig(x, y, 1.0 + r() * 0.6); } }
  else if (kind === 'river') s += riverSVG(g.k);
  else { for (i = 0; i < 2; i++){ x = bb.x + (0.15 + r() * 0.7) * bb.w; y = bb.y + (0.3 + r() * 0.6) * bb.h; s += peak(x, y, 1.2 + r() * 0.7); } }
  return s;
}
function seaSVG(vis){
  var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, s = '', STEP = 300, gx, gy, r, x, y, k, n = 0;
  vis.forEach(function(c){ x0 = Math.min(x0, c.bb.x); y0 = Math.min(y0, c.bb.y); x1 = Math.max(x1, c.bb.x + c.bb.w); y1 = Math.max(y1, c.bb.y + c.bb.h); });
  if (!vis.length) return '';
  x0 -= 700; y0 -= 700; x1 += 700; y1 += 700;
  for (gx = Math.floor(x0 / STEP); gx <= Math.ceil(x1 / STEP) && n < 320; gx++) for (gy = Math.floor(y0 / STEP); gy <= Math.ceil(y1 / STEP) && n < 320; gy++){
    r = rng(hash('sea' + gx + '_' + gy)); x = gx * STEP + r() * STEP * 0.8; y = gy * STEP + r() * STEP * 0.8; k = r(); n++;
    if (k < 0.2) s += '<path d="M' + f1(x) + ' ' + f1(y) + 'q26 40 0 80t0 80t0 80t0 80" fill="none" stroke="rgba(255,255,255,.3)" stroke-width="7" stroke-linecap="round"/>';
    else s += '<path d="M' + f1(x) + ' ' + f1(y) + 'q22 -14 44 0t44 0t44 0" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="3.5" stroke-linecap="round"/>';
  }
  return '<g class="kw-sea">' + s + '</g>';
}
/* ---------- детали земли и «фоновые» дома ---------- */
function decor(b, cell, avoid){
  var r = rng(hash('dc' + cell.i)), bb = cell.bb, n = Math.min(44, Math.round(bb.w * bb.h / 52000)), s = '', i, x, y, t, k, A = avoid || [], cs = [], tr = 0, ang, rad, cc;
  function okp(px, py){ return inPoly(cell.poly, px, py) && distEdge(cell.poly, px, py) >= 40 && !nearAny(A, px, py, 125); }
  while (cs.length < 6 && tr++ < 400){          // декор собирается рощицами, а не рассыпан по всей земле
    x = bb.x + r() * bb.w; y = bb.y + r() * bb.h;
    if (!okp(x, y) || nearAny(A, x, y, 215)) continue;
    if (cs.some(function(q){ return Math.hypot(q[0] - x, q[1] - y) < 330; })) continue;
    cs.push([x, y]);
  }
  if (!cs.length) cs.push([cell.c[0], cell.c[1]]);
  var pal = {beach: ['#e9c77f', '#8fcf9a', '#c9b48a'], village: ['#5f9f45', '#7ab855', '#a8a39a'], tea: ['#2f7448', '#4f9b62', '#9a9588'], north: ['#e8f1fa', '#2f6a4a', '#9fb0c4'], town: ['#6fa05a', '#b9b3a2', '#8d99ad'], apts: ['#7fa57a', '#b8bfd0', '#8f9ab8'], mega: ['#4a5584', '#8fb4ff', '#ffd45e']}[b.id];
  for (i = 0; i < n; i++){
    cc = cs[i % cs.length]; ang = r() * 6.283; rad = Math.sqrt(r()) * 135; x = cc[0] + Math.cos(ang) * rad; y = cc[1] + Math.sin(ang) * rad * 0.7; t = r(); k = 0.7 + r() * 0.7;
    if (!okp(x, y)) continue;
    if (t < 0.4) s += '<g transform="translate(' + f1(x) + ' ' + f1(y) + ') scale(' + f1(k) + ')"><ellipse cy="8" rx="22" ry="6" fill="rgba(20,30,10,.18)"/><circle cx="-9" cy="-2" r="12" fill="' + pal[0] + '"/><circle cx="8" cy="-4" r="14" fill="' + pal[1] + '"/><circle cx="-1" cy="-10" r="10" fill="' + pal[1] + '" opacity=".8"/></g>';
    else if (t < 0.65) s += '<g transform="translate(' + f1(x) + ' ' + f1(y) + ') scale(' + f1(k) + ')"><ellipse cy="7" rx="16" ry="5" fill="rgba(20,20,20,.2)"/><path d="M-14 6L-9 -6L2 -10L13 -3L15 6Z" fill="' + pal[2] + '" stroke="rgba(0,0,0,.25)" stroke-width="1.5"/><path d="M-9 -6L2 -10L5 -2L-4 2Z" fill="rgba(255,255,255,.3)"/></g>';
    else if (t < 0.85) s += '<g transform="translate(' + f1(x) + ' ' + f1(y) + ')"><path d="M0 6V-4" stroke="#4d8a3a" stroke-width="2"/><circle cy="-8" r="4.5" fill="' + (i % 3 ? '#ff8fb3' : '#ffd45e') + '"/><circle cy="-8" r="1.6" fill="#fff"/><circle cx="14" cy="4" r="3.5" fill="' + (i % 2 ? '#fff' : '#ff8fb3') + '"/></g>';
    else s += '<path d="M' + f1(x) + ' ' + f1(y) + 'q4 -14 8 0q4 -12 8 0q4 -10 8 0" fill="none" stroke="' + pal[0] + '" stroke-width="2.5" stroke-linecap="round" opacity=".7"/>';
  }
  return s;
}
function fillers(b, cell, pts, avoid){
  var r = rng(hash('fl' + cell.i)), bb = cell.bb, s = '', cnt = Math.min(3, Math.round(bb.w * bb.h / 500000)), tries = 0, placed = [], list = DW[b.id], x, y, ok, sc, lab = cell.lab;
  while (placed.length < cnt && tries++ < 600){
    x = bb.x + r() * bb.w; y = bb.y + r() * bb.h;
    if (!inPoly(cell.poly, x, y) || distEdge(cell.poly, x, y) < 80) continue;
    if (Math.hypot(x - lab[0], y - (lab[1] + 30)) < 210) continue;
    ok = !nearAny(avoid || pts, x, y, 240) && placed.every(function(q){ return Math.hypot(x - q[0], y - q[1]) > 300; });
    if (!ok) continue;
    placed.push([x, y]); sc = 1.0 + r() * 0.5;
    s += '<ellipse cx="' + f1(x) + '" cy="' + f1(y + 22 * sc) + '" rx="' + f1(46 * sc) + '" ry="11" fill="rgba(25,35,15,.2)"/><g transform="translate(' + f1(x) + ' ' + f1(y) + ') scale(' + f1(sc) + ')">' +
      list[Math.floor(r() * list.length)]({wall: pick(b.wall, r), roof: pick(b.roof, r), seed: cell.i + 'f' + placed.length}) + '</g>';
  }
  return s;
}
function cloudPuffs(cell, rnd){
  var bb = cell.bb, n = Math.round(bb.w * bb.h / 7000), s = '', i, x, y, rr;
  for (i = 0; i < n; i++){ x = bb.x + rnd() * bb.w; y = bb.y + rnd() * bb.h; rr = 40 + rnd() * 70; s += '<circle cx="' + f1(x) + '" cy="' + f1(y + 14) + '" r="' + f1(rr) + '" fill="#d4dcf6" opacity=".55"/><circle cx="' + f1(x) + '" cy="' + f1(y) + '" r="' + f1(rr) + '" fill="#fff" opacity=".9"/>'; }
  return s;
}

/* ---------- сборка слоёв ---------- */
function smoothPath(pts){
  var d = 'M' + f1(pts[0].x) + ' ' + f1(pts[0].y), i, a, b, c, t = 0.5, p0, p1, p2, p3;
  for (i = 0; i < pts.length - 1; i++){
    p0 = pts[Math.max(0, i - 1)]; p1 = pts[i]; p2 = pts[i + 1]; p3 = pts[Math.min(pts.length - 1, i + 2)];
    d += 'C' + f1(p1.x + (p2.x - p0.x) / 6) + ' ' + f1(p1.y + (p2.y - p0.y) / 6) + ' ' + f1(p2.x - (p3.x - p1.x) / 6) + ' ' + f1(p2.y - (p3.y - p1.y) / 6) + ' ' + f1(p2.x) + ' ' + f1(p2.y);
  }
  return d;
}
function ringSVG(p, R){ var C = 2 * Math.PI * R; return '<circle class="rbg" r="' + R + '"/><circle class="rfg" r="' + R + '" stroke-dasharray="' + f1(C * p) + ' ' + f1(C) + '" transform="rotate(-90)"/>'; }
function nodeLabel(v){ var B = X.build(), k = v.type === 'k' ? B.kmap[v.chars[0]] : null; return v.type === 'k' ? ((k && k.mean ? k.mean.split(';')[0] : v.chars[0])) : 'Итог'; }

function buildLayers(){
  var m = X.model(), vm = m.vm, n = vm.length, W = world(n), done = X.S().done, last = 0, i, land = '', fog = '', ui = '', defs = '', shore = '';
  vm.forEach(function(x, j){ if (x.state !== 'locked') last = j; });
  var maxVis = Math.min(n - 1, last + 1); MV.maxVis = maxVis;
  var vb = W.b, dev = X.dev(), vis = [];
  for (i = 0; i <= maxVis; i++){
    var x = vm[i], l = x.l, cell = W.cells[i], b = biomeOf(i, n), st = x.state, cid = 'kwc' + i;
    vis.push(cell);
    shore += '<path d="' + cell.d + '" fill="none" stroke="#9fe0f5" stroke-opacity=".32" stroke-width="72" stroke-linejoin="round"/><path d="' + cell.d + '" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="18" stroke-linejoin="round"/>';
    defs += '<clipPath id="' + cid + '"><path d="' + cell.d + '"/></clipPath><linearGradient id="kwg' + i + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + b.a + '"/><stop offset="1" stop-color="' + b.b + '"/></linearGradient>';
    if (st === 'locked'){
      var rnd = rng(hash('fog' + i)), g = x.g;
      fog += '<g class="kw-fg" data-kj="gate" data-loc="' + l.id + '" role="button" tabindex="0" aria-label="' + esc(l.name) + ': закрыто, нужно набрать баллы по лексике и грамматике"><path d="' + cell.d + '" fill="#e9eefb"/><g clip-path="url(#' + cid + ')">' + cloudPuffs(cell, rnd) + '</g>' +
        '<path d="' + cell.d + '" class="kw-co"/>' +
        '<text class="kw-ft" x="' + f1(cell.c[0]) + '" y="' + f1(cell.c[1] - 14) + '" text-anchor="middle">🔒 ' + esc(l.name) + '</text>' +
        '<text class="kw-fs" x="' + f1(cell.c[0]) + '" y="' + f1(cell.c[1] + 26) + '" text-anchor="middle">Урок ' + l.lesson + ' · лексика ' + g.v.pct + '% из ' + g.v.need + '%</text>' +
        '<text class="kw-fs" x="' + f1(cell.c[0]) + '" y="' + f1(cell.c[1] + 58) + '" text-anchor="middle">грамматика ' + g.g.pct + '% из ' + g.g.need + '%</text></g>';
      continue;
    }
    var nodes = nodesOf(cell, l.levels.length), prevDone = true, first = true, paths = '', dw = '', nd = '', pts = nodes.map(function(p){ return {x: p[0], y: p[1]}; });
    var ready = st === 'ready', isCur = i === m.cur, avoid = curveSamples(pts, 55);
    l.levels.forEach(function(v, k){
      var d = !!done[v.key], s2 = d ? 'done' : ((prevDone || dev) ? 'open' : 'wait'), cur = !d && (prevDone || dev) && isCur && first, p = pts[k], fin = v.type === 'f', rec = done[v.key];
      if (ready) s2 = 'wait';
      dw += '<g class="kw-dwo" style="--k:' + k + '"><ellipse cx="' + f1(p.x) + '" cy="' + f1(p.y + 37) + '" rx="' + (fin ? 88 : 74) + '" ry="18" fill="rgba(25,35,15,.24)"/><g transform="translate(' + f1(p.x) + ' ' + f1(p.y - 8) + ') scale(' + (fin ? 2.0 : 1.75) + ')" class="kw-dw">' + dwellingFor(b, i, k, fin, l.id + k) + '</g></g>';
      nd += '<g class="kw-no" style="--k:' + k + '"><g class="kw-n ' + s2 + (cur ? ' cur' : '') + ' t-' + v.type + '" transform="translate(' + f1(p.x) + ' ' + f1(p.y) + ')" data-kj="lvl" data-k="' + esc(v.key) + '" role="button" tabindex="0"' + (s2 === 'wait' ? ' aria-disabled="true"' : '') + ' aria-label="' + esc(l.name + ': ' + v.name + (v.type === 'k' ? ' ' + v.chars[0] : '')) + '">' +
        '<circle class="dsk" r="31"/><g class="rg">' + ringSVG(X.levelProgress(v), 37) + '</g><text class="gl" y="13" text-anchor="middle">' + esc(v.glyph) + '</text>' +
        (d ? '<text class="ck" x="24" y="-22" text-anchor="middle">✓</text>' : '') + (s2 === 'wait' ? '<text class="lk" x="24" y="-20" text-anchor="middle">🔒</text>' : '') +
        '<text class="lb" y="64" text-anchor="middle">' + esc(nodeLabel(v)) + (rec ? ' ' + '★'.repeat(rec.stars || 1) : '') + '</text></g></g>';
      if (k){ var q = pts[k - 1]; }
      if (!d && (prevDone || dev)) first = false;
      prevDone = d;
    });
    if (pts.length > 1){
      paths += '<path d="' + smoothPath(pts) + '" fill="none" stroke="rgba(120,88,48,.38)" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/><path class="kw-rd" d="' + smoothPath(pts) + '"/>';
      var dn = 0; l.levels.forEach(function(v, k){ if (done[v.key] && k < pts.length - 1) dn = k + 1; });
      if (dn > 0) paths += '<path class="kw-rd on" d="' + smoothPath(pts.slice(0, dn + 1)) + '"/>';
    }
    var wOpen = X.wordsOpen(l), lab = cell.lab;
    var head = '<text class="kw-rn" x="' + f1(lab[0]) + '" y="' + f1(lab[1]) + '" text-anchor="middle">' + esc(l.icon + ' ' + l.name) + '</text><text class="kw-rs" x="' + f1(lab[0]) + '" y="' + f1(lab[1] + 40) + '" text-anchor="middle">' + esc(b.name) + ' · урок ' + l.lesson + ' · ' + x.dn + '/' + l.levels.length + '</text>';
    var wb = '';
    if (!ready) wb = '<g class="kw-wb' + (wOpen ? ' on' : '') + '" data-kj="words" data-loc="' + l.id + '" role="button" tabindex="0" transform="translate(' + f1(lab[0]) + ' ' + f1(lab[1] + 84) + ')"><rect x="-74" y="-17" width="148" height="34" rx="17"/><text y="6" text-anchor="middle">' + (wOpen ? '📖 Слова локации' : '🔒 Слова локации') + '</text></g>';
    var ribs = '', gi, seg;                      // «кварталы»: каждые 5 уровней — своя светлая полоса под тропой
    for (gi = 0; gi * 5 < pts.length; gi++){
      seg = pts.slice(gi * 5, Math.min(pts.length, gi * 5 + 5));
      ribs += seg.length > 1 ? '<path class="kw-grp g' + (gi % 2) + '" style="--gd:' + gi + '" d="' + smoothPath(seg) + '"/>' : '<circle class="kw-grp g' + (gi % 2) + ' dot" style="--gd:' + gi + '" cx="' + f1(seg[0].x) + '" cy="' + f1(seg[0].y) + '" r="88"/>';
    }
    land += '<g class="kw-r st-' + st + '" style="--ci:' + i + '" data-loc="' + l.id + '"><path d="' + cell.d + '" fill="url(#kwg' + i + ')"/><g clip-path="url(#' + cid + ')">' + terrain(b, cell, avoid) + fillers(b, cell, pts, avoid) + ribs + '</g>' +
      '<path d="' + cell.d + '" class="kw-co" style="stroke:' + b.edge + '"/>' + head + paths + dw + nd + wb + '</g>';
    if (ready){
      ui += '<div class="kw-rdy" style="left:' + f1(lab[0]) + 'px;top:' + f1(lab[1] + 112) + 'px" data-loc="' + l.id + '"><span class="kjm-pc">Стёрто 0%</span><button class="btn sm" data-kj="all" data-loc="' + l.id + '">Стереть всё</button></div>';
    }
  }
  MV.land.innerHTML = '<svg class="kw-svg" style="left:' + vb.x0 + 'px;top:' + vb.y0 + 'px" width="' + (vb.x1 - vb.x0) + '" height="' + (vb.y1 - vb.y0) + '" viewBox="' + vb.x0 + ' ' + vb.y0 + ' ' + (vb.x1 - vb.x0) + ' ' + (vb.y1 - vb.y0) + '"><defs>' + defs + '</defs>' + seaSVG(vis) + shore + land + '</svg>';
  MV.fog.innerHTML = '<svg class="kw-svg" style="left:' + vb.x0 + 'px;top:' + vb.y0 + 'px" width="' + (vb.x1 - vb.x0) + '" height="' + (vb.y1 - vb.y0) + '" viewBox="' + vb.x0 + ' ' + vb.y0 + ' ' + (vb.x1 - vb.x0) + ' ' + (vb.y1 - vb.y0) + '"><defs>' + defs.replace(/<linearGradient[\s\S]*?<\/linearGradient>/g, '') + '</defs>' + fog + '</svg>';
  MV.ui.innerHTML = ui;
  var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; vis.forEach(function(c){ x0 = Math.min(x0, c.bb.x); y0 = Math.min(y0, c.bb.y); x1 = Math.max(x1, c.bb.x + c.bb.w); y1 = Math.max(y1, c.bb.y + c.bb.h); });
  MV.bounds = {x0: x0, y0: y0, x1: x1, y1: y1};
  syncClouds(vm);
  var hud = document.getElementById('kjhud');
  if (hud) hud.innerHTML = '<i>字</i><span><b>' + m.learned + ' / ' + X.build().total + '</b> кандзи выучено</span>' + (dev ? '<em class="kjm-dev">⚠ Тест: всё открыто</em>' : (m.ready ? '<em>Готово к открытию: ' + m.ready + '</em>' : ''));
}

/* ---------- облака-canvas: органическое стирание ---------- */
function sprites(){
  if (SPR) return SPR; SPR = [];
  var k, r, c, g, x, i, th, rr, n = 14;
  for (k = 0; k < 4; k++){
    r = rng(900 + k); c = document.createElement('canvas'); c.width = c.height = 128; x = c.getContext('2d');
    g = x.createRadialGradient(64, 64, 6, 64, 64, 62); g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.65, 'rgba(0,0,0,.9)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.beginPath();
    for (i = 0; i <= n; i++){ th = i / n * 6.2832; rr = 46 + r() * 16; x[i ? 'lineTo' : 'moveTo'](64 + Math.cos(th) * rr, 64 + Math.sin(th) * rr); }
    x.closePath(); x.fill(); SPR.push(c);
  }
  return SPR;
}
function dpr(){ return Math.min(2, window.devicePixelRatio || 1); }
function makeCloud(vmItem){
  var l = vmItem.l, cell = world(X.model().vm.length).cells[l.idx], bb = cell.bb, cv = document.createElement('canvas');
  var s = dpr() * Math.min(1, 1100 / Math.max(bb.w, bb.h) * 0.9);
  cv.width = Math.ceil(bb.w * s); cv.height = Math.ceil(bb.h * s); cv.className = 'kw-cvs'; cv.dataset.loc = l.id;
  cv.style.left = f1(bb.x) + 'px'; cv.style.top = f1(bb.y) + 'px'; cv.style.width = f1(bb.w) + 'px'; cv.style.height = f1(bb.h) + 'px';
  cv.setAttribute('aria-label', 'Облако: сотрите его, чтобы открыть локацию');
  var gw = Math.ceil(bb.w / GRID), gh = Math.ceil(bb.h / GRID), inside = new Uint8Array(gw * gh), tot = 0, gx, gy;
  for (gy = 0; gy < gh; gy++) for (gx = 0; gx < gw; gx++) if (inPoly(cell.poly, bb.x + (gx + 0.5) * GRID, bb.y + (gy + 0.5) * GRID)){ inside[gy * gw + gx] = 1; tot++; }
  var o = {cv: cv, cell: cell, s: s, gw: gw, gh: gh, inside: inside, total: Math.max(1, tot), mask: new Uint8Array(gw * gh), n: 0, id: l.id};
  paintCloud(o); restoreCloud(o);
  return o;
}
function paintCloud(o){
  var ctx = o.cv.getContext('2d'), cell = o.cell, bb = cell.bb, s = o.s, r = rng(hash('cl' + o.id)), i, n, x, y, rr, g;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, o.cv.width, o.cv.height); ctx.globalCompositeOperation = 'source-over';
  ctx.save(); ctx.scale(s, s); ctx.translate(-bb.x, -bb.y);
  ctx.clip(new Path2D(cell.d));
  g = ctx.createLinearGradient(bb.x, bb.y, bb.x + bb.w, bb.y + bb.h); g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#e6ecfb'); ctx.fillStyle = g; ctx.fillRect(bb.x, bb.y, bb.w, bb.h);
  n = Math.round(bb.w * bb.h / 6000);
  for (i = 0; i < n; i++){
    x = bb.x + r() * bb.w; y = bb.y + r() * bb.h; rr = 40 + r() * 80;
    g = ctx.createRadialGradient(x, y + 14, rr * 0.2, x, y + 14, rr); g.addColorStop(0, 'rgba(196,206,240,.55)'); g.addColorStop(1, 'rgba(196,206,240,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y + 14, rr, 0, 6.3); ctx.fill();
    g = ctx.createRadialGradient(x, y, rr * 0.2, x, y, rr); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, rr, 0, 6.3); ctx.fill();
  }
  ctx.fillStyle = '#6a5ad6'; ctx.textAlign = 'center'; ctx.font = '700 34px system-ui,sans-serif'; ctx.fillText('Сотрите облако', cell.lab[0], cell.lab[1] + 140);
  ctx.font = '22px system-ui,sans-serif'; ctx.fillStyle = '#8f86c9'; ctx.fillText('проведите пальцем или мышью', cell.lab[0], cell.lab[1] + 176);
  ctx.restore();
}
function dab(o, wx, wy, rad){
  var ctx = o.cv.getContext('2d'), sp = sprites(), im = sp[(o.n++) & 3], s = o.s, bb = o.cell.bb, sz = rad * 2.3;
  ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.setTransform(s, 0, 0, s, 0, 0);
  ctx.translate(wx - bb.x, wy - bb.y); ctx.rotate(o.n * 1.9); ctx.drawImage(im, -sz / 2, -sz / 2, sz, sz); ctx.restore();
  var gx0 = Math.floor((wx - rad * 0.8 - bb.x) / GRID), gx1 = Math.floor((wx + rad * 0.8 - bb.x) / GRID), gy0 = Math.floor((wy - rad * 0.8 - bb.y) / GRID), gy1 = Math.floor((wy + rad * 0.8 - bb.y) / GRID), gx, gy, c, cnt = 0;
  for (gy = Math.max(0, gy0); gy <= Math.min(o.gh - 1, gy1); gy++) for (gx = Math.max(0, gx0); gx <= Math.min(o.gw - 1, gx1); gx++){
    if (Math.hypot(bb.x + (gx + 0.5) * GRID - wx, bb.y + (gy + 0.5) * GRID - wy) > rad * 0.8) continue;
    c = gy * o.gw + gx; if (o.inside[c] && !o.mask[c]){ o.mask[c] = 1; cnt++; }
  }
  o.done = (o.done || 0) + cnt;
}
var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function packMask(o){ var s = '', n = o.mask.length, i, j, v; for (i = 0; i < n; i += 6){ v = 0; for (j = 0; j < 6; j++) v = v * 2 + ((i + j < n && o.mask[i + j]) ? 1 : 0); s += B64.charAt(v); } return s; }
function restoreCloud(o){
  var sv = X.S().scr[o.id]; o.done = 0;
  if (!sv || typeof sv.m !== 'string' || sv.w !== o.gw || sv.h !== o.gh) return;     // старый/чужой формат маски — начинаем заново
  var n = o.gw * o.gh, i, j, v, c, ctx = o.cv.getContext('2d'), sp = sprites()[0], s = o.s, bb = o.cell.bb;
  ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.setTransform(s, 0, 0, s, 0, 0);
  for (i = 0; i < n; i += 6){
    v = B64.indexOf(sv.m.charAt(i / 6)); if (v < 0) v = 0;
    for (j = 0; j < 6; j++) if (((v >> (5 - j)) & 1) && i + j < n){
      c = i + j; o.mask[c] = 1; o.done++;
      ctx.drawImage(sp, bb.x + ((c % o.gw) + 0.5) * GRID - 11, bb.y + (Math.floor(c / o.gw) + 0.5) * GRID - 11, 22, 22);
    }
  }
  ctx.restore();
}
function pct(o){ return Math.min(100, Math.round(o.done / o.total / NEED * 100)); }
function syncClouds(vm){
  var want = {}, id, o;
  vm.forEach(function(x){ if (x.state === 'ready' && x.l.idx <= MV.maxVis) want[x.l.id] = x; });
  for (id in CV) if (!want[id]){ if (CV[id].cv.parentNode) CV[id].cv.parentNode.removeChild(CV[id].cv); delete CV[id]; }
  for (id in want){ if (!CV[id]) CV[id] = makeCloud(want[id]); if (!CV[id].cv.parentNode) MV.cv.appendChild(CV[id].cv); }
  for (id in CV){ var el = MV.ui.querySelector('.kw-rdy[data-loc="' + id + '"] .kjm-pc'); if (el) el.textContent = 'Стёрто ' + pct(CV[id]) + '%'; }
}
var scrTimer = 0, scrDirty = false;
function persist(o){
  var st = X.S(); if (st.opened[o.id]) return;
  st.scr[o.id] = {p: Math.round(o.done / o.total * 1000) / 10, m: packMask(o), w: o.gw, h: o.gh, g: GRID};
  scrDirty = true; clearTimeout(scrTimer); scrTimer = setTimeout(flush, 500);
}
function flush(){ clearTimeout(scrTimer); if (scrDirty){ scrDirty = false; if (X) X.save(); } }
function finish(id){
  var vm = X.model().vm, it = vm.filter(function(x){ return x.l.id === id; })[0];
  if (!it || it.state !== 'ready') return;                 // открыть можно только локацию, у которой выполнены условия
  var st = X.S(); if (st.opened[id]) return;
  st.opened[id] = Date.now(); delete st.scr[id]; scrDirty = false; X.save();
  var o = CV[id]; if (o){ o.cv.classList.add('gone'); }
  var rd = MV.ui.querySelector('.kw-rdy[data-loc="' + id + '"]'); if (rd) rd.classList.add('gone');
  X.fx('ok', 36); X.toast('Открыто: ' + it.l.name);
  setTimeout(function(){ if (MV && document.body.contains(MV.vp)){ X.refresh(); centerOn(it.l.idx, 600); } }, 750);
}

/* ---------- камера и жесты ---------- */
function measure(){ var r = MV.vp.getBoundingClientRect(); MV.vw = r.width; MV.vh = r.height; MV.left = r.left; MV.top = r.top; }
function kMin(){ var b = MV.bounds, f = Math.min(MV.vw / (b.x1 - b.x0 + 200), MV.vh / (b.y1 - b.y0 + 200)); return Math.min(0.3, f); }
function clampCam(){
  var b = MV.bounds; CAM.k = clamp(CAM.k, kMin(), KMAX);
  CAM.x = clamp(CAM.x, MV.vw * 0.2 - b.x1 * CAM.k, MV.vw * 0.8 - b.x0 * CAM.k); CAM.y = clamp(CAM.y, MV.vh * 0.2 - b.y1 * CAM.k, MV.vh * 0.8 - b.y0 * CAM.k);
}
function applyCam(){
  if (!MV) return; clampCam();
  MV.world.style.transform = 'translate(' + CAM.x.toFixed(1) + 'px,' + CAM.y.toFixed(1) + 'px) scale(' + CAM.k.toFixed(4) + ')';
  MV.vp.classList.toggle('far', CAM.k < 0.42);
}
function zoomAt(f, cx, cy){ var nk = clamp(CAM.k * f, kMin(), KMAX), r = nk / CAM.k; CAM.x = cx - (cx - CAM.x) * r; CAM.y = cy - (cy - CAM.y) * r; CAM.k = nk; applyCam(); }
function tweenTo(x, y, k, ms){
  cancelAnimationFrame(camRaf);
  if (!ms){ CAM.x = x; CAM.y = y; CAM.k = k; applyCam(); return; }
  var x0 = CAM.x, y0 = CAM.y, k0 = CAM.k, t0 = performance.now();
  (function step(now){ var t = clamp((now - t0) / ms, 0, 1), e = 1 - Math.pow(1 - t, 3); CAM.x = x0 + (x - x0) * e; CAM.y = y0 + (y - y0) * e; CAM.k = k0 + (k - k0) * e; applyCam(); if (t < 1) camRaf = requestAnimationFrame(step); })(t0);
}
function centerOn(idx, ms){
  var W = world(X.model().vm.length), c = W.cells[Math.min(idx, W.cells.length - 1)], k = clamp(Math.min(MV.vw / (c.bb.w * 0.95), MV.vh / (c.bb.h * 0.95)), 0.4, 1.05);
  tweenTo(MV.vw / 2 - (c.bb.x + c.bb.w / 2) * k, MV.vh / 2 - (c.bb.y + c.bb.h / 2) * k, k, ms);
}
function fitAll(ms){ var b = MV.bounds, w = b.x1 - b.x0, h = b.y1 - b.y0, k = clamp(Math.min(MV.vw / (w + 160), MV.vh / (h + 160)), 0.12, 1); tweenTo(MV.vw / 2 - (b.x0 + w / 2) * k, MV.vh / 2 - (b.y0 + h / 2) * k, k, ms); }
function curIdx(){ var m = X.model(); return m.cur >= 0 ? m.cur : (m.firstLocked >= 0 ? m.firstLocked : 0); }

function wpt(e, o){ var r = o.cv.getBoundingClientRect(); return {x: o.cell.bb.x + (e.clientX - r.left) / r.width * o.cell.bb.w, y: o.cell.bb.y + (e.clientY - r.top) / r.height * o.cell.bb.h}; }
function stroke(o, a, b){
  var d = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(d / 10)), i;
  for (i = 1; i <= n; i++) dab(o, a.x + (b.x - a.x) * i / n, a.y + (b.y - a.y) * i / n, 44 + (i % 3) * 4);
}
function scratchTick(force){
  if (!SC) return; var now = performance.now();
  if (!force && now - SC.t < 90) return; SC.t = now;
  var o = SC.o, el = MV.ui.querySelector('.kw-rdy[data-loc="' + o.id + '"] .kjm-pc'); if (el) el.textContent = 'Стёрто ' + pct(o) + '%';
  if (o.done / o.total >= NEED){ var id = o.id; SC = null; finish(id); }
}
function bindMap(){
  var vp = MV.vp, P = {}, g = null;
  function cnt(){ return Object.keys(P).length; }
  function startGesture(){
    var ids = Object.keys(P), a, b, p;
    if (ids.length >= 2){ a = P[ids[0]]; b = P[ids[1]]; g = {mode: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, k0: CAM.k, moved: true}; g.wx = ((a.x + b.x) / 2 - MV.left - CAM.x) / CAM.k; g.wy = ((a.y + b.y) / 2 - MV.top - CAM.y) / CAM.k; }
    else if (ids.length === 1){ p = P[ids[0]]; g = {mode: 'pan', sx: p.x, sy: p.y, x0: CAM.x, y0: CAM.y, moved: g ? g.moved : false}; }
  }
  function onMove(e){
    if (!P[e.pointerId]) return; P[e.pointerId] = {x: e.clientX, y: e.clientY};
    if (g && g.mode === 'scratch' && SC){ var p = wpt(e, SC.o); stroke(SC.o, SC.last, p); SC.last = p; g.moved = true; scratchTick(); return; }
    if (!g) return;
    if (g.mode === 'pinch' && cnt() >= 2){ var ids = Object.keys(P), a = P[ids[0]], b = P[ids[1]]; CAM.k = clamp(g.k0 * Math.hypot(a.x - b.x, a.y - b.y) / g.d0, kMin(), KMAX); CAM.x = (a.x + b.x) / 2 - MV.left - g.wx * CAM.k; CAM.y = (a.y + b.y) / 2 - MV.top - g.wy * CAM.k; applyCam(); return; }
    if (g.mode === 'pan'){ var dx = e.clientX - g.sx, dy = e.clientY - g.sy; if (!g.moved && Math.abs(dx) + Math.abs(dy) > 6) g.moved = true; if (g.moved){ CAM.x = g.x0 + dx; CAM.y = g.y0 + dy; applyCam(); } }
  }
  function onUp(e){
    if (!P[e.pointerId]) return;
    var wasTap = g && !g.moved && g.mode !== 'pinch' && g.mode !== 'scratch' && (performance.now() - g.t0 < 600), tgt = g && g.target;
    delete P[e.pointerId];
    if (g && g.mode === 'scratch' && SC){ scratchTick(true); if (SC){ persist(SC.o); SC = null; } }
    if (cnt() === 0){
      window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp);
      vp.classList.remove('drag'); if (wasTap && tgt) tap(tgt); g = null;
    } else startGesture();
  }
  vp.addEventListener('pointerdown', function(e){
    if (e.target.closest('.kjm-ctl,.kjm-hud,.kw-rdy button')) return;
    if (e.pointerType === 'mouse' && e.button > 2) return;
    cancelAnimationFrame(camRaf);
    var first = cnt() === 0; P[e.pointerId] = {x: e.clientX, y: e.clientY};
    if (first){
      window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', onUp);
      var cv = e.target.closest ? e.target.closest('canvas.kw-cvs') : null; if (cv && (e.shiftKey || e.button !== 0)) cv = null;
      if (cv && CV[cv.dataset.loc] && !cv.classList.contains('gone')){ var o = CV[cv.dataset.loc]; SC = {o: o, last: wpt(e, o), t: 0}; stroke(o, SC.last, {x: SC.last.x + 0.1, y: SC.last.y}); g = {mode: 'scratch', moved: false}; }
      else { startGesture(); g.t0 = performance.now(); g.target = e.target; vp.classList.add('drag'); }
    } else { SC = null; startGesture(); vp.classList.add('drag'); }
  });
  vp.addEventListener('contextmenu', function(e){ e.preventDefault(); });
  vp.addEventListener('wheel', function(e){ e.preventDefault(); measure(); zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), e.clientX - MV.left, e.clientY - MV.top); }, {passive: false});
  vp.addEventListener('dblclick', function(e){ if (e.target.closest('.kjm-ctl,.kw-n,.kw-wb,canvas')) return; measure(); zoomAt(1.5, e.clientX - MV.left, e.clientY - MV.top); });
  vp.addEventListener('keydown', function(e){ if ((e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('svg [data-kj]')){ e.preventDefault(); tap(e.target); } });
}
function tap(t){
  var el = t.closest ? t.closest('[data-kj]') : null, a;
  if (!el){
    var rg = t.closest ? t.closest('[data-loc]') : null;
    if (rg){ var it = X.model().vm.filter(function(x){ return x.l.id === rg.dataset.loc; })[0]; if (it){ measure(); centerOn(it.l.idx, 450); } }
    return;
  }
  a = el.dataset.kj;
  if (a === 'lvl'){
    if (el.getAttribute('aria-disabled') === 'true'){ X.toast(el.closest('.st-ready') ? 'Сначала сотрите облако над локацией' : 'Сначала пройдите предыдущий уровень'); return; }
    X.openSheet(el.dataset.k);
  } else if (a === 'words') X.openSummary(el.dataset.loc);
  else if (a === 'gate') X.openGate(el.dataset.loc);
  else if (a === 'all') finish(el.dataset.loc);
}

/* ---------- публичное API ---------- */
function paint(ctx){
  X = ctx;
  if (MV && X.R.contains(MV.vp)){ buildLayers(); applyCam(); return; }
  document.body.classList.add('kj-map');
  X.R.innerHTML = '<div class="kjm kw" id="kjmap" tabindex="-1"><div class="kjm-world" id="kjworld"><div class="kw-land"></div><div class="kw-fog"></div><div class="kw-cv"></div><div class="kw-ui"></div></div>' +
    '<div class="kjm-hud" id="kjhud"></div><div class="kjm-ctl"><button data-kj="zin" aria-label="Приблизить">＋</button><button data-kj="zout" aria-label="Отдалить">－</button>' +
    '<button data-kj="center" aria-label="К текущей локации" title="К текущей локации">◎</button><button data-kj="fit" aria-label="Вся карта" title="Вся карта">⤢</button>' +
    '<button data-kj="how" aria-label="Как это работает" title="Как это работает">?</button><button data-kj="mode" data-v="list" aria-label="Список" title="Список">☰</button></div></div>';
  var vp = document.getElementById('kjmap'), w = document.getElementById('kjworld');
  MV = {vp: vp, world: w, land: w.querySelector('.kw-land'), fog: w.querySelector('.kw-fog'), cv: w.querySelector('.kw-cv'), ui: w.querySelector('.kw-ui')};
  CV = {}; measure(); MV.bounds = {x0: 0, y0: 0, x1: 1, y1: 1};
  MV.land.classList.add('kw-intro'); setTimeout(function(){ if (MV && MV.land) MV.land.classList.remove('kw-intro'); }, 5200);   // поэтапное появление земель, троп, домов и уровней
  buildLayers(); bindMap();
  if (!CAM.init){ CAM.init = true; centerOn(curIdx(), 0); } else applyCam();
}
function stop(){ flush(); SC = null; MV = null; CV = {}; document.body.classList.remove('kj-map'); }
function click(a, el){
  if (!MV) return false;
  if (a === 'all'){ finish(el && el.dataset.loc); return true; }
  if (['zin', 'zout', 'center', 'fit'].indexOf(a) < 0) return false;
  measure();
  if (a === 'zin') zoomAt(1.3, MV.vw / 2, MV.vh / 2); else if (a === 'zout') zoomAt(1 / 1.3, MV.vw / 2, MV.vh / 2);
  else if (a === 'center') centerOn(curIdx(), 450); else fitAll(450);
  return true;
}
window.addEventListener('resize', function(){ if (MV && document.body.contains(MV.vp)){ measure(); applyCam(); } });
window.KanjiWorld = {
  paint: paint, stop: stop, click: click, active: function(){ return !!(MV && document.body.contains(MV.vp)); },
  centerOn: function(i){ if (MV){ measure(); centerOn(i, 400); } }, fitAll: function(){ if (MV){ measure(); fitAll(400); } },
  _geo: {world: world, seedPt: seedPt, placeNodes: placeNodes, biomeOf: biomeOf, BIOMES: BIOMES, inPoly: inPoly, pathOf: pathOf}
};
})();
