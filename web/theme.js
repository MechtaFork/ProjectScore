// Темы оформления ProjectScore (П-030; модуль - копия web/compiler/theme.js Хаба, П-592, через FormatBox): список, выбор, перенос старого выбора, эффекты и память о выборе.
// Те же 10 тем, что в Paint Pro и калькуляторах (выбор Алексея 11.12.2026). Цвета - в themes.css (блок пишет
// tools/themes/export.mjs репо Paint), подача - в presentation.css. Логика без обращения к DOM напрямую
// (элемент, хранилище и документ передаются) - модуль проверяется в Node (tests/core/theme.test.js).
// Ключ хранилища - атрибут data-key у <script> (ProjectScore: projectscore-theme), иначе 'hub-theme'.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AppTheme = factory();
// В Node без module (ES-модуль) - globalThis.AppTheme
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

// themes-10:meta:begin - пишет tools/themes/export.mjs (репо Paint), руками не править
  const THEMES = [
    { id: 'emerald-glass', name: 'Изумрудное стекло', en: 'Emerald glass', note: 'Зелёное стекло на тёмном, мягкий градиент', noteEn: 'Green glass on dark, soft gradient', style: 'modern', fx: [], light: false, sw: ['#04140f', '#e9fff6', '#34d399'] },
    { id: 'sunset', name: 'Закат', en: 'Sunset', note: 'Тёплое стекло: коралл и сливовый вечер', noteEn: 'Warm glass: coral and a plum evening', style: 'modern', fx: [], light: false, sw: ['#1a0f1f', '#fff0f3', '#ff7a59'] },
    { id: 'ocean-glass', name: 'Океан', en: 'Ocean', note: 'Синее стекло, голубой акцент', noteEn: 'Blue glass, light-blue accent', style: 'modern', fx: [], light: false, sw: ['#061520', '#e8f7ff', '#38bdf8'] },
    { id: 'cotton', name: 'Хлопок', en: 'Cotton', note: 'Светлая, почти без цвета, чёрный акцент', noteEn: 'Light, almost colourless, black accent', style: 'modern', fx: [], light: true, sw: ['#f7f7f7', '#1c1c1c', '#2b2b2b'] },
    { id: 'brand-dark', name: 'MechtaFork тёмная', en: 'MechtaFork dark', note: 'Цвета MechtaFork: тёмная хвоя и янтарь', noteEn: 'MechtaFork colours: dark pine and amber', style: 'brand', fx: [], light: false, sw: ['#0f1a1c', '#e9efe8', '#f2a93b'] },
    { id: 'winter-night', name: 'Зимняя ночь', en: 'Winter night', note: 'Холодное стекло, снег и иней (выключаются)', noteEn: 'Cold glass, snow and frost (can be switched off)', style: 'winter', fx: ['snow', 'frost'], light: false, sw: ['#0a1626', '#f6fbff', '#8fdcff'] },
    { id: 'oled', name: 'OLED-чёрная', en: 'OLED black', note: 'Чистый чёрный для тёмной комнаты и OLED', noteEn: 'Pure black for a dark room and OLED', style: 'modern', fx: [], light: false, sw: ['#000000', '#f2f2f2', '#3d8bff'] },
    { id: 'term-amber', name: 'Терминал: янтарь', en: 'Amber terminal', note: 'Янтарный монитор, развёртка (выключается)', noteEn: 'Amber monitor, scanlines (can be switched off)', style: 'crt', fx: ['scan'], light: false, sw: ['#120a00', '#ffb84d', '#ffb000'] },
    { id: 'mac84', name: 'Макинтош 84', en: 'Macintosh 84', note: 'Чёрно-белый Макинтош 1984 года', noteEn: 'Black and white Macintosh of 1984', style: 'mac84', fx: [], light: true, sw: ['#ffffff', '#000000', '#000000'] },
    { id: 'retro95', name: 'Ретро 95', en: 'Retro 95', note: 'Объёмные серые кнопки, как в Windows 95', noteEn: 'Bevelled grey buttons, as in Windows 95', style: 'win95', fx: [], light: true, sw: ['#c0c0c0', '#000000', '#000080'] }
  ];
  const DEFAULT = 'brand-dark';
  const MIGRATE = { glass: 'emerald-glass', formal: 'brand-dark', light: 'cotton', night: 'oled', warm: 'sunset', dark: 'brand-dark' };
