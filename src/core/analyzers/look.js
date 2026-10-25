'use strict';
// Раздел «Вид» (этап 7). Без прогона: есть ли у проекта законы читаемости в тестах и
// доступность разметки страниц (кнопки без подписи, картинки без alt, поля без подписи).
// С прогоном «Снять вид» (look/web-run.js): снимки страниц без экрана в 3 размерах и двух
// схемах и законы по нарисованному. Окна Qt / WPF / Electron без своего способа снять их
// невидимо - «не проверено»: видимые окна ProjectScore не открывает.

const path = require('path');
const { finding, check, sectionResult } = require('../format');
const { section } = require('../sections');
const { register } = require('../messages');
const { ctxOf } = require('../context');
const webRun = require('../look/web-run');

const LAW_RE = /contrast|readab|font.?size|overlap|контраст|читаем|кегл|наложен|cut text|обрез/i;
const KINDS = {
  contrast: { level: 'B', ru: 'контраст ниже WCAG AA', en: 'contrast below WCAG AA' },
  font: { level: 'V', ru: 'шрифт меньше 13 px', en: 'font under 13 px' },
  scroll: { level: 'B', ru: 'страница шире окна (боковая прокрутка)', en: 'page wider than the window (side scroll)' },
  out: { level: 'B', ru: 'текст за краем окна', en: 'text outside the window' },
  cut: { level: 'V', ru: 'обрезанный текст', en: 'cut text' },
  overlap: { level: 'B', ru: 'тексты налезают друг на друга', en: 'texts overlap' },
  tap: { level: 'V', ru: 'мелкие касания на телефоне (меньше 44 px)', en: 'small touch targets on a phone (under 44 px)' },
  unnamed: { level: 'B', ru: 'кнопки и ссылки без подписи', en: 'buttons and links without a name' },
  alt: { level: 'V', ru: 'картинки без alt', en: 'images without alt' },
  field: { level: 'V', ru: 'поля ввода без подписи', en: 'inputs without a label' },
  viewport: { level: 'B', ru: 'нет meta viewport - на телефоне страница мелкая', en: 'no meta viewport - the page is tiny on a phone' },
};

register({
  messages: {
    'look.problem': {
      ru: { title: 'Вид: {what} ({count})', why: 'Так выглядит нарисованная страница в headless-браузере (размеры {sizes}, схемы {schemes}).', fix: 'Исправить, например: {list}.' },
      en: { title: 'Look: {what} ({count})', why: 'This is how the rendered page looks in a headless browser (sizes {sizes}, schemes {schemes}).', fix: 'Fix, for example: {list}.' },
    },
    'look.errors': {
      ru: { title: 'Ошибки JavaScript при открытии страницы: {count}', why: 'Страница падает или пишет ошибки в консоль сразу после загрузки.', fix: 'Открыть консоль браузера и починить: {list}.' },
      en: { title: 'JavaScript errors when the page opens: {count}', why: 'The page crashes or logs errors right after loading.', fix: 'Open the browser console and fix: {list}.' },
    },
    'look.a11y': {
      ru: { title: 'Доступность разметки: {what} ({count})', why: 'Экранный диктор и клавиатура не поймут элемент без подписи.', fix: 'Добавить подпись (aria-label, alt, <label>): {list}.' },
      en: { title: 'Markup accessibility: {what} ({count})', why: 'Screen readers and keyboard users cannot tell what an unnamed element does.', fix: 'Add a name (aria-label, alt, <label>): {list}.' },
    },
    'look.noLaws': {
      ru: { title: 'Нет законов читаемости в тестах', why: 'У проекта есть окна, но никакой тест не проверяет кегль, контраст и наложения - Алексей заметит раньше тестов.', fix: 'Добавить законы вида: кегль >= 13 px, контраст WCAG AA по нарисованному, нет наложений и обрезки, узкое окно, обе темы.' },
      en: { title: 'No readability laws in the tests', why: 'The project has windows but no test checks font size, contrast and overlaps.', fix: 'Add look laws: font >= 13 px, WCAG AA contrast on the rendered page, no overlaps or cut text, narrow window, both themes.' },
    },
  },
  checks: {
    lookLaws: { ru: 'Законы читаемости в тестах проекта', en: 'Readability laws in the project tests' },
    markup: { ru: 'Подписи кнопок, alt, подписи полей', en: 'Button names, alt, input labels' },
    screens: { ru: 'Снимки без экрана: читаемость и раскладка', en: 'Headless snapshots: readability and layout' },
    jsErrors: { ru: 'Страница открывается без ошибок', en: 'The page opens without errors' },
  },
  notes: {
    'press-look': { ru: 'по кнопке «Снять вид»', en: 'press "Check the look"' },
    'no-hook': { ru: 'окно {ui} невидимо снять нечем - видимые окна не открываем', en: 'no way to snapshot the {ui} window invisibly - visible windows are never opened' },
    'no-pages': { ru: 'нет страниц HTML', en: 'no HTML pages' },
    'no-ui': { ru: 'у проекта нет окон', en: 'the project has no windows' },
  },
});

function list(items, max = 3) {
  return items.slice(0, max).join(', ') + (items.length > max ? ', ...' : '');
}

