'use strict';
// Законы страницы в headless Chromium: работа, пять тем, два языка, узкое окно,
// читаемость (кегль >= 13 px, контраст WCAG AA по нарисованным цветам), без наложений и
// обрезки, без горизонтальной прокрутки. Кадры - в test-results/shots (смотреть глазами).

const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { start } = require('../../src/server/server');
const { QUIET, fixtureRepo, tmpDir, rm, writeFiles } = require('../core/helpers');

// 10 тем Paint в порядке выбора Алексея (П-030; источник - web/theme.js, цвета пишет экспорт Paint)
const THEMES = ['emerald-glass', 'sunset', 'ocean-glass', 'cotton', 'brand-dark', 'winter-night', 'oled', 'term-amber', 'mac84', 'retro95'];
const SIZES = [{ width: 360, height: 740 }, { width: 1280, height: 800 }];
const SHOTS = path.join(__dirname, '..', '..', 'test-results', 'shots');

let server;
let base;
let root;

test.beforeAll(async () => {
  root = tmpDir('ps-e2e-');
  const projects = path.join(root, 'Projects');
  fixtureRepo('good', ['v1.2.0'], path.join(projects, 'Apps', 'GoodApp'));
  fixtureRepo('dash', [], path.join(projects, 'Apps', 'DashApp'));
  fixtureRepo('version-mismatch', [], path.join(projects, 'Web', 'A_very_long_project_name_that_must_wrap_nicely_in_a_narrow_window'));
  // Python-проект вне папки проектов (в списке не виден, открывается по пути) - для прогона.
  writeFiles(path.join(root, 'Elsewhere', 'PyCalc'), {
    'calc/__init__.py': '', 'calc/core/__init__.py': '',
    'calc/core/calc.py': ['def clamp(x, lo, hi):', '    if x < lo:', '        return lo', '    if x > hi:', '        return hi', '    return x', ''].join('\n'),
    'tests/__init__.py': '',
    'tests/test_calc.py': ['from calc.core.calc import clamp', '', '', 'def test_low():', '    assert clamp(-1, 0, 9) == 0', '', '', 'def test_mid():', '    assert clamp(5, 0, 9) == 5', ''].join('\n'),
  });
  // Проект с дюжиной файлов разного размера - для плиток раздела «Код».
  const tileFiles = {};
  for (let i = 0; i < 12; i++) {
    const ifs = Array.from({ length: i * 3 }, (_, k) => `  if (x === ${k}) { return ${k}; }`).join('\n');
    tileFiles[`src/module_with_a_long_name_${i}.js`] = `function f${i}(x) {\n${ifs}\n${'  x += 1;\n'.repeat(10 + i * 25)}  return x;\n}\nmodule.exports = { f${i} };\n`;
  }
  writeFiles(path.join(root, 'Elsewhere', 'Tiles'), tileFiles);
  // Маленькая страница - для снимков вида.
  writeFiles(path.join(root, 'Elsewhere', 'WebPage'), {
    'index.html': '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Demo</title><style>body{background:#fff;color:#111;font:16px sans-serif} .pale{color:#bbb}</style></head><body><h1>Demo page</h1><p class="pale">Pale text</p><button>Go</button></body></html>',
  });
  writeFiles(root, { 'catalog.json': JSON.stringify([{ name: 'GoodApp', title_ru: 'Хороший образец', local: 'Projects\\Apps\\GoodApp' }]) });
  server = await start({ port: 0, projectsRoot: projects, owners: ['MechtaFork'], skip: [], catalogFile: path.join(root, 'catalog.json'), installAllFile: null, ...QUIET });
  base = `http://127.0.0.1:${server.address().port}/`;
  fs.mkdirSync(SHOTS, { recursive: true });
});

test.afterAll(async () => {
  if (server) await new Promise((r) => server.close(r));
  rm(root);
});

test.beforeEach(async ({ page }) => {
  // Захват указателя зажимает курсор Алексея даже из headless - заглушка и счётчик.
  await page.addInitScript(() => {
    window.__plCalls = 0;
    Element.prototype.requestPointerLock = function () { window.__plCalls += 1; return Promise.resolve(); };
    document.exitPointerLock = function () { window.__plCalls += 1; };
  });
});

test.afterEach(async ({ page }) => {
  expect(await page.evaluate(() => window.__plCalls)).toBe(0);
  expect(await page.evaluate(() => document.pointerLockElement)).toBeNull();
});

async function open(page, opts = {}) {
  if (opts.size) await page.setViewportSize(opts.size);
  await page.goto(base);
  if (opts.theme || opts.lang) {
    await page.evaluate(({ theme, lang }) => {
      if (theme) window.ProjectScoreApp.setTheme(theme);
      if (lang) window.ProjectScoreApp.setLang(lang);
    }, opts);
  }
  await expect(page.locator('#projects li')).toHaveCount(3);
}

