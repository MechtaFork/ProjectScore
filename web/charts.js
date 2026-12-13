'use strict';
// Своя библиотека графиков ProjectScore (без внешних CDN): SVG и HTML из данных оценки.
// Цвета - только переменные темы (обе схемы), подписи от 13 px, подписи не налезают
// (законы tests/app проверяют это по нарисованному).
// Графики: кольцо балла, лепестковая разделов, столбцы «за что снято», тепловая карта
// покрытия, плитки (treemap), мутанты, память по запускам, рейтинг, таблица «проекты x
// разделы», находки А/Б/В по проектам, тренд по датам.

(function () {
  const NS = 'http://www.w3.org/2000/svg';

  function svg(w, h, cls, label) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', `0 0 ${w} ${h}`);
    s.setAttribute('class', `chart ${cls || ''}`);
    s.setAttribute('role', 'img');
    if (label) s.setAttribute('aria-label', label);
    return s;
  }

  function node(tag, attrs, text) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, String(v));
    if (text !== undefined) e.textContent = String(text);
    return e;
  }

  const scoreColor = (v) => (v === null || v === undefined ? 'var(--muted)' : v >= 85 ? 'var(--good)' : v >= 60 ? 'var(--mid)' : 'var(--bad)');

  // 1. Кольцо общего балла.
  function ring(score, label) {
    const s = svg(120, 120, 'ring', label);
    const r = 48;
    const len = 2 * Math.PI * r;
    s.append(node('circle', { cx: 60, cy: 60, r, fill: 'none', class: 'track', 'stroke-width': 14 }));
    if (score !== null && score !== undefined) {
      s.append(node('circle', { cx: 60, cy: 60, r, fill: 'none', stroke: scoreColor(score), 'stroke-width': 14, 'stroke-linecap': 'round', 'stroke-dasharray': `${(len * score) / 100} ${len}`, transform: 'rotate(-90 60 60)' }));
    }
    s.append(node('text', { x: 60, y: 60, 'text-anchor': 'middle', 'dominant-baseline': 'central', class: 'ring-num' }, score === null || score === undefined ? '-' : score));
    return s;
  }

  // 2. Лепестковая диаграмма разделов: items [{ label, value 0..100 | null }].
  function radar(items, label) {
    const W = 400;
    const H = 300;
    const cx = W / 2;
    const cy = H / 2 + 4;
    const R = 92;
    const s = svg(W, H, 'radar', label);
    const n = items.length;
    const pt = (i, v) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; return [cx + Math.cos(a) * R * v, cy + Math.sin(a) * R * v]; };
    for (const lv of [0.25, 0.5, 0.75, 1]) s.append(node('polygon', { points: items.map((_, i) => pt(i, lv).join(',')).join(' '), class: 'grid', fill: 'none' }));
    items.forEach((_, i) => { const [x, y] = pt(i, 1); s.append(node('line', { x1: cx, y1: cy, x2: x, y2: y, class: 'grid' })); });
    const pts = items.map((it, i) => pt(i, (it.value === null || it.value === undefined ? 0 : it.value) / 100));
    s.append(node('polygon', { points: pts.map((p) => p.join(',')).join(' '), class: 'area' }));
    items.forEach((it, i) => {
      const [x, y] = pt(i, 1.18);
      const anchor = Math.abs(x - cx) < 8 ? 'middle' : x > cx ? 'start' : 'end';
      const t = node('text', { x: x.toFixed(1), y: y.toFixed(1), 'text-anchor': anchor, 'dominant-baseline': 'central', class: 'lbl' }, it.short || it.label);
      t.append(node('title', {}, `${it.label}: ${it.value === null || it.value === undefined ? '-' : it.value}`));
      s.append(t);
      if (it.value !== null && it.value !== undefined) s.append(node('circle', { cx: pts[i][0].toFixed(1), cy: pts[i][1].toFixed(1), r: 3.5, fill: scoreColor(it.value) }));
    });
    return s;
  }

  // 3, 6, 8. Горизонтальные столбцы: items [{ label, value, max?, color?, note? }] - HTML,
  // подписи переносятся сами и не налезают.
  function bars(items, opts = {}) {
    const box = document.createElement('div');
    box.className = `hbars ${opts.cls || ''}`;
    const max = opts.max || Math.max(1, ...items.map((x) => x.value));
    for (const it of items) {
      const row = document.createElement('div');
      row.className = 'hbar';
      const name = document.createElement('span');
      name.className = 'hbar-name';
      name.textContent = it.label;
      const track = document.createElement('span');
      track.className = 'hbar-track';
      const fill = document.createElement('i');
      fill.style.width = `${Math.max(0, Math.min(100, (it.value / max) * 100))}%`;
      fill.style.background = it.color || 'var(--accent)';
      track.append(fill);
      const val = document.createElement('span');
      val.className = 'hbar-val';
      val.textContent = it.note !== undefined ? it.note : String(it.value);
      row.append(name, track, val);
      if (it.title) row.title = it.title;
      box.append(row);
    }
    return box;
  }

  // 10. Сложенные столбцы А/Б/В по проектам: items [{ label, A, B, V }].
  function stacked(items, names) {
    const box = document.createElement('div');
    box.className = 'hbars stacked';
    const max = Math.max(1, ...items.map((x) => x.A + x.B + x.V));
    for (const it of items) {
      const row = document.createElement('div');
      row.className = 'hbar';
      const name = document.createElement('span');
      name.className = 'hbar-name';
      name.textContent = it.label;
      const track = document.createElement('span');
      track.className = 'hbar-track';
      for (const lv of ['A', 'B', 'V']) {
        if (!it[lv]) continue;
        const seg = document.createElement('i');
        seg.className = `seg seg-${lv}`;
        seg.style.width = `${(it[lv] / max) * 100}%`;
        seg.title = `${names[lv]}: ${it[lv]}`;
        track.append(seg);
      }
      const val = document.createElement('span');
      val.className = 'hbar-val';
      val.textContent = `${it.A}/${it.B}/${it.V}`;
      row.append(name, track, val);
      box.append(row);
    }
    return box;
  }

  // 4. Тепловая карта покрытия по файлам: items [{ label, value 0..100 }] - сетка клеток.
  function heat(items, opts = {}) {
    const box = document.createElement('div');
    box.className = 'heat';
    box.setAttribute('role', 'list');
    for (const it of items) {
      const c = document.createElement('button');
      c.type = 'button';
      c.className = 'heat-cell';
      c.setAttribute('role', 'listitem');
      c.style.setProperty('--cell', scoreColor(it.value));
      c.title = `${it.label}: ${it.value === null ? '-' : `${it.value} %`}`;
      c.setAttribute('aria-label', c.title);
      if (opts.onClick) c.addEventListener('click', () => opts.onClick(it));
      box.append(c);
    }
    return box;
  }

  // 7, 11. Линия по точкам: series [{ name, points: [number|null], color }], labels - подписи
  // по X (прореживаются, чтобы не налезали).
  function line(series, labels, opts = {}) {
    const W = opts.width || 560;
    const H = 220;
    const L = 46;
    const B = 34;
    const T = 14;
    const R = 14;
    const s = svg(W, H, 'line', opts.label);
    const all = series.flatMap((x) => x.points).filter((v) => v !== null && v !== undefined);
    const lo = opts.min !== undefined ? opts.min : Math.min(0, ...all);
    const hi = opts.max !== undefined ? opts.max : Math.max(1, ...all) * 1.1;
    const n = Math.max(1, labels.length - 1);
    const x = (i) => L + ((W - L - R) * i) / n;
    const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1));
    for (let k = 0; k <= 4; k++) {
      const v = lo + ((hi - lo) * k) / 4;
      s.append(node('line', { x1: L, x2: W - R, y1: y(v).toFixed(1), y2: y(v).toFixed(1), class: 'grid' }));
      s.append(node('text', { x: L - 6, y: y(v).toFixed(1), 'text-anchor': 'end', 'dominant-baseline': 'central', class: 'lbl' }, Math.round(v)));
    }
    const step = Math.max(1, Math.ceil(labels.length / Math.floor((W - L - R) / 70)));
    labels.forEach((lb, i) => {
      if (i % step !== 0 && i !== labels.length - 1) return;
      if (i !== labels.length - 1 && labels.length - 1 - i < step) return;
      s.append(node('text', { x: x(i).toFixed(1), y: H - 10, 'text-anchor': i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle', class: 'lbl x-lbl' }, lb));
    });
    for (const se of series) {
      const pts = se.points.map((v, i) => (v === null || v === undefined ? null : [x(i), y(v)])).filter(Boolean);
      if (pts.length === 0) continue;
      s.append(node('polyline', { points: pts.map((p) => p.map((q) => q.toFixed(1)).join(',')).join(' '), fill: 'none', stroke: se.color || 'var(--accent)', 'stroke-width': 2.5 }));
      for (const p of pts) s.append(node('circle', { cx: p[0].toFixed(1), cy: p[1].toFixed(1), r: 3, fill: se.color || 'var(--accent)' }));
    }
    return s;
  }

  // 9. Таблица «проекты x разделы» цветом: rows [{ label, cells: [value|null], onClick }].
  function table(cols, rows, opts = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'grid-table-wrap';
    const t = document.createElement('table');
    t.className = 'grid-table';
    const head = document.createElement('tr');
    for (const [i, c] of cols.entries()) {
      const th = document.createElement('th');
      th.scope = 'col';
      if (opts.onSort) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sort';
        b.textContent = c;
        if (opts.sorted === i) b.setAttribute('aria-sort', opts.desc ? 'descending' : 'ascending');
        b.addEventListener('click', () => opts.onSort(i));
        th.append(b);
      } else th.textContent = c;
      head.append(th);
    }
    const thead = document.createElement('thead');
    thead.append(head);
    t.append(thead);
    const body = document.createElement('tbody');
    for (const r of rows) {
      const tr = document.createElement('tr');
      const th = document.createElement('th');
      th.scope = 'row';
      if (r.onClick) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'linkish';
        b.textContent = r.label;
        b.addEventListener('click', r.onClick);
        th.append(b);
      } else th.textContent = r.label;
      tr.append(th);
      for (const v of r.cells) {
        const td = document.createElement('td');
        td.className = 'cell';
        td.style.setProperty('--cell', scoreColor(v));
        td.textContent = v === null || v === undefined ? '-' : String(v);
        tr.append(td);
      }
      body.append(tr);
    }
    t.append(body);
    wrap.append(t);
    return wrap;
  }

  // Раскладка плиток «квадратами» (squarified treemap): площадь пропорциональна value.
  function treemap(items, w, h) {
    const list = items.filter((it) => it.value > 0).sort((a, b) => b.value - a.value);
    const total = list.reduce((a, it) => a + it.value, 0);
    const out = [];
    if (!total || w <= 0 || h <= 0) return out;
    const scale = (w * h) / total;
    let rect = { x: 0, y: 0, w, h };
    let row = [];
    const worst = (r, side) => {
      const sum = r.reduce((a, it) => a + it.value * scale, 0);
      let m = 0;
      for (const it of r) {
        const area = it.value * scale;
        m = Math.max(m, Math.max((side * side * area) / (sum * sum), (sum * sum) / (side * side * area)));
      }
      return m;
    };
    const layoutRow = (r) => {
      const sum = r.reduce((a, it) => a + it.value * scale, 0);
      if (rect.w >= rect.h) {
        const cw = sum / rect.h;
        let yy = rect.y;
        for (const it of r) { const hh = (it.value * scale) / cw; out.push({ item: it, x: rect.x, y: yy, w: cw, h: hh }); yy += hh; }
        rect = { x: rect.x + cw, y: rect.y, w: rect.w - cw, h: rect.h };
      } else {
        const rh = sum / rect.w;
        let xx = rect.x;
        for (const it of r) { const ww = (it.value * scale) / rh; out.push({ item: it, x: xx, y: rect.y, w: ww, h: rh }); xx += ww; }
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

  // Подписи SVG - в настоящих пикселях экрана, не меньше 13 px при любой ширине графика
  // (ревью 30.10, Б17: viewBox масштабировал кегль - 9,5 px при окне 800, 20 px при 1280).
  // Кегль из CSS пересчитывается в единицы viewBox; подпись, вылезшая за рамку, сдвигается внутрь;
  // подписи оси, налезшие друг на друга, прореживаются (первая и последняя остаются).
  function fit(root) {
    for (const s of (root || document).querySelectorAll('svg.chart')) {
      const vb = s.viewBox && s.viewBox.baseVal;
      const w = s.getBoundingClientRect().width;
      if (!vb || !vb.width || !w) continue;
      const k = w / vb.width;
      const texts = [...s.querySelectorAll('text')];
      for (const t of texts) {
        if (!t.dataset.px) { t.style.fontSize = ''; t.dataset.px = String(Math.max(13, parseFloat(getComputedStyle(t).fontSize) || 13)); }
        t.style.fontSize = `${(Number(t.dataset.px) / k).toFixed(2)}px`;
      }
      for (const t of texts) {
        let b;
        try { b = t.getBBox(); } catch { continue; }
        let dx = 0;
        if (b.x < 1) dx = 1 - b.x;
        else if (b.x + b.width > vb.width - 1) dx = vb.width - 1 - (b.x + b.width);
        if (dx) t.setAttribute('x', (Number(t.getAttribute('x')) + dx).toFixed(1));
      }
      const axis = texts.filter((t) => t.classList.contains('x-lbl'));
      let prev = null;
      axis.forEach((t, i) => {
        t.style.display = '';
        const b = t.getBBox();
        if (prev && b.x < prev.b.x + prev.b.width + 4) {
          if (i !== axis.length - 1) { t.style.display = 'none'; return; }
          if (prev.i !== 0) prev.t.style.display = 'none';
          else { t.style.display = 'none'; return; }
        }
        prev = { t, b, i };
      });
    }
  }

  window.PSCharts = { treemap, ring, radar, bars, stacked, heat, line, table, scoreColor, fit };
}());
