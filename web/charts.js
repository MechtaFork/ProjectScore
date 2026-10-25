'use strict';
// Своя маленькая библиотека графиков ProjectScore (без внешних CDN): раскладки и рисование.
// Этап 6 - плитки (treemap); этап 9 дополняет остальными графиками.

(function () {
  // Раскладка плиток «квадратами» (squarified treemap): площадь пропорциональна value.
  // items: [{ value, ... }], прямоугольник w x h. Возвращает [{ item, x, y, w, h }].
  function treemap(items, w, h) {
    const list = items.filter((it) => it.value > 0).sort((a, b) => b.value - a.value);
    const total = list.reduce((a, it) => a + it.value, 0);
    const out = [];
    if (!total || w <= 0 || h <= 0) return out;
    const scale = (w * h) / total;
    let rect = { x: 0, y: 0, w, h };
    let row = [];
    const worst = (r, side) => {
      const s = r.reduce((a, it) => a + it.value * scale, 0);
      let m = 0;
      for (const it of r) {
        const area = it.value * scale;
        m = Math.max(m, Math.max((side * side * area) / (s * s), (s * s) / (side * side * area)));
      }
      return m;
    };
    const layoutRow = (r) => {
      const s = r.reduce((a, it) => a + it.value * scale, 0);
      if (rect.w >= rect.h) {
        const cw = s / rect.h;
        let y = rect.y;
        for (const it of r) { const hh = (it.value * scale) / cw; out.push({ item: it, x: rect.x, y, w: cw, h: hh }); y += hh; }
        rect = { x: rect.x + cw, y: rect.y, w: rect.w - cw, h: rect.h };
      } else {
        const rh = s / rect.w;
        let x = rect.x;
        for (const it of r) { const ww = (it.value * scale) / rh; out.push({ item: it, x, y: rect.y, w: ww, h: rh }); x += ww; }
        rect = { x: rect.x, y: rect.y + rh, w: rect.w, h: rect.h - rh };
      }
    };
    for (const it of list) {
      const side = Math.min(rect.w, rect.h);
      if (row.length === 0 || worst(row.concat([it]), side) <= worst(row, side)) row.push(it);
      else { layoutRow(row); row = [it]; }
    }
    if (row.length) layoutRow(row);
    return out;
  }

  window.PSCharts = { treemap };
}());