async function scoreProject(page, name) {
  await page.locator('#projects button', { hasText: name }).click();
  await expect(page.locator('[data-details="docs"]')).toBeVisible();
}

// Все нарушения читаемости и раскладки на текущем кадре.
async function lookProblems(page) {
  return page.evaluate(() => {
    const out = [];
    const parse = (c) => {
      // color-mix() Chrome отдаёт как color(srgb r g b / a) с долями 0-1 - тоже цвет (П-030: токены страницы из смесей)
      const cm = String(c).match(/color\(srgb ([^)]+)\)/);
      if (cm) { const q = cm[1].split(/[\s/]+/).filter(Boolean).map(Number); return { r: q[0] * 255, g: q[1] * 255, b: q[2] * 255, a: q.length > 3 ? q[3] : 1 }; }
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
    const baseColor = parse(getComputedStyle(document.body).backgroundColor);
    const visible = (el) => {
      for (let n = el; n; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.99) return false;
        if (n.hidden) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`horizontal scroll ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    const all = [...document.body.querySelectorAll('*')];
    for (const el of all) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const isField = el.tagName === 'INPUT' && el.value;
      if ((!own && !isField) || !visible(el) || el.closest('svg')) continue; // подписи графиков - свой закон chartLabelProblems
      const cs = getComputedStyle(el);
      const size = parseFloat(cs.fontSize);
      const label = `${el.tagName.toLowerCase()}.${el.className || el.id} "${(el.textContent || el.value).trim().slice(0, 30)}"`;
      if (size < 13) out.push(`font ${size}px: ${label}`);
      let bg = baseColor;
      const chain = [];
      for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0) chain.push(c);
      }
      for (const c of chain.reverse()) bg = blend(c, bg);
      const fg = blend(parse(cs.color), bg);
      const bold = Number(cs.fontWeight) >= 700;
      const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
      const k = ratio(fg, bg);
      if (k < need) out.push(`contrast ${k.toFixed(2)} < ${need}: ${label}`);
      const r = el.getBoundingClientRect();
      if (r.right > vw + 1 || r.left < -1) out.push(`out of window: ${label}`);
      if (cs.overflow !== 'visible' && el.scrollWidth > el.clientWidth + 1 && el.tagName !== 'INPUT') out.push(`cut text: ${label}`);
      // Текст вылез за свой блок (длинное слово без переноса), даже если ничего не обрезано.
      if (cs.display !== 'inline' && el.tagName !== 'INPUT' && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) out.push(`text sticks out: ${label}`);
    }
    // Наложения: соседние элементы шапки, формы и строк разделов.
    const boxes = (sel) => [...document.querySelectorAll(sel)].filter(visible).map((e) => ({ e, r: e.getBoundingClientRect() }));
    const cross = (a, b) => a.r.left < b.r.right - 0.5 && b.r.left < a.r.right - 0.5 && a.r.top < b.r.bottom - 0.5 && b.r.top < a.r.bottom - 0.5;
    const groups = [['.brand h1', '.brand .ver', '#lang', '#theme-btn'], ['#path', '#submit']];
    for (const g of groups) {
      const items = g.flatMap(boxes);
      for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) if (cross(items[i], items[j])) out.push(`overlap: ${g[i]} / ${g[j]}`);
    }
    // Панели не слипаются: между соседними не меньше 8 px.
    for (const list of [document.querySelector('.content'), document.getElementById('result')]) {
      const kids = [...list.children].filter(visible).map((e) => e.getBoundingClientRect());
      for (let i = 1; i < kids.length; i++) {
        if (kids[i].top - kids[i - 1].bottom < 8) out.push(`panels too close: ${list.className || list.id} #${i}`);
      }
    }
    for (const row of document.querySelectorAll('.sec')) {
      const n = row.querySelector('.name');
      const v = row.querySelector('.val');
      if (n && v && cross({ r: n.getBoundingClientRect() }, { r: v.getBoundingClientRect() })) out.push(`overlap in section ${row.dataset.section}`);
    }
    for (const f of document.querySelectorAll('.finding')) {
      const chip = f.querySelector('.lvl');
      const t = f.querySelector('.f-title');
      if (chip && t && cross({ r: chip.getBoundingClientRect() }, { r: t.getBoundingClientRect() })) out.push(`overlap in finding ${f.dataset.rule}`);
    }
    return out;
  });
}

test('page opens with the project list, version and a welcome card', async ({ page }) => {
  await open(page);
  await expect(page.locator('#ver')).toHaveText(/^v\d+\.\d+\.\d+$/);
  await expect(page.locator('#count')).toHaveText('3');
  await expect(page.locator('#projects button').first()).toContainText('DashApp');
  await expect(page.locator('#projects button', { hasText: 'Хороший образец' })).toContainText('Apps/GoodApp');
  await expect(page.locator('.welcome h2')).toHaveText('Выберите проект');
});

