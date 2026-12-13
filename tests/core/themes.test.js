'use strict';
// Законы тем (П-030): те же 10 тем, что в Paint Pro и других программах MechtaFork. Цвета web/themes.css пишет
// tools/themes/export.mjs репо Paint (node tools/themes/export.mjs projectscore <папка>), список - web/theme.js.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const AT = require('../../web/theme.js');

const WEB = path.join(__dirname, '..', '..', 'web');
const read = (f) => fs.readFileSync(path.join(WEB, f), 'utf8');
const IDS = ['emerald-glass', 'sunset', 'ocean-glass', 'cotton', 'brand-dark', 'winter-night', 'oled', 'term-amber', 'mac84', 'retro95'];

function memory(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
function fakeEl() {
  const attrs = {}; const cls = new Set();
  return { setAttribute: (k, v) => { attrs[k] = String(v); }, getAttribute: (k) => (k in attrs ? attrs[k] : null), classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c) }, attrs, cls };
}

test('themes: 10 themes in Alexey\'s order, MechtaFork dark by default', () => {
  assert.deepStrictEqual(AT.THEMES.map((t) => t.id), IDS);
  assert.strictEqual(AT.DEFAULT, 'brand-dark');
  for (const t of AT.THEMES) {
    assert.ok(t.name && t.en && t.note && t.noteEn, t.id);
    assert.strictEqual(t.sw.length, 3, t.id);
  }
});

test('themes: themes.css has one block per theme, the default one also on :root, every block has the shared tokens', () => {
  const css = read('themes.css');
  const begin = css.indexOf('/* themes-10:css:begin'); const end = css.indexOf('/* themes-10:css:end */');
  assert.ok(begin >= 0 && end > begin, 'метки блока экспорта');
  const block = css.slice(begin, end);
  const ids = [...block.matchAll(/:root\[data-theme="([a-z0-9-]+)"\] \{/g)].map((m) => m[1]);
  assert.deepStrictEqual(ids, IDS);
  assert.match(block, /:root, :root\[data-theme="brand-dark"\] \{/);
  for (const id of IDS) {
    const body = block.slice(block.indexOf(`[data-theme="${id}"] {`)).split('}')[0];
    for (const tok of ['--text', '--text-dim', '--accent', '--app-base', '--glass-bg', '--glass-border-strong', '--on-accent', '--menu-bg', '--track', '--success', '--danger', '--ink', '--accent-rgb']) {
      assert.match(body, new RegExp(`\\n  ${tok}: `), `${id} ${tok}`);
    }
  }
});

test('themes: no old themes anywhere in the page (names, rules, texts)', () => {
  for (const f of ['index.html', 'app.js', 'app.css', 'themes.css', 'i18n.js']) {
    const s = read(f);
    assert.doesNotMatch(s, /data-theme="(glass|formal|light|night|warm)"/, f);
    assert.doesNotMatch(s, /'theme\.(glass|formal|light|night|warm)'/, f);
    assert.doesNotMatch(s, /Стеклянная|Строгая|Тёплая|Ночная/, f);
  }
});

test('themes: an old saved theme moves to the closest new one once; junk and __proto__ give the default', () => {
  const pairs = { glass: 'emerald-glass', formal: 'brand-dark', light: 'cotton', night: 'oled', warm: 'sunset' };
  for (const [old, now] of Object.entries(pairs)) {
    const st = memory({ [AT.STORAGE_KEY]: old });
    const el = fakeEl();
    AT.restore(el, st);
    assert.strictEqual(el.attrs['data-theme'], now, old);
    assert.strictEqual(st.getItem(AT.STORAGE_KEY), now, old);
  }
  for (const junk of ['', 'nope', '__proto__', 'toString', 'constructor', '<b>']) assert.strictEqual(AT.normalize(junk), 'brand-dark', junk);
});

test('themes: apply sets data-theme, data-style and the light class; storage that throws is not a problem', () => {
  const el = fakeEl();
  assert.strictEqual(AT.apply(el, 'cotton', memory()), 'cotton');
  assert.strictEqual(el.attrs['data-style'], 'modern');
  assert.ok(el.cls.has('theme-light'));
  const bad = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
  assert.strictEqual(AT.apply(el, 'retro95', bad), 'retro95');
  assert.strictEqual(el.attrs['data-style'], 'win95');
  assert.ok(!el.cls.has('theme-light') || AT.find('retro95').light);
});

test('themes: the page loads theme.js with its own storage key before the styles are used', () => {
  const html = read('index.html');
  assert.match(html, /<script src="theme\.js" data-key="projectscore-theme"><\/script>/);
  assert.ok(html.indexOf('theme.js') < html.indexOf('<body'), 'тема ставится в <head>');
  assert.doesNotMatch(html, /<script>\s*\/\/ Тема до первой отрисовки/);
});
