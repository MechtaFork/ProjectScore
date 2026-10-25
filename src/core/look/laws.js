'use strict';
// Законы читаемости и доступности для любой страницы (этап 7). Функция выполняется в
// браузере (page.evaluate) и смотрит на то, что нарисовано: кегль, контраст WCAG AA по
// смешанным цветам фона, выход за окно, обрезанный текст, наложения текстов, мелкие касания
// на телефоне, кнопки без подписи, картинки без alt, поля без подписи.
// Возвращает [{ kind, label }].

/* c8 ignore start - выполняется внутри браузера, проверяется законами tests/look */
function pageLaws(opts) {
  const out = [];
  const mobile = !!(opts && opts.mobile);
  const parse = (c) => {
    const m = String(c).match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const blend = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const lum = (c) => {
    const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const white = { r: 255, g: 255, b: 255, a: 1 };
  const htmlBg = parse(getComputedStyle(document.documentElement).backgroundColor);
  const bodyBg = parse(getComputedStyle(document.body || document.documentElement).backgroundColor);
  let base = white;
  if (htmlBg && htmlBg.a > 0) base = blend(htmlBg, base);
  if (bodyBg && bodyBg.a > 0) base = blend(bodyBg, base);
  const visible = (el) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.1) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  // Фон под элементом - картинка или градиент: контраст по цвету не посчитать честно.
  const imageUnder = (el) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) if (getComputedStyle(n).backgroundImage !== 'none') return true;
    return false;
  };
  const label = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.split(/\s+/)[0]}` : ''} "${(el.textContent || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 30)}"`;
  const vw = document.documentElement.clientWidth;
  // Ширина окна - из opts (на телефоне браузер растягивает «окно» под широкую страницу).
  const winW = (opts && opts.width) || window.innerWidth;
  const meta = document.querySelector('meta[name="viewport"]');
  if (mobile && !meta) out.push({ kind: 'viewport', label: 'meta viewport' });
  else if (document.documentElement.scrollWidth > winW + 1) out.push({ kind: 'scroll', label: `${document.documentElement.scrollWidth} > ${winW}` });
  const texts = [];
  const all = [...(document.body || document.documentElement).querySelectorAll('*')].slice(0, 4000);
  for (const el of all) {
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'svg', 'SVG'].includes(el.tagName) || el.closest('svg')) continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own || !visible(el)) continue;
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize);
    if (size < 13) out.push({ kind: 'font', label: `${size}px ${label(el)}` });
    if (!imageUnder(el)) {
      let bg = base;
      const chain = [];
      for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0) chain.push(c);
      }
      for (const c of chain.reverse()) bg = blend(c, bg);
      const fgc = parse(cs.color);
      if (fgc) {
        const fg = blend(fgc, bg);
        const bold = Number(cs.fontWeight) >= 700;
        const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
        const k = ratio(fg, bg);
        if (k < need) out.push({ kind: 'contrast', label: `${k.toFixed(2)} < ${need} ${label(el)}` });
      }
    }
    const r = el.getBoundingClientRect();
    if (r.right > vw + 1 || r.left < -1) out.push({ kind: 'out', label: label(el) });
    if (cs.overflow !== 'visible' && cs.textOverflow !== 'clip' && el.scrollWidth > el.clientWidth + 1 && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') out.push({ kind: 'cut', label: label(el) });
    texts.push({ el, r });
  }
  // Наложения текстов: два текстовых элемента, ни один не внутри другого, пересекаются.
  const cross = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const t = texts.slice(0, 600);
  for (let i = 0; i < t.length; i++) {
    for (let j = i + 1; j < t.length; j++) {
      if (t[i].el.contains(t[j].el) || t[j].el.contains(t[i].el)) continue;
      if (cross(t[i].r, t[j].r)) { out.push({ kind: 'overlap', label: `${label(t[i].el)} / ${label(t[j].el)}` }); if (out.length > 300) return out; }
    }
  }
  // Доступность.
  const named = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('aria-labelledby') || el.textContent || el.value || (el.querySelector('img[alt]') && el.querySelector('img[alt]').alt) || '').trim().length > 0;
  for (const el of document.querySelectorAll('button, a[href], [role="button"], input[type="button"], input[type="submit"]')) {
    if (!visible(el)) continue;
    if (!named(el)) out.push({ kind: 'unnamed', label: label(el) });
    if (mobile) {
      const r = el.getBoundingClientRect();
      if ((r.width < 44 || r.height < 44) && getComputedStyle(el).display !== 'inline') out.push({ kind: 'tap', label: `${Math.round(r.width)}x${Math.round(r.height)} ${label(el)}` });
    }
  }
  for (const img of document.querySelectorAll('img')) if (visible(img) && !img.hasAttribute('alt')) out.push({ kind: 'alt', label: img.getAttribute('src') || 'img' });
  for (const inp of document.querySelectorAll('input:not([type="hidden"]):not([type="button"]):not([type="submit"]), select, textarea')) {
    if (!visible(inp)) continue;
    const id = inp.id;
    const has = inp.getAttribute('aria-label') || inp.getAttribute('placeholder') || inp.getAttribute('title') || (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)) || inp.closest('label');
    if (!has) out.push({ kind: 'field', label: label(inp) });
  }
  return out;
}
/* c8 ignore stop */

module.exports = { pageLaws };