test('clicking a project scores it: sections with findings, health and memory without score, other sections not checked', async ({ page }) => {
  await open(page);
  await scoreProject(page, 'DashApp');
  await expect(page.locator('#path')).toHaveValue(/DashApp$/);
  await expect(page.locator('.sec[data-section="docs"] .val')).toHaveText('90/100');
  await expect(page.locator('.sec .val.none')).toHaveCount(3);
  await expect(page.locator('.sec[data-section="code"] .val')).toContainText('не проверено');
  await expect(page.locator('.sec[data-section="tests"] .val')).toHaveText('70/100');
  await expect(page.locator('.sec[data-section="security"] .val')).toHaveText('100/100');
  await expect(page.locator('.sec[data-section="build"] .val')).toHaveText('100/100');
  // Б19: у каждого проверенного раздела - сколько проверок сделано
  for (const id of ['docs', 'tests', 'security', 'build']) await expect(page.locator(`.sec[data-section="${id}"] .sec-checked`)).toHaveText(/^проверено \d+ из \d+/);
  // (70 * 35 + 90 * 5 + 100 * 15 + 100 * 10) / 65 = 83.1
  await expect(page.locator('.big')).toHaveText('83');
  await expect(page.locator('[data-details="docs"] .finding')).toHaveCount(2);
  await expect(page.locator('[data-details="docs"] .finding .f-where').first()).toHaveText(/README\.md:13|docs\/notes\.md:4/);
  await expect(page.locator('[data-extra="health"] h2')).toHaveText('Здоровье репозитория (без баллов)');
  await expect(page.locator('[data-extra="memory"] .checks li')).toHaveCount(4);
  await expect(page.locator('#projects button[aria-current="true"]')).toContainText('DashApp');
});

test('path field: Enter scores, empty and missing folders show an error', async ({ page }) => {
  await open(page);
  await page.locator('#submit').click();
  await expect(page.locator('#error')).toHaveText('Укажите папку проекта');
  await page.locator('#path').fill(path.join(root, 'nope'));
  await page.locator('#path').press('Enter');
  await expect(page.locator('#error')).toContainText('Такой папки нет');
  const good = path.join(root, 'Projects', 'Apps', 'GoodApp');
  await page.locator('#path').fill(good);
  await page.locator('#path').press('Enter');
  await expect(page.locator('#error')).toBeHidden();
  await expect(page.locator('.sec[data-section="docs"] .val')).toHaveText('100/100');
  await expect(page.locator('[data-details="docs"] .ok-all')).toHaveText('Замечаний нет');
});

test('filter narrows the list', async ({ page }) => {
  await open(page);
  await page.locator('#filter').fill('good');
  await expect(page.locator('#projects li')).toHaveCount(1);
  await page.locator('#filter').fill('zzz');
  await expect(page.locator('#projects li')).toHaveCount(0);
  await expect(page.locator('#projects-empty')).toHaveText('Проектов не найдено');
});

test('10 themes as cards: a mini page in the colours of its OWN theme, check on the current one, keyboard, reload', async ({ page }) => {
  await open(page);
  // первый запуск - MechtaFork тёмная
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('brand-dark');
  await page.locator('#theme-btn').click();
  await expect(page.locator('#theme-menu')).toBeVisible();
  expect(await page.locator('#theme-menu .tcard').evaluateAll((els) => els.map((e) => e.dataset.theme))).toEqual(THEMES);
  // мини-страница каждой карточки - фон и акцент её темы, а не страницы
  const cards = await page.evaluate(() => [...document.querySelectorAll('#theme-menu .tcard')].map((c) => {
    const th = window.AppTheme.find(c.dataset.theme);
    const p = getComputedStyle(c.querySelector('.tprev'));
    const norm = (v) => { const e = document.createElement('i'); e.style.color = v; document.body.append(e); const r = getComputedStyle(e).color; e.remove(); return r; };
    return { id: th.id, bg: p.backgroundColor === norm(th.sw[0]) || p.backgroundImage.includes(norm(th.sw[0]).replace(/\)$/, '')), sel: c.getAttribute('aria-selected'), check: getComputedStyle(c.querySelector('.tc-check')).display };
  }));
  for (const c of cards) {
    expect(c.bg, c.id).toBe(true);
    expect(c.sel, c.id).toBe(String(c.id === 'brand-dark'));
    expect(c.check !== 'none', c.id).toBe(c.id === 'brand-dark');
  }
  for (const id of THEMES) {
    if (await page.locator('#theme-menu').isHidden()) await page.locator('#theme-btn').click();
    await page.locator(`#theme-menu [data-theme="${id}"]`).click();
    await expect(page.locator('#theme-menu')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe(id);
    await expect(page.locator('#theme-btn .v')).toHaveText(await page.evaluate((i) => window.AppTheme.find(i).name, id));
  }
  // клавиатура: Enter открывает и ставит фокус на текущую, стрелка - соседняя, Enter - выбор, Esc - закрыть
  await page.locator('#theme-btn').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#theme-menu')).toBeVisible();
  await expect(page.locator('#theme-menu .tcard[data-theme="retro95"]')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#theme-menu .tcard[data-theme="mac84"]')).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('mac84');
  await page.locator('#theme-btn').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#theme-menu')).toBeHidden();
  await expect(page.locator('#theme-btn')).toBeFocused();
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('mac84');
  await page.evaluate(() => window.ProjectScoreApp.setTheme('no-such-theme'));
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('brand-dark');
});

for (const [old, now] of [['glass', 'emerald-glass'], ['formal', 'brand-dark'], ['light', 'cotton'], ['night', 'oled'], ['warm', 'sunset']]) {
  test(`old theme "${old}" from 0.1.x moves to "${now}" and is saved again`, async ({ page }) => {
    await page.addInitScript((o) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('projectscore-theme', o); sessionStorage.setItem('seeded', '1'); } }, old);
    await open(page);
    expect(await page.evaluate(() => [document.documentElement.getAttribute('data-theme'), localStorage.getItem('projectscore-theme')])).toEqual([now, now]);
  });
}