// themes-10:meta:end
  const DATA = (typeof document !== 'undefined' && document.currentScript && document.currentScript.dataset) || {};
  const STORAGE_KEY = DATA.key || 'hub-theme';
  const FX_KEY = STORAGE_KEY + '-fx';
  // Старое место выбора: до 10 тем Медиаплеер и Файловый менеджер хранили тему полем theme в своей записи настроек
  // (JSON). data-legacy у <script> - ключ этой записи; читается, только пока своего ключа темы ещё нет.
  const LEGACY_KEY = DATA.legacy || '';

  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  /**
   * Сохранённое имя -> тема. Новое имя - как есть; старые пять (до 2.0: glass, formal, light, night, warm)
   * переходят в ближайшую новую; неизвестное, пустое или битое - тема по умолчанию.
   */
  function normalize(id) {
    const s = String(id == null ? '' : id).trim();
    if (THEMES.some((t) => t.id === s)) return s;
    const low = s.toLowerCase();
    return has(MIGRATE, low) ? MIGRATE[low] : DEFAULT;
  }

  function find(id) {
    const n = normalize(id);
    return THEMES.find((t) => t.id === n);
  }

  /** Тема, которая сейчас стоит на элементе <html>. */
  function current(el) {
    return normalize(el.getAttribute('data-theme'));
  }

  function put(el, theme) {
    el.setAttribute('data-theme', theme.id);
    el.setAttribute('data-style', theme.style);
    if (el.classList) el.classList.toggle('theme-light', theme.light);
  }

  /**
   * Поставить тему на элемент и запомнить. Хранилище может быть недоступно или бросать (приватный режим,
   * запрет) - тема всё равно применяется, просто не переживёт перезапуск.
   */
  function apply(el, id, storage) {
    const theme = find(id);
    put(el, theme);
    try { if (storage) storage.setItem(STORAGE_KEY, theme.id); } catch (_) { /* не беда */ }
    return theme.id;
  }

  /**
   * Вернуть запомненную тему при запуске. Пишет только тогда, когда сохранённое имя пришлось поменять
   * (старая тема перешла в новую, мусор - в тему по умолчанию): второй запуск уже ничего не переносит.
   */
  function restore(el, storage, legacyKey = LEGACY_KEY) {
    let saved = null;
    try { saved = storage ? storage.getItem(STORAGE_KEY) : null; } catch (_) { saved = null; }
    if (saved === null) saved = legacyTheme(storage, legacyKey);
    const theme = find(saved);
    put(el, theme);
    if (saved !== null && saved !== theme.id) {
      try { storage.setItem(STORAGE_KEY, theme.id); } catch (_) { /* не беда */ }
    }
    return theme.id;
  }

  /** Тема из старой записи настроек (JSON с полем theme) или null: записи нет, она битая или поле не строка. */
  function legacyTheme(storage, key) {
    if (!key || !storage) return null;
    try {
      const o = JSON.parse(storage.getItem(key));
      return o && typeof o.theme === 'string' ? o.theme : null;
    } catch (_) { return null; }
  }

  // ---- эффекты (снег, иней, развёртка): один выключатель на все темы, по умолчанию включены ----

  function fxEnabled(storage) {
    try { return !storage || storage.getItem(FX_KEY) !== '0'; } catch (_) { return true; }
  }

  function setFxEnabled(storage, on) {
    try { if (storage) storage.setItem(FX_KEY, on ? '1' : '0'); } catch (_) { /* не беда */ }
    return !!on;
  }

  /** Классы слоя эффектов для темы: пусто, если эффекты выключены или у темы их нет. */
  function fxClasses(id, on) {
    return on ? find(id).fx.map((f) => 'fx-' + f) : [];
  }

  /**
   * Объединение прямоугольников в непересекающиеся: сетка по всем краям, занятые клетки, слитые в полосы по строкам.
   * Нужно правилу чётно-нечётно: две перекрытые дыры (список файлов поверх редактора в узком окне) иначе закрывают
   * друг друга, и эффект снова виден в месте перекрытия.
   */
  function unionRects(rects) {
    const ok = (rects || []).filter((b) => b.right > b.left && b.bottom > b.top);
    if (ok.length < 2) return ok;
    const xs = [...new Set(ok.flatMap((b) => [b.left, b.right]))].sort((a, b) => a - b);
    const ys = [...new Set(ok.flatMap((b) => [b.top, b.bottom]))].sort((a, b) => a - b);
    const out = [];
    for (let j = 0; j + 1 < ys.length; j++) {
      const cy = (ys[j] + ys[j + 1]) / 2;
      let run = null;
      for (let i = 0; i + 1 < xs.length; i++) {
        const cx = (xs[i] + xs[i + 1]) / 2;
        const hit = ok.some((b) => cx > b.left && cx < b.right && cy > b.top && cy < b.bottom);
        if (hit && run) run.right = xs[i + 1];
        else if (hit) run = { left: xs[i], top: ys[j], right: xs[i + 1], bottom: ys[j + 1] };
        if (!hit && run) { out.push(run); run = null; }
      }
      if (run) out.push(run);
    }
    return out;
  }

  /**
   * clip-path слоя размером w x h с дырами-прямоугольниками {left, top, right, bottom} (координаты слоя):
   * чётно-нечётное правило вырезает каждую дыру. Пустые и вывернутые прямоугольники пропускаются.
   */
  function fxClipPath(w, h, holes) {
    const r = (v) => Math.round(v * 10) / 10;
    const pts = ['0 0', `${r(w)}px 0`, `${r(w)}px ${r(h)}px`, `0 ${r(h)}px`, '0 0'];
    for (const b of holes || []) {
      if (!(b.right > b.left && b.bottom > b.top)) continue;
      const [x0, y0, x1, y1] = [r(b.left), r(b.top), r(b.right), r(b.bottom)];
      pts.push(`${x0}px ${y0}px`, `${x0}px ${y1}px`, `${x1}px ${y1}px`, `${x1}px ${y0}px`, `${x0}px ${y0}px`, '0 0');
    }
    return `polygon(evenodd, ${pts.join(', ')})`;
  }

  /** Название и подсказка темы на языке интерфейса ('ru' | 'en'). */
  function label(id, lang) {
    const t = find(id);
    return lang === 'en' ? { name: t.en, note: t.noteEn } : { name: t.name, note: t.note };
  }

  /**
   * Слой эффектов (doc - document): создать первым ребёнком host (селектор, по умолчанию body), поставить
   * классы темы, вырезать дыры над рабочей областью holes (селекторы). html.no-fx - выключено.
   */
  function applyFx(doc, storage, holes, host) {
    const shell = doc.querySelector(host || 'body');
    if (!shell) return null;
    let layer = doc.getElementById('fx-layer');
    if (!layer) {
      layer = doc.createElement('div');
      layer.id = 'fx-layer';
      layer.setAttribute('aria-hidden', 'true');
      shell.insertBefore(layer, shell.firstChild);
    }
    const on = fxEnabled(storage);
    doc.documentElement.classList.toggle('no-fx', !on);
    layer.className = fxClasses(current(doc.documentElement), on).join(' ');
    const box = shell.getBoundingClientRect();
    const rects = [];
    for (const sel of holes || []) {
      for (const el of doc.querySelectorAll(sel)) {
        const b = el.getBoundingClientRect();
        if (b.width > 0 && b.height > 0) rects.push({ left: b.left - box.left, top: b.top - box.top, right: b.right - box.left, bottom: b.bottom - box.top });
      }
    }
    layer.style.clipPath = fxClipPath(box.width, box.height, unionRects(rects));
    return layer;
  }

  function storage() {
    try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (_) { return null; }
  }

  // В окне приложения тема ставится сразу, пока грузится <head>: иначе окно на мгновение показывалось бы
  // темой по умолчанию и только потом перекрашивалось.
  // data-manual у <script> (оболочка Хаба): тему ставит сама страница из своих настроек - здесь не трогать.
  if (typeof document !== 'undefined' && document.documentElement && !('manual' in DATA)) {
    restore(document.documentElement, storage());
  }

  return {
    THEMES, DEFAULT, MIGRATE, STORAGE_KEY, FX_KEY, LEGACY_KEY,
    normalize, find, current, apply, restore, legacyTheme, storage, label,
    fxEnabled, setFxEnabled, fxClasses, fxClipPath, unionRects, applyFx,
  };
});