// Какие окна у проекта: web, qt, wpf, electron (может быть несколько).
function uiKinds(ctx) {
  const files = ctx.own();
  const kinds = new Set();
  if (webRun.entryPages(files).length) kinds.add('web');
  if (files.some((f) => f.endsWith('.xaml'))) kinds.add('WPF');
  for (const f of files.filter((x) => x.endsWith('.py')).slice(0, 400)) {
    if (/^\s*(from|import)\s+(PySide6|PyQt5|PyQt6)\b/m.test(ctx.read(f) || '')) { kinds.add('Qt'); break; }
  }
  if (files.some((f) => path.posix.basename(f) === 'package.json' && /"electron"/.test(ctx.read(f) || ''))) kinds.add('Electron');
  return kinds;
}

// Разметка HTML: кнопки без подписи, img без alt, поля без подписи (только чтение файлов).
function markup(ctx) {
  const problems = { unnamed: [], alt: [], field: [] };
  for (const f of webRun.entryPages(ctx.own())) {
    const html = ctx.read(f) || '';
    const at = (i) => `${f}:${html.slice(0, i).split('\n').length}`;
    for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
      const inner = m[2].replace(/<[^>]+>/g, '').trim();
      // Кнопку с id обычно подписывает скрипт страницы - её проверяет снимок без экрана.
      if (!inner && !/aria-label|title=|data-i18n|\sid=/i.test(m[1]) &&!/<img[^>]+alt="[^"]+"/i.test(m[2])) problems.unnamed.push(at(m.index));
    }
    for (const m of html.matchAll(/<img\b([^>]*)>/gi)) if (!/\balt=/i.test(m[1])) problems.alt.push(at(m.index));
    for (const m of html.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)) {
      const a = m[2];
      if (/type=["']?(hidden|button|submit|checkbox|radio)/i.test(a)) continue;
      const id = (a.match(/\bid=["']([^"']+)/) || [])[1];
      if (/aria-label|placeholder|title=|data-i18n/i.test(a) || (id && new RegExp(`for=["']${id}["']`).test(html))) continue;
      problems.field.push(at(m.index));
    }
  }
  return problems;
}

// opts.lookRun - результат look/web-run.js (по кнопке).
function analyze(root, opts = {}) {
  const ctx = ctxOf(root, opts);
  const kinds = uiKinds(ctx);
  const s = section('look');
  if (kinds.size === 0) return sectionResult('look', s.weight, [check('screens', 'na', 'no-ui')], []);
  const checks = [];
  const findings = [];
  const tests = ctx.own().filter((f) => /(^|\/)(tests?|__tests__)\//.test(f) || /\.(test|spec)\.[cm]?[jt]s$/.test(f));
  const hasLaws = tests.some((f) => LAW_RE.test(ctx.read(f) || ''));
  if (!hasLaws) findings.push(finding('V', 'look.noLaws'));
  checks.push(check('lookLaws', hasLaws ? 'ok' : 'fail'));

  if (kinds.has('web')) {
    const mk = markup(ctx);
    const bad = Object.entries(mk).filter(([, v]) => v.length);
    for (const [kind, where] of bad) {
      findings.push(finding(kind === 'unnamed' ? 'B' : 'V', 'look.a11y', { file: where[0].split(':')[0], line: Number(where[0].split(':')[1]), params: { what: { ru: KINDS[kind].ru, en: KINDS[kind].en }, count: where.length, list: list(where) } }));
    }
    checks.push(check('markup', bad.length ? 'fail' : 'ok'));
  }

  const run = opts.lookRun;
  if (run && run.ran) {
    const byKind = new Map();
    for (const p of run.problems) {
      const k = byKind.get(p.kind) || { items: new Map(), sizes: new Set(), schemes: new Set() };
      if (!k.items.has(p.label)) k.items.set(p.label, p);
      k.sizes.add(p.size);
      k.schemes.add(p.scheme);
      byKind.set(p.kind, k);
    }
    const SCHEME = { light: { ru: 'светлая', en: 'light' }, dark: { ru: 'тёмная', en: 'dark' } };
    const sch = (s, lang) => (SCHEME[s] ? SCHEME[s][lang] : s);
    for (const [kind, k] of byKind) {
      const info = KINDS[kind] || { level: 'V', ru: kind, en: kind };
      const items = [...k.items.values()];
      const listOf = (lang) => list(items.map((p) => `${p.label} (${p.size}, ${sch(p.scheme, lang)})`));
      findings.push(finding(info.level, 'look.problem', {
        params: {
          what: { ru: info.ru, en: info.en }, count: items.length, list: { ru: listOf('ru'), en: listOf('en') },
          sizes: [...k.sizes].join(', '), schemes: { ru: [...k.schemes].map((s) => sch(s, 'ru')).join(', '), en: [...k.schemes].map((s) => sch(s, 'en')).join(', ') },
        },
      }));
    }
    checks.push(check('screens', byKind.size ? 'fail' : 'ok'));
    const errs = [...new Set(run.errors.map((e) => `${e.page}: ${e.text}`))];
    if (errs.length) findings.push(finding('B', 'look.errors', { params: { count: errs.length, list: list(errs, 2) } }));
    checks.push(check('jsErrors', errs.length ? 'fail' : 'ok'));
  } else if (kinds.has('web')) {
    checks.push(check('screens', 'skip', 'press-look'));
  } else {
    checks.push(check('screens', 'skip', 'no-hook', { ui: [...kinds].join(', ') }));
  }
  const res = sectionResult('look', s.weight, checks, findings);
  res.ui = [...kinds];
  if (run && run.shots) res.shots = run.shots.map((x) => ({ page: x.page, size: x.size, scheme: x.scheme, file: x.file }));
  return res;
}

module.exports = { analyze, uiKinds, markup, KINDS };