test('no old themes anywhere: not in the cards, not in the texts, no rules for the old names', async ({ page }) => {
  await open(page);
  await page.locator('#theme-btn').click();
  const text = await page.locator('#theme-menu').innerText();
  for (const w of ['Стеклянная', 'Строгая', 'Тёплая', 'Ночная']) expect(text).not.toContain(w);
  const rules = await page.evaluate(() => [...document.styleSheets].flatMap((sh) => [...sh.cssRules].map((r) => r.cssText)).filter((t) => /data-theme="(glass|formal|light|night|warm)"/.test(t)).length);
  expect(rules).toBe(0);
});

test('theme effects: winter snow behind the panels (never over text), the switch turns it off and is remembered', async ({ page }) => {
  await open(page, { theme: 'winter-night' });
  await page.waitForFunction(() => document.getElementById('fx-layer')?.className.includes('fx-snow'));
  const r = await page.evaluate(() => {
    const layer = document.getElementById('fx-layer');
    const z = getComputedStyle(layer).zIndex;
    const clip = layer.style.clipPath;
    const side = document.querySelector('.side').getBoundingClientRect();
    // окно над списком проектов: в многоугольнике есть его левый верхний угол (точки округлены до 0,1 px)
    const r1 = (v) => Math.round(v * 10) / 10;
    return { z, holes: clip.split(',').length - 6, side: clip.includes(`${r1(side.left)}px ${r1(side.top)}px`) };
  });
  expect(r.z).toBe('0');
  expect(r.holes).toBeGreaterThanOrEqual(5);   // хотя бы одно окно (5 точек) сверх внешнего контура
  expect(r.side).toBe(true);
  await page.locator('#theme-btn').click();
  await page.locator('#theme-fx').uncheck();
  await expect(page.locator('html')).toHaveClass(/no-fx/);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/no-fx/);
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('fx-layer')).display)).toBe('none');
});

test('English: texts, findings and sections switch, the choice survives a reload', async ({ page }) => {
  await open(page);
  await scoreProject(page, 'DashApp');
  await page.locator('#lang').click();
  await expect(page.locator('#submit')).toHaveText('Score');
  await expect(page.locator('.sec[data-section="docs"] .name')).toContainText('Docs');
  await expect(page.locator('[data-details="docs"] .finding .f-title').first()).toContainText('Long dashes');
  await expect(page.locator('.sec[data-section="code"] .val')).toContainText('not checked');
  await expect(page.locator('#run-start')).toHaveText('Run tests');
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  await page.reload();
  await expect(page.locator('#submit')).toHaveText('Score');
  await page.locator('#lang').click();
  await expect(page.locator('#submit')).toHaveText('Оценить');
});

for (const size of SIZES) {
  for (const theme of THEMES) {
    test(`look law ${theme} ${size.width}x${size.height}: readable, no overlap, no cut text, no side scroll`, async ({ page }) => {
      await open(page, { size, theme });
      expect(await lookProblems(page)).toEqual([]);
      await page.locator('#projects button', { hasText: 'A_very_long' }).click();
      await expect(page.locator('[data-details="docs"]')).toBeVisible();
      expect(await lookProblems(page)).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, `${theme}-${size.width}.png`), fullPage: true });
      await page.locator('#theme-btn').click();
      expect(await lookProblems(page)).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, `${theme}-${size.width}-menu.png`) });
      await page.keyboard.press('Escape');
      await page.evaluate(() => window.ProjectScoreApp.setLang('en'));
      expect(await lookProblems(page)).toEqual([]);
    });
  }
}

// Алексей 25.10: пока считается выбранный проект - загрузка, а не числа прежнего.
test('loading: old numbers vanish at once, a late answer for the previous project is dropped', async ({ page }) => {
  await open(page);
  await scoreProject(page, 'GoodApp');
  await expect(page.locator('.big')).toBeVisible();
  // DashApp отвечает медленно, GoodApp - быстро.
  let releaseSlow;
  const slow = new Promise((r) => { releaseSlow = r; });
  await page.route('**/api/score', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    if (/DashApp$/.test(body.path)) await slow;
    await route.continue();
  });
  await page.locator('#projects button', { hasText: 'DashApp' }).click();
  await expect(page.locator('.loading .spinner')).toBeVisible();
  await expect(page.locator('#result .big, #result .sec, #result .finding')).toHaveCount(0);
  await expect(page.locator('.loading')).toContainText('DashApp');
  await page.locator('#projects button', { hasText: 'Хороший образец' }).click();
  await expect(page.locator('[data-details="docs"]')).toBeVisible();
  await expect(page.locator('.summary h2')).toHaveText('GoodApp');
  releaseSlow();
  await page.waitForTimeout(800);
  await expect(page.locator('.summary h2')).toHaveText('GoodApp');
  await expect(page.locator('.loading')).toHaveCount(0);
});

test('loading: a failed request removes the spinner and shows a clear message', async ({ page }) => {
  await open(page);
  await page.route('**/api/score', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));
  await page.locator('#projects button', { hasText: 'DashApp' }).click();
  await expect(page.locator('#error')).toHaveText('Сервер не ответил: boom');
  await expect(page.locator('.loading')).toHaveCount(0);
  await expect(page.locator('#result .big')).toHaveCount(0);
});

const HAVE_PY = require('child_process').spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', 'import pytest, coverage'], { windowsHide: true }).status === 0;

test('run tests: a real Python run fills the coverage map; the file shows hit, partial and missed lines', async ({ page }) => {
  test.skip(!HAVE_PY, 'no python with pytest and coverage');
  await open(page);
  await page.locator('#path').fill(path.join(root, 'Elsewhere', 'PyCalc'));
  await page.locator('#path').press('Enter');
  await expect(page.locator('#run-start')).toBeEnabled();
  await page.evaluate(() => { window.ProjectScoreApp.state.pollMs = 100; });
  await page.locator('#run-start').click();
  await expect(page.locator('[data-coverage]')).toBeVisible({ timeout: 60000 });
  await expect(page.locator('.sec[data-section="tests"] .sec-note')).toHaveCount(0);
  await page.locator('.cov-file', { hasText: 'calc/core/calc.py' }).click();
  await expect(page.locator('.code .ln')).toHaveCount(7);
  await expect(page.locator('.code .ln[data-line="3"]')).toHaveClass(/hit/);
  await expect(page.locator('.code .ln[data-line="4"]')).toHaveClass(/part/);
  await expect(page.locator('.code .ln[data-line="5"]')).toHaveClass(/miss/);
  for (const theme of ['cotton', 'oled']) {
    for (const size of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      await page.evaluate((th) => window.ProjectScoreApp.setTheme(th), theme);
      await page.locator('[data-coverage]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SHOTS, `coverage-${theme}-${size.width}.png`), fullPage: true });
      expect(await lookProblems(page)).toEqual([]);
    }
  }
});

test('run tests: progress with a cancel button; cancelled and failed runs say so', async ({ page }) => {
  await open(page);
  let status = 'running';
  await page.route('**/api/deep', (route) => route.fulfill({ status: 202, contentType: 'application/json', body: '{"id":"j777"}' }));
  await page.route('**/api/jobs/j777', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'j777', status, steps: [{ step: 'tests.run' }], error: status === 'failed' ? 'boom' : null }) }));
  await page.route('**/api/jobs/j777/cancel', (route) => { status = 'cancelled'; return route.fulfill({ status: 200, contentType: 'application/json', body: '{"cancelled":true}' }); });
  await scoreProject(page, 'DashApp');
  await page.evaluate(() => { window.ProjectScoreApp.state.pollMs = 50; });
  await page.locator('#run-start').click();
  await expect(page.locator('.run-status')).toContainText('Идёт: прогон');
  await expect(page.locator('#run-start')).toBeDisabled();
  await page.locator('#run-cancel').click();
  await expect(page.locator('.run-status')).toHaveText('Прогон отменён');
  await expect(page.locator('#run-start')).toBeEnabled();
  status = 'failed';
  await page.locator('#run-start').click();
  await expect(page.locator('.run-status')).toHaveText('Прогон не удался: boom');
});

test('code tiles: one tile per file, bigger file - bigger tile, colour by complexity, readable in two themes and sizes', async ({ page }) => {
  await open(page);
  await page.locator('#path').fill(path.join(root, 'Elsewhere', 'Tiles'));
  await page.locator('#path').press('Enter');
  await expect(page.locator('[data-details="code"] .tile')).toHaveCount(12);
  const areas = await page.$$eval('[data-details="code"] .tile', (els) => els.map((e) => ({ a: e.offsetWidth * e.offsetHeight, t: e.title })));
  const big = areas.find((x) => x.t.includes('_11.js'));
  const small = areas.find((x) => x.t.includes('_0.js'));
  expect(big.a).toBeGreaterThan(small.a * 5);
  expect(big.t).toMatch(/сложность до 34/);
  for (const theme of ['sunset', 'cotton']) {
    for (const size of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      await page.evaluate((th) => { window.ProjectScoreApp.setTheme(th); window.ProjectScoreApp.setLang('ru'); }, theme);
      await page.locator('[data-details="code"] .tiles').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SHOTS, `tiles-${theme}-${size.width}.png`), fullPage: true });
      expect(await lookProblems(page)).toEqual([]);
      const cut = await page.$$eval('.tile-name', (els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.parentElement.scrollHeight > e.parentElement.clientHeight + 1).length);
      expect(cut).toBe(0);
    }
  }
});

test('look: "check the look" makes six headless snapshots, finds the pale text, the gallery is readable', async ({ page }) => {
  await open(page);
  await page.locator('#path').fill(path.join(root, 'Elsewhere', 'WebPage'));
  await page.locator('#path').press('Enter');
  await expect(page.locator('#run-start')).toBeEnabled();
  await page.evaluate(() => { window.ProjectScoreApp.state.pollMs = 100; });
  await expect(page.locator('input[data-opt="look"]')).toBeChecked();
  await page.locator('#run-start').click();
  await expect(page.locator('[data-details="look"] .shot img')).toHaveCount(6, { timeout: 90000 });
  await expect(page.locator('[data-details="look"] .finding', { hasText: 'контраст ниже WCAG AA' })).toHaveCount(1);
  const loaded = await page.$$eval('[data-details="look"] .shot img', (imgs) => Promise.all(imgs.map((i) => (i.complete ? i.naturalWidth : new Promise((ok) => { i.onload = () => ok(i.naturalWidth); i.onerror = () => ok(0); })))));
  expect(loaded.every((w) => w > 300)).toBe(true);
  for (const theme of ['oled', 'cotton']) {
    for (const size of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300); // окно изменилось - страница перерисовывается через 150 мс (иначе элемент уже отцеплен)
      await page.evaluate((th) => window.ProjectScoreApp.setTheme(th), theme);
      await page.locator('[data-details="look"] .shots').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SHOTS, `shots-${theme}-${size.width}.png`), fullPage: true });
      expect(await lookProblems(page)).toEqual([]);
    }
  }
});

// Графики: подписи SVG не налезают друг на друга, не выходят за рамку графика, кегль на экране
// не меньше 13 px (ревью 30.10, Б17: порог был 9,5 и ширины только 360 и 1280); страница без прокрутки вбок.
async function chartLabelProblems(page) {
  return page.evaluate(() => {
    const out = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`page scrolls sideways: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    for (const svg of document.querySelectorAll('svg.chart')) {
      const box = svg.getBoundingClientRect();
      if (!box.width) continue;
      const texts = [...svg.querySelectorAll('text')].filter((t) => getComputedStyle(t).display !== 'none').map((t) => ({ el: t, t: t.textContent, r: t.getBoundingClientRect() }));
      for (const a of texts) {
        if (a.r.left < box.left - 1 || a.r.right > box.right + 1) out.push(`label out of chart: ${a.t}`);
        const size = parseFloat(getComputedStyle(a.el).fontSize) * (box.width / svg.viewBox.baseVal.width);
        if (size < 12.9) out.push(`chart label too small: ${a.t} ${size.toFixed(1)}px`);
      }
      for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i].r; const b = texts[j].r;
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(`labels overlap: ${texts[i].t} / ${texts[j].t}`);
      }
    }
    return out;
  });
}

test('summary: ring, radar, strengths and weaknesses, points lost; trend after the second score; report file links', async ({ page }) => {
  await open(page);
  await scoreProject(page, 'DashApp');
  await expect(page.locator('[data-overview] svg.ring')).toHaveCount(1);
  await expect(page.locator('[data-overview] svg.radar text')).toHaveCount(7);
  await expect(page.locator('.side-list.weak li').first()).toBeVisible();
  await expect(page.locator('.ov-lost .hbar')).not.toHaveCount(0);
  await scoreProject(page, 'Хороший образец');
  await scoreProject(page, 'DashApp');
  await expect(page.locator('.ov-trend svg.line')).not.toHaveCount(0);
  await page.locator('#export').click();
  await expect(page.locator('.export-link')).toHaveCount(2);
  const href = await page.locator('.export-link').first().getAttribute('href');
  const res = await page.request.get(base + href.slice(1));
  expect(await res.text()).toMatch(/Отчёт ProjectScore/);
  for (const theme of ['cotton', 'oled']) {
    for (const size of [{ width: 360, height: 740 }, { width: 800, height: 800 }, { width: 900, height: 800 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      await page.evaluate((th) => { window.ProjectScoreApp.setTheme(th); window.ProjectScoreApp.setLang('ru'); }, theme);
      await page.screenshot({ path: path.join(SHOTS, `overview-${theme}-${size.width}.png`), fullPage: true });
      expect(await lookProblems(page)).toEqual([]);
      expect(await chartLabelProblems(page)).toEqual([]);
    }
  }
});

test('rating of all: score all mine, progress, table sorted by a column, filter by language, bars and A/B/C', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { window.ProjectScoreApp.state.pollMs = 100; });
  await page.locator('#tab-rating').click();
  await expect(page.locator('#score-form')).toBeHidden();
  await page.locator('#rate-all').click();
  await expect(page.locator('.grid-table tbody tr')).toHaveCount(3, { timeout: 60000 });
  await expect(page.locator('.rank-box .hbar')).toHaveCount(3);
  await expect(page.locator('.counts-box .hbar')).toHaveCount(3);
  const first = async () => page.locator('.grid-table tbody tr th').first().textContent();
  const before = await first();
  await page.locator('.grid-table thead .sort').nth(1).click();
  expect(await first()).not.toBe(before);
  await page.locator('#rating-lang').selectOption({ index: 0 });
  await expect(page.locator('.grid-table tbody tr')).toHaveCount(3);
  for (const theme of ['oled', 'cotton']) {
    for (const size of [{ width: 360, height: 740 }, { width: 800, height: 800 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      await page.evaluate((th) => window.ProjectScoreApp.setTheme(th), theme);
      await page.screenshot({ path: path.join(SHOTS, `rating-${theme}-${size.width}.png`), fullPage: true });
      expect(await lookProblems(page)).toEqual([]);
      expect(await chartLabelProblems(page)).toEqual([]);
    }
  }
  // Б19: «Модели» с весом - своя колонка, пустая клетка у проектов без моделей; мало проверенный раздел - пусто
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => {
    const st = window.ProjectScoreApp.state;
    st.rating = Object.assign({}, st.rating, { rows: st.rating.rows.map((r, i) => Object.assign({}, r, { models: i === 0 ? 40 : null })) });
    window.ProjectScoreApp.renderResult();
  });
  await expect(page.locator('.grid-table thead th').last()).toContainText('Модели');
  await expect(page.locator('.grid-table tbody tr')).toHaveCount(3);
  await page.locator('.grid-table .linkish', { hasText: 'DashApp' }).click();
  await expect(page.locator('.summary h2')).toHaveText('DashApp');
  await expect(page.locator('#tab-project')).toHaveAttribute('aria-selected', 'true');
});

test('code from a ZIP: tests run only after "Yes, run"; phone access shows the link with a key', async ({ page }) => {
  await open(page);
  let confirmSeen = null;
  await page.route('**/api/deep', async (route) => {
    const body = JSON.parse(route.request().postData());
    confirmSeen = body.confirm;
    if (!body.confirm) return route.fulfill({ status: 409, contentType: 'application/json', body: '{"error":"confirm required","untrusted":true}' });
    return route.fulfill({ status: 202, contentType: 'application/json', body: '{"id":"j901"}' });
  });
  await page.route('**/api/jobs/j901', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"id":"j901","status":"running","steps":[{"step":"tests.run"}]}' }));
  await scoreProject(page, 'DashApp');
  await page.locator('#run-start').click();
  await expect(page.locator('.run-status.warn')).toContainText('Запустить его тесты');
  expect(confirmSeen).toBe(false);
  await page.locator('#run-confirm').click();
  await expect(page.locator('.run-status')).toContainText('Идёт');
  expect(confirmSeen).toBe(true);
  await page.route('**/api/lan', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"url":"http://10.0.0.7:4777/?key=abcdefghijklmnop"}' }));
  await page.locator('#more summary').click();
  await page.locator('#phone').click();
  await expect(page.locator('.lan-url')).toHaveText('http://10.0.0.7:4777/?key=abcdefghijklmnop');
  await expect(page.locator('#phone')).toHaveText('Закрыть порт');
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await lookProblems(page)).toEqual([]);
});

// П-725: блок «Предложенные тесты» заполненным - справка, что ловит каждый, код, отсеянные - читается во всех
// 10 темах на 360 и 1280 px, по-русски и по-английски, без прокрутки вбок (код переносится, а не уезжает).
const GEN_LONG = 'src/core/a_module_with_a_rather_long_name_for_a_phone_screen.py';
const GEN_JOB = {
  id: 'j725', status: 'done', steps: [{ step: 'gen.python.final' }],
  result: {
    project: 'GoodApp', written: 9, kept: 2, patch: 'diff --git a/x b/x\n',
    langs: [{
      lang: 'python', written: 9, notes: [], mutants: { total: 12, caught: 10 },
      kept: [
        { id: 'tests/test_score_gen_core.py::TestScoreGenCore::test_clamp', file: 'tests/test_score_gen_core.py', target: `${GEN_LONG}: clamp`, cases: 14,
          kills: Array.from({ length: 8 }, (_, i) => ({ file: GEN_LONG, line: 10 + i, desc: i % 2 ? '< -> <=' : `${i} -> ${i + 1}` })) },
        { id: 'tests/test_score_gen_core.py::TestScoreGenCore::test_grade', file: 'tests/test_score_gen_core.py', target: `${GEN_LONG}: grade`, cases: 6, kills: [{ file: GEN_LONG, line: 30, desc: '>= -> >' }, { file: 'src/core/other.py', line: 4, desc: '== -> !=' }] },
      ],
      dropped: [{ test: 'tests/test_score_gen_core.py::TestScoreGenCore::test_same', why: 'catches-nothing' }, { target: `${GEN_LONG}: save`, why: 'input/output, time or randomness in the body' }],
      skipped: [{ file: 'core/script.py', why: 'line 1: print on import' }],
    }],
    files: [{ path: 'tests/test_score_gen_core.py', lang: 'python', content: `# ProjectScore 0.2.0: tests written without AI\nimport unittest\n\nclass TestScoreGenCore(unittest.TestCase):\n    def test_clamp(self):\n        cases = [\n            ((-1, 0, 9), ("ok", 0)), (("a_very_long_argument_value_that_does_not_fit_on_a_phone_screen_at_all", 0, 9), ("raises", "TypeError")),\n        ]\n` }],
  },
};

for (const size of SIZES) {
  for (const theme of THEMES) {
    test(`proposed tests block ${theme} ${size.width}: help, catches, code and dropped readable in RU and EN`, async ({ page }) => {
      await page.route('**/api/gen', (route) => route.fulfill({ status: 202, contentType: 'application/json', body: '{"id":"j725"}' }));
      await page.route('**/api/jobs/j725', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(GEN_JOB) }));
      await open(page, { size, theme, lang: 'ru' });
      await scoreProject(page, 'GoodApp');
      await page.locator('#gen-start').click();
      await expect(page.locator('#gen-panel .gen-result')).toBeVisible();
      await expect(page.locator('#gen-start')).toHaveText('Написать заново');
      await page.locator('#gen-help summary').click();
      await expect(page.locator('#gen-help li')).toHaveCount(5);
      await expect(page.locator('#gen-help li code').first()).toHaveText('git apply имя.patch');
      await expect(page.locator('.gen-kills').first().locator('li')).toHaveCount(7);   // 6 мутантов и «и ещё 2»
      await expect(page.locator('.gen-kills').first().locator('li').last()).toHaveText('и ещё 2');
      await expect(page.locator('.gen-kills').first().locator('li').first()).toHaveText('строка 10 0 -> 1');
      await expect(page.locator('.gen-kills').nth(1).locator('li').last()).toHaveText('src/core/other.py:4 == -> !=');
      await page.locator('.gen-file summary').click();
      await page.locator('.gen-dropped summary').click();
      await expect(page.locator('.gen-dropped li')).toHaveCount(3);
      await page.locator('#gen-panel').scrollIntoViewIfNeeded();
      expect(await lookProblems(page)).toEqual([]);
      const code = page.locator('.gen-code');
      expect(await code.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
      await page.locator('#gen-panel').screenshot({ path: path.join(SHOTS, `gen-${theme}-${size.width}.png`) });
      await page.evaluate(() => window.ProjectScoreApp.setLang('en'));
      await expect(page.locator('#gen-help summary')).toHaveText('How to use');
      if (!(await page.locator('#gen-help').evaluate((d) => d.open))) await page.locator('#gen-help summary').click();
      expect(await lookProblems(page)).toEqual([]);
    });
  }
}
