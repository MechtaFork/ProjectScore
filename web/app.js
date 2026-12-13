'use strict';
// Страница ProjectScore: список проектов, ввод папки, результат оценки.
// Всё, что приходит с сервера, вставляется через textContent - никакого innerHTML с данными.

(function () {
  const I18N = window.PS_I18N;
  // Темы - общий модуль AppTheme (web/theme.js): 10 тем Paint, перенос старого выбора, эффекты (П-030)
  const AT = window.AppTheme;
  // над этими блоками снега, инея и развёртки нет никогда: текст и графики читаются
  const FX_HOLES = ['.panel', '.top', '.theme-menu'];
  const LANG_KEY = 'projectscore-lang';

  const state = { lang: 'ru', projects: [], filter: '', report: null, current: null, busy: false, error: null, loading: null, reqId: 0, job: null, runOpts: { look: true, speed: false, flaky: false, probe: false, mutants: false, full: false }, gen: null, covFile: null, pollMs: 1000,
    view: 'project', history: {}, exported: null, untrusted: new Set(), confirmRun: false, rating: null, ratingJob: null, ratingSort: { col: 1, desc: true }, ratingLang: '', ratingSection: '', lan: null };
  const $ = (id) => document.getElementById(id);

  // С телефона страница открыта по ссылке с ключом: ключ уходит в каждый запрос к API.
  const KEY = new URLSearchParams(window.location.search).get('key');
  function api(url, opts = {}) {
    const o = Object.assign({}, opts);
    if (KEY) o.headers = Object.assign({}, opts.headers, { 'X-PS-Key': KEY });
    return window.fetch(url, o);
  }
  const postJson = (url, body) => api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  function store(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* приватный режим */ } }
  function stored(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }

  function t(key, params) {
    const dict = I18N[state.lang] || I18N.ru;
    const s = dict[key] !== undefined ? dict[key] : (I18N.ru[key] !== undefined ? I18N.ru[key] : key);
    return String(s).replace(/\{(\w+)\}/g, (m, k) => (params && params[k] !== undefined ? String(params[k]) : m));
  }

  // Дробные числа в русском интерфейсе - с запятой (87,3 %).
  function num(n) {
    return state.lang === 'ru' ? String(n).replace('.', ',') : String(n);
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }

  // ---------- Тема ----------
  function currentTheme() { return AT.current(document.documentElement); }

  function setTheme(id) {
    const theme = AT.apply(document.documentElement, id, AT.storage());
    renderThemeBtn();
    renderThemeMenu();
    refreshFx();
    return theme;
  }

  let fxFrame = 0;
  function refreshFx() {
    if (fxFrame) return;
    fxFrame = window.requestAnimationFrame(() => { fxFrame = 0; AT.applyFx(document, AT.storage(), FX_HOLES); });
  }

  // Мини-страница ProjectScore в цветах темы: шапка, список проектов, кольцо оценки и полосы разделов
  function themePreview(th) {
    const [bg, text, accent] = th.sw;
    const box = el('span', 'tprev');
    box.dataset.style = th.style;
    box.setAttribute('aria-hidden', 'true');
    box.style.cssText = `--pb:${bg};--pt:${text};--pa:${accent}`;
    const bar = el('span', 'tp-bar'); bar.append(el('i'), el('b'));
    const side = el('span', 'tp-side'); side.append(el('u'), el('u'), el('u'));
    const main = el('span', 'tp-main');
    const ring = el('span', 'tp-ring');
    const rows = el('span', 'tp-rows'); for (const w of [86, 64, 74]) { const r = el('s'); r.style.setProperty('--w', w + '%'); rows.append(r); }
    main.append(ring, rows);
    const body = el('span', 'tp-body'); body.append(side, main);
    box.append(bar, body);
    return box;
  }

  function swatch(th) {
    const sw = el('span', 'tsw');
    sw.setAttribute('aria-hidden', 'true');
    sw.style.cssText = `--pb:${th.sw[0]};--pa:${th.sw[2]}`;
    return sw;
  }

  function renderThemeBtn() {
    const btn = $('theme-btn');
    const th = AT.find(currentTheme());
    btn.textContent = '';
    btn.append(swatch(th), el('span', 'v', AT.label(th.id, state.lang).name), el('span', 'chev'));
    btn.setAttribute('aria-label', `${t('theme.title')}: ${AT.label(th.id, state.lang).name}`);
  }

  function renderThemeMenu() {
    const box = $('theme-menu');
    box.textContent = '';
    const active = currentTheme();
    const head = el('div', 'tm-head');
    head.append(el('b', null, t('theme.title')), el('span', null, t('theme.hint')));
    const grid = el('div', 'tgrid');
    grid.setAttribute('role', 'listbox');
    grid.setAttribute('aria-label', t('theme.title'));
    for (const th of AT.THEMES) {
      const lb = AT.label(th.id, state.lang);
      const b = el('button', 'tcard');
      b.type = 'button';
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', String(th.id === active));
      b.dataset.theme = th.id;
      b.title = lb.note;
      const txt = el('span', 'tc-text'); txt.append(el('b', null, lb.name), el('small', null, lb.note));
      const check = el('span', 'tc-check', '✓'); check.setAttribute('aria-hidden', 'true');
      b.append(themePreview(th), txt, check);
      b.addEventListener('click', () => { setTheme(th.id); closeThemeMenu(); $('theme-btn').focus(); });
      grid.append(b);
    }
    // стрелки ходят по сетке карточек (в ряду столько, сколько их помещается)
    grid.addEventListener('keydown', (e) => {
      const cards = [...grid.querySelectorAll('.tcard')];
      const i = cards.indexOf(document.activeElement);
      if (i < 0) return;
      const cols = Math.max(1, Math.round(grid.clientWidth / cards[0].offsetWidth));
      const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols, Home: -i, End: cards.length - 1 - i }[e.key];
      if (step === undefined) return;
      e.preventDefault();
      cards[Math.max(0, Math.min(cards.length - 1, i + step))].focus();
    });
    const fx = el('label', 'tm-fx');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.id = 'theme-fx';
    cb.checked = AT.fxEnabled(AT.storage());
    cb.addEventListener('change', () => { AT.setFxEnabled(AT.storage(), cb.checked); refreshFx(); });
    fx.append(cb, el('span', null, t('theme.fx')));
    box.append(head, grid, fx);
  }

  function openThemeMenu() {
    $('theme-menu').hidden = false;
    $('theme-btn').setAttribute('aria-expanded', 'true');
    const cur = $('theme-menu').querySelector('.tcard[aria-selected="true"]') || $('theme-menu').querySelector('.tcard');
    if (cur) cur.focus();
    refreshFx();
  }
  function closeThemeMenu() {
    if ($('theme-menu').hidden) return;
    $('theme-menu').hidden = true;
    $('theme-btn').setAttribute('aria-expanded', 'false');
    refreshFx();
  }

  // ---------- Язык ----------
  function setLang(lang) {
    state.lang = lang === 'en' ? 'en' : 'ru';
    store(LANG_KEY, state.lang);
    document.documentElement.lang = state.lang;
    for (const e of document.querySelectorAll('[data-i18n]')) e.textContent = t(e.dataset.i18n);
    for (const e of document.querySelectorAll('[data-i18n-ph]')) e.placeholder = t(e.dataset.i18nPh);
    for (const e of document.querySelectorAll('[data-i18n-title]')) e.title = t(e.dataset.i18nTitle);
    for (const e of document.querySelectorAll('[data-i18n-label]')) e.setAttribute('aria-label', t(e.dataset.i18nLabel));
    $('lang').textContent = t('lang.switch');
    $('lang').title = t('lang.title');
    $('lang').setAttribute('aria-label', t('lang.title'));
    renderThemeBtn();
    renderThemeMenu();
    renderProjects();
    renderForm();
    renderResult();
    renderLan();
  }

  // ---------- Проекты ----------
  function visibleProjects() {
    const q = state.filter.trim().toLowerCase();
    if (!q) return state.projects;
    return state.projects.filter((p) => `${p.title} ${p.rel} ${p.name}`.toLowerCase().includes(q));
  }

  function renderProjects() {
    const list = $('projects');
    list.textContent = '';
    const items = visibleProjects();
    $('count').textContent = state.projects.length ? String(state.projects.length) : '';
    for (const p of items) {
      const li = el('li');
      const b = el('button');
      b.type = 'button';
      b.dataset.path = p.path;
      if (state.current === p.path) b.setAttribute('aria-current', 'true');
      b.append(el('span', 'p-title', p.title), el('span', 'p-rel', p.rel));
      b.addEventListener('click', () => { $('path').value = p.path; score(p.path); });
      li.append(b);
      list.append(li);
    }
    const empty = $('projects-empty');
    empty.hidden = items.length > 0;
    empty.textContent = state.projectsLoaded ? t('projects.empty') : t('projects.loading');
  }

  // ---------- Оценка ----------
  function renderForm() {
    $('submit').textContent = state.busy ? t('form.busy') : t('form.submit');
    const err = $('error');
    err.hidden = !state.error;
    err.textContent = state.error ? t(state.error.key, state.error.params) : '';
  }

  async function score(dir) {
    const p = String(dir || '').trim();
    if (!p) { state.error = { key: 'error.empty' }; renderForm(); return; }
    // Номер запроса: поздний ответ для прежнего проекта не должен лечь под новый (Алексей 25.10).
    const id = ++state.reqId;
    state.busy = true;
    state.error = null;
    state.current = p;
    state.report = null;
    state.loading = p;
    state.covFile = null;
    renderForm();
    renderProjects();
    renderResult();
    let report = null;
    let error = null;
    try {
      const r = await api('/api/score', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p }) });
      const data = await r.json();
      if (r.status === 404) error = { key: 'error.notFolder', params: { path: p } };
      else if (!r.ok) error = { key: 'error.server', params: { msg: data.error || r.status } };
      else report = data;
    } catch (e) {
      error = { key: 'error.server', params: { msg: e.message } };
    }
    if (id !== state.reqId) return;
    state.report = report;
    state.error = error;
    state.loading = null;
    state.busy = false;
    renderForm();
    renderResult();
    if (report) loadHistory(report.project.path);
  }

  // Загрузка: скелетон разделов и строка «Считаю ...» вместо чисел прежнего проекта.
  function renderLoading(box) {
    const w = el('div', 'panel loading');
    w.setAttribute('role', 'status');
    w.setAttribute('aria-busy', 'true');
    const head = el('div', 'load-head');
    head.append(el('span', 'spinner'), el('span', 'load-text', t('loading.text', { name: state.loading.split(/[\\/]/).pop() })));
    w.append(head);
    for (let i = 0; i < 7; i++) w.append(el('div', 'skeleton'));
    box.append(w);
  }

  function barColor(score) {
    if (score >= 85) return 'var(--good)';
    if (score >= 60) return 'var(--mid)';
    return 'var(--bad)';
  }

  function levelChip(level) {
    const c = el('span', `lvl lvl-${level}`, t(`level.${level}`));
    c.title = t(`level.name.${level}`);
    return c;
  }

  function renderWelcome(box) {
    const w = el('div', 'panel welcome');
    w.append(el('h2', null, t('welcome.title')), el('p', null, t('welcome.text1')), el('p', null, t('welcome.text2')));
    box.append(w);
  }

  function renderResult() {
    const box = $('result');
    box.textContent = '';
    for (const [id, v] of [['tab-project', 'project'], ['tab-rating', 'rating']]) $(id).setAttribute('aria-selected', String(state.view === v));
    $('score-form').hidden = state.view === 'rating';
    if (state.view === 'rating') { renderRating(box); window.PSCharts.fit(box); return; }
    const r = state.report;
    if (state.loading) { renderLoading(box); return; }
    if (!r) { if (!state.error) renderWelcome(box); return; }
    const L = state.lang;

    const sum = el('div', 'panel summary');
    const big = el('div', `big${r.overall.score === null ? ' none' : ''}`, r.overall.score === null ? t('result.notChecked') : r.overall.score);
    big.setAttribute('aria-label', `${t('result.overall')}: ${big.textContent}`);
    const who = el('div', 'who');
    // Путь переносится после «\» и «/», а не по одной букве (ревью 30.10, В7).
    const pathEl = el('div', 'path mono');
    String(r.project.path).split(/(?<=[\\/])/).forEach((part, i) => { if (i) pathEl.append(document.createElement('wbr')); pathEl.append(document.createTextNode(part)); });
    who.append(el('h2', null, r.project.name), pathEl);
    who.append(el('div', 'weight', `${t('result.overall')}: ${t('result.checked', { w: r.overall.checkedWeight, t: r.overall.totalWeight })}`));
    const chips = el('div', 'chips');
    for (const lv of ['A', 'B', 'V']) {
      const c = el('span', 'chip');
      c.append(levelChip(lv), el('span', null, `${t(`level.name.${lv}`)}: ${r.counts[lv]}`));
      chips.append(c);
    }
    who.append(chips);
    sum.append(big, who);
    box.append(sum);
    box.append(renderOverview(r));

    const secs = el('div', 'panel');
    secs.append(el('h2', null, t('result.sections')));
    const ul = el('ul', 'sections');
    for (const s of weightedSections(r)) {
      const li = el('li', 'sec');
      li.dataset.section = s.id;
      const name = el('span', 'name', t(`section.${s.id}`));
      name.append(el('small', null, t('result.weight', { w: s.weight })));
      const none = s.score === null;
      const val = el('span', `val${none ? ' none' : ''}`, none ? `${t('result.notChecked')}${s.note ? ` - ${s.note[L]}` : ''}` : `${s.score}/100`);
      const bar = el('div', `bar${none ? ' none' : ''}`);
      bar.setAttribute('role', 'presentation');
      if (!none) {
        const fill = el('i');
        fill.style.width = `${s.score}%`;
        fill.style.background = barColor(s.score);
        bar.append(fill);
      }
      li.append(name, val, bar);
      // Б19: сколько проверок сделано; не больше половины - пометка «мало проверено».
      if (!none && s.checked && s.checked.total) {
        const few = s.checked.done * 2 <= s.checked.total;
        li.append(el('small', `sec-checked${few ? ' few' : ''}`, t(few ? 'result.checkedFew' : 'result.checkedOf', { d: s.checked.done, t: s.checked.total })));
      }
      if (!none && s.note) li.append(el('small', 'sec-note', s.note[L]));
      ul.append(li);
    }
    secs.append(ul);
    box.append(secs);
    box.append(renderRunPanel());
    box.append(renderGenPanel());
    const covRuns = ((r.sections.find((x) => x.id === 'tests') || {}).runs || []).filter((x) => x.files && x.files.length);
    if (covRuns.length) box.append(renderCoverage(covRuns));

    for (const s of r.sections.filter((x) => x.checks.length > 0)) {
      const p = details(`${t(`section.${s.id}`)}: ${t('result.checks')}`, s, { details: s.id });
      if (s.id === 'code' && s.tiles && s.tiles.length) p.append(renderTiles(s.tiles));
      if (s.id === 'look' && s.shots && s.shots.length) p.append(renderShots(s.shots));
      if (s.id === 'tests' && s.runs && s.runs.length) p.append(renderTestCharts(s.runs));
      if (s.id === 'speed' && s.run && s.run.launches && s.run.launches.length) p.append(renderMemory(s.run));
      box.append(p);
    }
    for (const x of Object.values(r.extras || {})) {
      const head = x.weight ? `${t(`extra.${x.id}`)}: ${x.score === null || x.score === undefined ? t('result.notChecked') : `${x.score}/100`} (${t('result.weight', { w: x.weight })})` : `${t(`extra.${x.id}`)} (${t('result.noScore')})`;
      const p = details(head, x, { extra: x.id });
      if (x.id === 'models' && x.tiles && x.tiles.length) p.append(renderModels(x.tiles));
      box.append(p);
    }
    fitTileLabels();
    window.PSCharts.fit(box);
  }

  // Разделы общего балла: семь + «Модели», если у проекта они есть и весят (ревью 30.10, Б18).
  function weightedSections(r) {
    const m = r.extras && r.extras.models;
    return m && m.weight ? [...r.sections, { id: 'models', weight: m.weight, score: m.score === undefined ? null : m.score, note: null, checks: m.checks, findings: m.findings }] : r.sections;
  }

  // ---------- Модели: плитка на каждую - хорошо / приемлемо / слабо / не замерено ----------
  const VERDICT_COLOR = { good: 'var(--good)', ok: 'var(--mid)', weak: 'var(--bad)', unmeasured: 'var(--muted)' };
  function renderModels(tiles) {
    const wrap = el('div', 'models-wrap');
    wrap.append(el('h3', null, t('models.title')));
    const grid = el('div', 'models');
    for (const m of tiles) {
      const c = el('div', 'model-card');
      c.style.setProperty('--verdict', VERDICT_COLOR[m.verdict]);
      c.dataset.verdict = m.verdict;
      c.append(el('strong', 'model-name', m.model), el('span', `model-verdict v-${m.verdict}`, t(`models.${m.verdict}`)));
      // Размер по-русски и без «0 MB» у маленьких файлов (ревью 30.10, В6).
      const facts = [m.sizeMB < 0.1 ? `< ${num(0.1)} ${t('unit.mb')}` : `${num(m.sizeMB)} ${t('unit.mb')}`];
      if (m.params) facts.push(t('models.params', { n: m.params.toLocaleString(state.lang === 'ru' ? 'ru-RU' : 'en-US') }));
      c.append(el('span', 'model-facts', facts.join(' · ')));
      if (m.metric) c.append(el('span', 'model-metric', t('models.metric', { metric: m.metric, value: num(m.value), ok: m.ok === null ? '-' : num(m.ok), good: m.good === null ? '-' : num(m.good) })));
      if (m.verdict !== 'unmeasured' && !m.heldOut) c.append(el('span', 'model-note', t('models.notHeldOut')));
      if (m.training) c.append(el('span', 'model-note', t('models.training')));
      c.append(el('span', 'model-file mono', m.file));
      grid.append(c);
    }
    wrap.append(grid);
    return wrap;
  }

  // ---------- Итог: кольцо, лепестки, стороны, «за что снято», тренд, отчёт файлом ----------
  // Ширина линейного графика в единицах SVG под окно: подписи на телефоне не мельчают.
  function lineWidth() {
    // Ширина графика близка к настоящей: подписи около 13 px и график не растягивается вдвое.
    return window.innerWidth < 900 ? Math.max(300, Math.min(820, window.innerWidth - 80)) : 560;
  }

  function chartBox(title, child, cls) {
    const b = el('div', `chart-box ${cls || ''}`);
    b.append(el('h3', null, title), child);
    return b;
  }

  function renderOverview(r) {
    const L = state.lang;
    const C = window.PSCharts;
    const p = el('div', 'panel overview');
    p.dataset.overview = '1';
    p.append(el('h2', null, t('ov.title')));
    const grid = el('div', 'ov-grid');
    grid.append(chartBox(t('ov.ring'), C.ring(r.overall.score, `${t('result.overall')}: ${r.overall.score === null ? t('result.notChecked') : r.overall.score}`), 'ov-ring'));
    const items = weightedSections(r).map((s) => ({ label: t(`section.${s.id}`), short: t(`short.${s.id}`), value: s.score }));
    grid.append(chartBox(t('ov.radar'), C.radar(items, t('ov.radar')), 'ov-radar'));
    p.append(grid);
    const sm = r.summary || { strengths: [], weaknesses: [], lost: [] };
    const sides = el('div', 'sides');
    const listBox = (title, arr, cls) => {
      const b = el('div', `side-list ${cls}`);
      b.append(el('h3', null, title));
      if (!arr.length) b.append(el('p', 'hint', t('ov.none')));
      const ul = el('ul');
      for (const x of arr) { const li = el('li'); if (x.level) li.append(levelChip(x.level), document.createTextNode(' ')); li.append(document.createTextNode(x.text[L])); ul.append(li); }
      b.append(ul);
      return b;
    };
    sides.append(listBox(t('ov.strengths'), sm.strengths, 'strong'), listBox(t('ov.weaknesses'), sm.weaknesses, 'weak'));
    p.append(sides);
    if (sm.lost.length) {
      const items2 = sm.lost.map((l) => ({ label: t(`section.${l.section}`), value: l.total, note: `-${l.total}`, color: 'var(--bad)', title: l.rules.map((x) => `${x.title[L]}: -${x.points}`).join('\n') }));
      p.append(chartBox(t('ov.lost'), C.bars(items2, { max: 100, cls: 'lost' }), 'ov-lost'));
    }
    const hist = state.history[r.project.path];
    if (hist && hist.length >= 2) {
      // Одна версия у всех оценок - подписи датами, а не «v0.1.0 v0.1.0 v0.1.0» (ревью 30.10, В8).
      const sameVer = new Set(hist.map((h) => h.version || '')).size < hist.length;
      const day = (h) => { const d = new Date(h.date); return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`; };
      const sameDay = new Set(hist.map(day)).size < hist.length;
      const hm = (h) => { const d = new Date(h.date); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
      const labels = hist.map((h) => (h.version && !sameVer ? `v${h.version}` : sameDay ? hm(h) : day(h)));
      const series = [{ name: t('ov.overall'), points: hist.map((h) => h.overall), color: 'var(--accent)' }];
      const tests = hist.map((h) => (h.tests && h.tests.total !== undefined ? h.tests.total : null));
      const tc = el('div');
      tc.append(C.line(series, labels, { min: 0, max: 100, label: t('ov.trend'), width: lineWidth() }));
      if (tests.some((x) => x !== null)) tc.append(C.line([{ name: t('ov.tests'), points: tests, color: 'var(--good)' }], labels, { label: t('ov.testsTrend'), width: lineWidth() }));
      p.append(chartBox(t('ov.trend'), tc, 'ov-trend'));
    } else {
      p.append(el('p', 'hint', t('ov.trendHint')));
    }
    const row = el('div', 'run-row');
    const ex = el('button', 'btn', t('export.button'));
    ex.type = 'button';
    ex.id = 'export';
    ex.addEventListener('click', () => exportReport());
    row.append(ex);
    if (state.exported && state.exported.path === r.project.path) {
      for (const k of ['html', 'md']) {
        const a = el('a', 'export-link', t(`export.${k}`));
        a.href = `/api/report-file?file=${encodeURIComponent(state.exported[k])}${KEY ? `&key=${KEY}` : ''}`;
        a.target = '_blank';
        a.rel = 'noopener';
        row.append(a);
      }
      row.append(el('span', 'hint export-dir mono', state.exported.dir));
    }
    p.append(row);
    return p;
  }

  async function loadHistory(p) {
    try { state.history[p] = await (await api(`/api/history?path=${encodeURIComponent(p)}`)).json(); } catch (e) { state.history[p] = []; }
    if (state.report && state.report.project.path === p) renderResult();
  }

  async function exportReport() {
    const r = state.report;
    try {
      const res = await postJson('/api/export', { path: r.project.path, lang: state.lang });
      const data = await res.json();
      if (res.ok) state.exported = Object.assign({ path: r.project.path }, data);
      else state.error = { key: 'error.server', params: { msg: data.error || res.status } };
    } catch (e) { state.error = { key: 'error.server', params: { msg: e.message } }; }
    renderForm();
    renderResult();
  }

  // Тесты: тепловая карта покрытия по файлам и мутанты.
  function renderTestCharts(runs) {
    const C = window.PSCharts;
    const wrap = el('div', 'test-charts');
    const files = runs.flatMap((r) => (r.files || []).map((f) => Object.assign({ lang: r.lang }, f))).filter((f) => !f.ui);
    if (files.length) {
      const items = files.map((f) => ({ label: f.file, value: f.branches.total ? pct(f.branches.covered, f.branches.total) : pct(f.lines.covered, f.lines.total), f }));
      items.sort((a, b) => (a.value ?? 101) - (b.value ?? 101));
      wrap.append(chartBox(t('charts.heat'), C.heat(items, { onClick: (it) => openFile(it.f) }), 'heat-box'));
    }
    const mut = runs.filter((r) => r.mutants && r.mutants.total);
    if (mut.length) {
      const items = [];
      for (const r of mut) {
        items.push({ label: `${r.lang}: ${t('charts.caught')}`, value: r.mutants.caught, color: 'var(--good)' });
        items.push({ label: `${r.lang}: ${t('charts.survived')}`, value: r.mutants.total - r.mutants.caught, color: 'var(--bad)' });
      }
      wrap.append(chartBox(t('charts.mutants'), C.bars(items), 'mut-box'));
    }
    return wrap;
  }

  // Скорость: память по запускам подряд.
  function renderMemory(run) {
    const C = window.PSCharts;
    const labels = run.launches.map((_, i) => String(i + 1));
    return chartBox(t('charts.memory'), C.line([{ name: 'MB', points: run.launches, color: 'var(--accent)' }], labels, { label: t('charts.memory'), width: lineWidth() }), 'mem-box');
  }

  // ---------- Рейтинг «все мои» ----------
  function renderRating(box) {
    const C = window.PSCharts;
    const p = el('div', 'panel rating');
    p.dataset.rating = '1';
    p.append(el('h2', null, t('rating.title')), el('p', 'hint', t('rating.hint')));
    const row = el('div', 'run-row');
    const job = state.ratingJob;
    const active = job && (job.status === 'queued' || job.status === 'running');
    const go = el('button', 'btn btn-primary', t('rating.start'));
    go.type = 'button';
    go.id = 'rate-all';
    go.disabled = !!active;
    go.addEventListener('click', () => startRating());
    row.append(go);
    if (active) {
      const cancel = el('button', 'btn', t('run.cancel'));
      cancel.type = 'button';
      cancel.id = 'rate-cancel';
      cancel.addEventListener('click', () => postJson(`/api/jobs/${job.id}/cancel`, {}).catch(() => {}));
      const last = job.steps.length ? job.steps[job.steps.length - 1] : null;
      const st = el('span', 'run-status');
      st.setAttribute('role', 'status');
      st.append(el('span', 'spinner'), el('span', null, last ? t('rating.progress', { i: last.i, n: last.n, name: last.name }) : t('step.queued')));
      row.append(cancel, st);
    }
    p.append(row);
    box.append(p);
    const data = state.rating;
    if (!data || !data.rows || !data.rows.length) { p.append(el('p', 'hint', t('rating.empty'))); return; }
    p.append(el('p', 'hint', t('rating.when', { date: data.date.slice(0, 16).replace('T', ' '), n: data.rows.length })));
    // Фильтры: язык и раздел.
    const filters = el('div', 'run-row filters');
    const langs = [...new Set(data.rows.flatMap((x) => x.langs || []))].sort();
    const sel = (id, label, options, value, onChange) => {
      const l = el('label', 'filter-label');
      l.htmlFor = id;
      l.textContent = label;
      const s = el('select', 'field');
      s.id = id;
      for (const [v, txt] of options) { const o = el('option', null, txt); o.value = v; if (v === value) o.selected = true; s.append(o); }
      s.addEventListener('change', () => onChange(s.value));
      filters.append(l, s);
    };
    sel('rating-lang', t('rating.lang'), [['', t('rating.all')], ...langs.map((x) => [x, x])], state.ratingLang, (v) => { state.ratingLang = v; renderResult(); });
    const SECS = ['tests', 'code', 'security', 'look', 'build', 'docs', 'speed'];
    sel('rating-section', t('rating.section'), [['', t('rating.overall')], ...SECS.map((x) => [x, t(`section.${x}`)])], state.ratingSection, (v) => { state.ratingSection = v; renderResult(); });
    p.append(filters);
    let rows = data.rows.filter((x) => !state.ratingLang || (x.langs || []).includes(state.ratingLang));
    const valOf = (x) => (state.ratingSection ? x.sections[state.ratingSection] : x.overall);
    // Таблица «проекты x разделы» цветом, сортировка по столбцу.
    // В узком окне все семь разделов не влезают: остаются общий балл и выбранный раздел.
    const shownSecs = window.innerWidth < 900 ? (state.ratingSection ? [state.ratingSection] : []) : SECS;
    // «Модели» - своя колонка, если хоть у одного проекта они с весом (ревью 30.10, Б19).
    const withModels = window.innerWidth >= 900 && !state.ratingSection && rows.some((x) => typeof x.models === 'number');
    const cols = [t('rating.project'), t('rating.overall'), ...shownSecs.map((x) => t(`short.${x}`)), ...(withModels ? [t('short.models')] : [])];
    if (state.ratingSort.col > cols.length - 1) state.ratingSort = { col: 1, desc: true };
    const sortKey = (x) => (state.ratingSort.col === 1 ? x.overall : state.ratingSort.col === 0 ? x.title
      : state.ratingSort.col - 2 < shownSecs.length ? x.sections[shownSecs[state.ratingSort.col - 2]] : x.models);
    rows = rows.slice().sort((a, b) => {
      const va = sortKey(a);
      const vb = sortKey(b);
      if (typeof va === 'string') return state.ratingSort.desc ? vb.localeCompare(va) : va.localeCompare(vb);
      const na = va === null || va === undefined ? -1 : va;
      const nb = vb === null || vb === undefined ? -1 : vb;
      return state.ratingSort.desc ? nb - na : na - nb;
    });
    const tableRows = rows.map((x) => ({ label: x.title || x.name, cells: [x.overall, ...shownSecs.map((s) => x.sections[s]), ...(withModels ? [typeof x.models === 'number' ? x.models : null] : [])], onClick: () => { state.view = 'project'; $('path').value = x.path; score(x.path); } }));
    p.append(chartBox(t('charts.table'), C.table(cols, tableRows, { sorted: state.ratingSort.col, desc: state.ratingSort.desc, onSort: (i) => { state.ratingSort = { col: i, desc: state.ratingSort.col === i ? !state.ratingSort.desc : i !== 0 }; renderResult(); } }), 'table-box'));
    const ranked = rows.filter((x) => valOf(x) !== null && valOf(x) !== undefined).sort((a, b) => valOf(b) - valOf(a));
    p.append(chartBox(t('charts.rating'), C.bars(ranked.map((x) => ({ label: x.title || x.name, value: valOf(x), color: C.scoreColor(valOf(x)) })), { max: 100 }), 'rank-box'));
    const names = { A: t('level.name.A'), B: t('level.name.B'), V: t('level.name.V') };
    p.append(chartBox(t('charts.counts'), C.stacked(rows.map((x) => ({ label: x.title || x.name, A: x.counts.A, B: x.counts.B, V: x.counts.V })), names), 'counts-box'));
  }

  async function startRating() {
    try {
      const r = await postJson('/api/rate-all', {});
      const data = await r.json();
      state.ratingJob = { id: data.id, status: 'queued', steps: [] };
      renderResult();
      pollRating(data.id);
    } catch (e) { state.error = { key: 'error.server', params: { msg: e.message } }; renderForm(); }
  }

  async function pollRating(id) {
    let j = null;
    try { j = await (await api(`/api/jobs/${id}`)).json(); } catch (e) { j = null; }
    if (!state.ratingJob || state.ratingJob.id !== id) return;
    if (j) {
      state.ratingJob.status = j.status;
      state.ratingJob.steps = j.steps || [];
      if (j.status === 'done' || j.status === 'cancelled') {
        try { state.rating = await (await api('/api/rating')).json(); } catch (e) { /* останется прежний */ }
      }
    }
    if (state.view === 'rating') renderResult();
    if (!j || j.status === 'queued' || j.status === 'running') setTimeout(() => pollRating(id), state.pollMs);
  }

  async function showView(v) {
    state.view = v;
    if (v === 'rating' && !state.rating) {
      try { state.rating = await (await api('/api/rating')).json(); } catch (e) { state.rating = null; }
    }
    renderResult();
  }

  // ---------- Ввод ссылкой и ZIP ----------
  async function importUrl() {
    const u = $('url').value.trim();
    if (!u) return;
    state.error = null;
    try {
      const r = await postJson('/api/import', { url: u });
      const data = await r.json();
      if (!r.ok) { state.error = { key: 'import.bad' }; renderForm(); return; }
      state.busy = true;
      renderForm();
      for (;;) {
        const j = await (await api(`/api/jobs/${data.id}`)).json();
        if (j.status === 'done') { state.busy = false; afterImport(j.result.path); return; }
        if (j.status === 'failed' || j.status === 'cancelled') { state.busy = false; state.error = { key: 'error.server', params: { msg: j.error || j.status } }; renderForm(); return; }
        await new Promise((ok) => setTimeout(ok, state.pollMs));
      }
    } catch (e) { state.busy = false; state.error = { key: 'error.server', params: { msg: e.message } }; renderForm(); }
  }

  async function importZip(file) {
    if (!file) return;
    state.error = null;
    try {
      const r = await api(`/api/import-zip?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: file });
      const data = await r.json();
      if (!r.ok) { state.error = { key: 'import.badZip' }; renderForm(); return; }
      afterImport(data.path);
    } catch (e) { state.error = { key: 'error.server', params: { msg: e.message } }; renderForm(); }
  }

  function afterImport(p) {
    state.untrusted.add(p);
    $('path').value = p;
    score(p);
  }

  // ---------- Доступ с телефона ----------
  async function toggleLan() {
    const on = !(state.lan && state.lan.enabled);
    try {
      const r = await postJson('/api/lan', { enable: on });
      const data = await r.json();
      state.lan = r.ok ? (on ? { enabled: true, url: data.url } : { enabled: false }) : { enabled: false, error: data.error || r.status };
    } catch (e) { state.lan = { enabled: false, error: e.message }; }
    renderLan();
  }

  function renderLan() {
    const box = $('lan-info');
    box.textContent = '';
    $('phone').textContent = t(state.lan && state.lan.enabled ? 'lan.close' : 'lan.button');
    if (!state.lan) return;
    if (state.lan.error) { box.append(el('p', 'error', t('lan.error', { msg: state.lan.error }))); return; }
    if (state.lan.enabled && state.lan.url) {
      box.append(el('p', 'hint', t('lan.open')));
      const a = el('a', 'mono lan-url', state.lan.url);
      a.href = state.lan.url;
      box.append(a);
    }
  }

  // Подпись плитки, которая не влезает целиком, убирается (имя остаётся во всплывающей подсказке):
  // обрезанный текст Алексей считает браком.
  function fitTileLabels() {
    for (const s of document.querySelectorAll('.tile-name')) {
      const tile = s.parentElement;
      if (s.scrollWidth > s.clientWidth + 1 || s.offsetWidth > tile.clientWidth || tile.scrollHeight > tile.clientHeight + 1) s.remove();
    }
  }

  // ---------- Прогон тестов (задача на сервере) ----------
  function renderRunPanel() {
    const p = el('div', 'panel run');
    p.dataset.run = '1';
    p.append(el('h2', null, t('run.title')), el('p', 'hint', t('run.hint')));
    const opts = el('div', 'run-opts');
    for (const k of ['look', 'speed', 'flaky', 'probe', 'mutants', 'full', 'deps']) {
      const lab = el('label', 'check');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = !!state.runOpts[k];
      box.dataset.opt = k;
      box.addEventListener('change', () => { state.runOpts[k] = box.checked; });
      lab.append(box, el('span', null, t(`run.${k}`)));
      opts.append(lab);
    }
    p.append(opts);
    const row = el('div', 'run-row');
    const job = state.job && state.job.path === state.current ? state.job : null;
    const active = job && (job.status === 'queued' || job.status === 'running');
    const go = el('button', 'btn btn-primary', t('run.start'));
    go.type = 'button';
    go.id = 'run-start';
    go.disabled = !!active;
    go.addEventListener('click', () => startRun(false));
    row.append(go);
    // Б7: тесты не запустились без node_modules - кнопка «поставить зависимости во временной копии и прогнать».
    const tnotes = ((state.report && state.report.sections.find((x) => x.id === 'tests')) || {}).runs || [];
    if (!active && !state.runOpts.deps && tnotes.some((x) => (x.notes || []).some((n) => String(n).startsWith('no-node-modules')))) {
      const dep = el('button', 'btn', t('run.depsGo'));
      dep.type = 'button';
      dep.id = 'run-deps';
      dep.addEventListener('click', () => { state.runOpts.deps = true; startRun(false); });
      row.append(dep);
    }
    if (active) {
      const cancel = el('button', 'btn', t('run.cancel'));
      cancel.type = 'button';
      cancel.id = 'run-cancel';
      cancel.addEventListener('click', () => cancelRun());
      const last = job.steps.length ? job.steps[job.steps.length - 1].step : 'queued';
      const st = el('span', 'run-status');
      st.setAttribute('role', 'status');
      st.append(el('span', 'spinner'), el('span', null, t('run.step', { step: t(`step.${last}`) })));
      row.append(cancel, st);
    } else if (job && job.status === 'confirm') {
      const yes = el('button', 'btn btn-primary', t('run.confirmYes'));
      yes.type = 'button';
      yes.id = 'run-confirm';
      yes.addEventListener('click', () => startRun(true));
      row.append(el('span', 'run-status warn', t('run.confirm')), yes);
    } else if (job && job.status !== 'done') {
      row.append(el('span', `run-status ${job.status}`, t(`run.${job.status}`, { msg: job.error || '' })));
    }
    p.append(row);
    return p;
  }

  async function startRun(confirm) {
    const p = state.current;
    if (!p) return;
    try {
      const r = await api('/api/deep', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p, parts: state.runOpts, confirm: confirm === true }) });
      const data = await r.json();
      // Код по ссылке или из ZIP: сначала спросить, можно ли запускать его тесты.
      if (r.status === 409) { state.job = { path: p, status: 'confirm', steps: [] }; renderResult(); return; }
      if (!r.ok) { state.job = { path: p, status: 'failed', steps: [], error: data.error || String(r.status) }; renderResult(); return; }
      state.job = { id: data.id, path: p, status: 'queued', steps: [] };
      renderResult();
      pollJob(data.id);
    } catch (e) {
      state.job = { path: p, status: 'failed', steps: [], error: e.message };
      renderResult();
    }
  }

  async function pollJob(id) {
    if (!state.job || state.job.id !== id) return;
    let j;
    try { j = await (await api(`/api/jobs/${id}`)).json(); } catch (e) { j = null; }
    if (!state.job || state.job.id !== id) return;
    if (j) {
      state.job.status = j.status;
      state.job.steps = j.steps || [];
      state.job.error = j.error;
      if (j.status === 'done' && state.current === state.job.path) { state.report = j.result; loadHistory(j.result.project.path); }
    }
    renderResult();
    if (!j || j.status === 'queued' || j.status === 'running') setTimeout(() => pollJob(id), state.pollMs);
  }

  async function cancelRun() {
    if (!state.job || !state.job.id) return;
    try { await api(`/api/jobs/${state.job.id}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (e) { /* ответит опрос */ }
  }

  // ---------- Предложенные тесты (П-725): ProjectScore сам пишет тесты, без ИИ ----------
  const GEN_KW = {
    python: 'and|as|assert|class|def|elif|else|except|False|for|from|if|import|in|is|None|not|or|pass|raise|return|True|try|while|with|yield',
    js: 'const|let|var|function|return|if|else|for|of|in|new|try|catch|throw|import|from|export|default|true|false|null|undefined|typeof|async|await',
    csharp: 'using|namespace|public|private|static|class|void|object|return|try|catch|new|true|false|null|string|int|double|decimal|bool|var',
    lua: 'local|function|end|if|then|else|elseif|return|for|do|while|in|nil|true|false|and|or|not',
  };
  // Подсветка: комментарии, строки, числа, слова языка - кусками через textContent.
  function highlight(code, lang) {
    const pre = el('pre', 'gen-code mono');
    const comment = lang === 'python' ? '#[^\n]*' : lang === 'lua' ? '--[^\n]*' : '//[^\n]*';
    const re = new RegExp(`(${comment})|("(?:\\\\.|[^"\\\\\n])*"|'(?:\\\\.|[^'\\\\\n])*')|(\\b\\d+(?:\\.\\d+)?\\b)|\\b(${GEN_KW[lang] || GEN_KW.js})\\b`, 'g');
    let last = 0;
    let m;
    while ((m = re.exec(code)) !== null) {
      if (m.index > last) pre.append(document.createTextNode(code.slice(last, m.index)));
      pre.append(el('span', m[1] ? 'hl-c' : m[2] ? 'hl-s' : m[3] ? 'hl-n' : 'hl-k', m[0]));
      last = m.index + m[0].length;
    }
    if (last < code.length) pre.append(document.createTextNode(code.slice(last)));
    return pre;
  }

  function genStep(step) {
    const m = String(step || '').match(/^gen\.(\w+)\.(\w+)(?: (\d+)\/(\d+))?$/);
    if (!m) return t(`step.${step}`);
    return t('gen.step', { lang: t(`gen.lang.${m[1]}`), stage: t(`gen.stage.${m[2]}`, { i: m[3] || '', n: m[4] || '' }) });
  }

  // Причины пробников (они пишут по-английски) - для русской страницы.
  const GEN_WHY_RU = {
    'input/output, time or randomness in the body': 'ввод-вывод, время или случайность внутри',
    'writes files, starts programs or uses the network': 'пишет файлы, запускает программы или ходит в сеть',
    'not deterministic': 'отвечает по-разному на одно и то же',
    'no plain answers': 'нет ответов, которые можно записать в тест',
    'no parameters': 'без параметров',
    'more than 5 parameters': 'больше 5 параметров',
    'parameter type not found': 'не подобрать вид параметра',
    'hangs or too slow': 'зависает или слишком долго',
    'hangs or crashes': 'зависает или падает',
    'destructured or rest parameters': 'параметры-деструктуризация или ...rest',
    'returns a promise': 'асинхронная',
    'no lupa in the project Python': 'в Python проекта нет lupa',
    'harness failed': 'харнесс не отработал',
    'load failed': 'файл не загрузился',
  };
  const GEN_WHY_RU_RE = [[/^calls the game \((\w+)\)$/, 'вызывает игру ($1)'], [/^import failed: (\w+)$/, 'модуль не импортировался: $1'],
    [/^line (\d+): (.+) on import$/, 'строка $1: при импорте выполняется код'], [/^load failed: (\w+)$/, 'файл не загрузился: $1'], [/^randomness, os or io$/, 'случайность, os или io']];
  function genWhy(why) {
    const dict = I18N[state.lang] || {};
    const key = `gen.why.${why}`;
    if (dict[key] !== undefined) return dict[key];
    if (state.lang !== 'ru') return why;
    if (GEN_WHY_RU[why]) return GEN_WHY_RU[why];
    for (const [re, rep] of GEN_WHY_RU_RE) if (re.test(why)) return why.replace(re, rep);
    return why;
  }

  function renderGenPanel() {
    const p = el('div', 'panel gen');
    p.id = 'gen-panel';
    p.append(el('h2', null, t('gen.title')), el('p', 'hint', t('gen.hint')));
    // Как пользоваться: шаги, где команды запуска - в `...` (показываются кодом).
    const help = el('details', 'gen-help');
    help.id = 'gen-help';
    help.append(el('summary', null, t('gen.help.title')));
    const ol = el('ol');
    for (let i = 1; i <= 5; i++) {
      const li = el('li');
      String(t(`gen.help.${i}`)).split('`').forEach((part, j) => { if (part) li.append(j % 2 ? el('code', null, part) : document.createTextNode(part)); });
      ol.append(li);
    }
    help.append(ol);
    p.append(help);
    const g = state.gen && state.gen.path === state.current ? state.gen : null;
    const active = g && (g.status === 'queued' || g.status === 'running');
    const row = el('div', 'run-row');
    const go = el('button', 'btn btn-primary', t(g && g.status === 'done' ? 'gen.again' : 'gen.start'));
    go.type = 'button';
    go.id = 'gen-start';
    go.disabled = !!active;
    go.addEventListener('click', () => startGen(false));
    row.append(go);
    if (active) {
      const cancel = el('button', 'btn', t('run.cancel'));
      cancel.type = 'button';
      cancel.id = 'gen-cancel';
      cancel.addEventListener('click', async () => { try { await api(`/api/jobs/${g.id}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (e) { /* ответит опрос */ } });
      const last = g.steps.length ? g.steps[g.steps.length - 1].step : 'queued';
      const st = el('span', 'run-status');
      st.setAttribute('role', 'status');
      st.append(el('span', 'spinner'), el('span', null, t('run.step', { step: genStep(last) })));
      row.append(cancel, st);
    } else if (g && g.status === 'confirm') {
      const yes = el('button', 'btn btn-primary', t('run.confirmYes'));
      yes.type = 'button';
      yes.addEventListener('click', () => startGen(true));
      row.append(el('span', 'run-status warn', t('run.confirm')), yes);
    } else if (g && g.status !== 'done') {
      row.append(el('span', `run-status ${g.status}`, t(`run.${g.status}`, { msg: g.error || '' })));
    }
    p.append(row);
    if (g && g.status === 'done' && g.result) p.append(renderGenResult(g));
    return p;
  }

  function renderGenResult(g) {
    const r = g.result;
    const wrap = el('div', 'gen-result');
    const dropped = r.langs.reduce((a, l) => a + l.dropped.filter((d) => d.test).length, 0);
    const caught = r.langs.reduce((a, l) => a + l.mutants.caught, 0);
    const total = r.langs.reduce((a, l) => a + l.mutants.total, 0);
    const chips = el('div', 'chips gen-sum');
    chips.append(el('span', 'chip', t('gen.written', { n: r.written })), el('span', 'chip good', t('gen.kept', { n: r.kept })),
      el('span', 'chip', t('gen.dropped', { n: dropped })), el('span', 'chip', t('gen.mutants', { c: caught, n: total })));
    wrap.append(chips);
    if (!r.langs.length) wrap.append(el('p', 'hint', t('gen.noLangs')));
    for (const l of r.langs) {
      const line = el('p', 'gen-lang');
      line.append(el('b', null, `${t(`gen.lang.${l.lang}`)}: `), document.createTextNode(t('gen.langLine', { w: l.written, k: l.kept.length, c: l.mutants.caught, n: l.mutants.total })));
      for (const n of l.notes || []) line.append(el('span', 'c-note', ` (${genWhy(n)})`));
      wrap.append(line);
    }
    if (r.files.length) {
      const acts = el('div', 'run-row gen-actions');
      const a = el('a', 'btn btn-primary', t('gen.patch'));
      a.id = 'gen-patch';
      a.href = `/api/gen/patch?job=${encodeURIComponent(g.id)}${KEY ? `&key=${encodeURIComponent(KEY)}` : ''}`;
      a.setAttribute('download', '');
      acts.append(a);
      if (!state.fromLan) {   // ветка пишет в репо проекта - только с самого ПК
        const b = el('button', 'btn', t('gen.branch'));
        b.type = 'button';
        b.id = 'gen-branch';
        b.disabled = !!g.branch;
        b.addEventListener('click', () => makeBranch(g));
        acts.append(b);
      }
      if (g.branch) acts.append(el('span', `run-status ${g.branch.ok ? 'done' : 'failed'}`, g.branch.ok ? t('gen.branchOk', { b: g.branch.branch, c: String(g.branch.commit).slice(0, 7) }) : t('gen.branchFail', { e: genWhy(g.branch.error) })));
      wrap.append(acts);
      wrap.append(el('h3', null, t('gen.keptTitle')));
      const ul = el('ul', 'gen-tests');
      for (const l of r.langs) {
        for (const k of l.kept) {
          const li = el('li');
          li.append(el('span', 'mono', k.target), el('span', 'c-note', ` - ${t('gen.catches', { n: k.kills.length })}`));
          const sub = el('ul', 'gen-kills');
          // Мутант в файле самой функции - только «строка N»: длинный путь не повторяется шесть раз (с телефона).
          const own = k.target.split(': ')[0];
          for (const m of k.kills.slice(0, 6)) {
            const li2 = el('li', 'mono');
            li2.append(el('span', null, m.file === own ? t('gen.line', { n: m.line }) : `${m.file}:${m.line}`), document.createTextNode(' '), el('span', 'gen-desc', m.desc));
            sub.append(li2);
          }
          if (k.kills.length > 6) sub.append(el('li', 'hint', t('gen.more', { n: k.kills.length - 6 })));
          li.append(sub);
          ul.append(li);
        }
      }
      wrap.append(ul);
      for (const f of r.files) {
        const d = el('details', 'gen-file');
        d.append(el('summary', 'mono', f.path), highlight(f.content, f.lang));
        wrap.append(d);
      }
    }
    const all = [];
    for (const l of r.langs) {
      for (const d of l.dropped) all.push(`${d.test ? d.test.split('::').pop() : d.target} - ${genWhy(d.why)}`);
      for (const s of l.skipped || []) all.push(`${s.file} - ${genWhy(s.why)}`);
    }
    if (all.length) {
      const d = el('details', 'gen-dropped');
      d.append(el('summary', null, t('gen.droppedTitle', { n: all.length })));
      const ul = el('ul');
      for (const s of all.slice(0, 300)) ul.append(el('li', null, s));
      d.append(ul);
      wrap.append(d);
    }
    return wrap;
  }

  async function startGen(confirm) {
    const p = state.current;
    if (!p) return;
    try {
      const r = await api('/api/gen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p, confirm: confirm === true }) });
      const data = await r.json();
      if (r.status === 409) { state.gen = { path: p, status: 'confirm', steps: [] }; renderResult(); return; }
      if (!r.ok) { state.gen = { path: p, status: 'failed', steps: [], error: data.error || String(r.status) }; renderResult(); return; }
      state.gen = { id: data.id, path: p, status: 'queued', steps: [] };
      renderResult();
      pollGen(data.id);
    } catch (e) {
      state.gen = { path: p, status: 'failed', steps: [], error: e.message };
      renderResult();
    }
  }

  async function pollGen(id) {
    if (!state.gen || state.gen.id !== id) return;
    let j;
    try { j = await (await api(`/api/jobs/${id}`)).json(); } catch (e) { j = null; }
    if (!state.gen || state.gen.id !== id) return;
    if (j) Object.assign(state.gen, { status: j.status, steps: j.steps || [], error: j.error, result: j.result });
    renderResult();
    if (!j || j.status === 'queued' || j.status === 'running') setTimeout(() => pollGen(id), state.pollMs);
  }

  async function makeBranch(g) {
    try {
      const r = await api('/api/gen/branch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job: g.id }) });
      g.branch = await r.json();
      if (!r.ok && !g.branch.error) g.branch = { ok: false, error: String(r.status) };
    } catch (e) {
      g.branch = { ok: false, error: e.message };
    }
    renderResult();
  }

  // ---------- Снимки вида (раздел «Вид») ----------
  function renderShots(shots) {
    const wrap = el('div', 'shots-wrap');
    wrap.append(el('h3', null, t('shots.title')), el('p', 'hint', t('shots.hint')));
    const grid = el('div', 'shots');
    for (const s of shots) {
      const a = el('a', 'shot');
      a.href = `/api/shot?file=${encodeURIComponent(s.file)}`;
      a.target = '_blank';
      a.rel = 'noopener';
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.src = a.href;
      img.alt = t('shots.alt', { page: s.page, size: s.size, scheme: t(`shots.${s.scheme}`) });
      a.append(img, el('span', 'shot-cap', `${s.page} · ${s.size} px · ${t(`shots.${s.scheme}`)}`));
      grid.append(a);
    }
    wrap.append(grid);
    return wrap;
  }

  // ---------- Плитки сложных мест (раздел «Код») ----------
  // Площадь - строки файла, цвет - сложность самой сложной функции, а если был прогон
  // тестов - покрытие (слабо покрыто = красное). Плитки - HTML, чтобы подписи читались.
  function tileColor(t) {
    if (t.coverage !== null && t.coverage !== undefined) return t.coverage >= 80 ? 'var(--good)' : t.coverage >= 50 ? 'var(--mid)' : 'var(--bad)';
    return t.complexity <= 10 ? 'var(--good)' : t.complexity <= 25 ? 'var(--mid)' : 'var(--bad)';
  }

  function renderTiles(tiles) {
    const wrap = el('div', 'tiles-wrap');
    const anyCov = tiles.some((x) => x.coverage !== null && x.coverage !== undefined);
    wrap.append(el('h3', null, t('tiles.title')), el('p', 'hint', t(anyCov ? 'tiles.hintCov' : 'tiles.hint')));
    const box = el('div', 'tiles');
    box.setAttribute('role', 'list');
    const narrow = window.innerWidth < 900;
    const W = 100;
    const H = narrow ? 120 : 45;
    const shown = tiles.slice(0, 80);
    for (const r of window.PSCharts.treemap(shown.map((x) => Object.assign({ value: x.lines }, x)), W, H)) {
      const d = el('div', 'tile');
      d.setAttribute('role', 'listitem');
      d.style.left = `${r.x}%`;
      d.style.top = `${(r.y / H) * 100}%`;
      d.style.width = `${r.w}%`;
      d.style.height = `${(r.h / H) * 100}%`;
      d.style.setProperty('--tile', tileColor(r.item));
      const info = t('tiles.info', { file: r.item.file, lines: r.item.lines, cx: r.item.complexity, cov: r.item.coverage === null || r.item.coverage === undefined ? '-' : `${num(r.item.coverage)} %`, ch: r.item.changes });
      d.title = info;
      d.setAttribute('aria-label', info);
      if (r.w > (narrow ? 22 : 9) && (r.h / H) * 100 > (narrow ? 9 : 16)) d.append(el('span', 'tile-name', r.item.file.split('/').pop()));
      box.append(d);
    }
    box.style.paddingBottom = narrow ? '120%' : '45%';
    wrap.append(box);
    return wrap;
  }

  // ---------- Карта покрытия ----------
  function pct(c, total) { return total ? Math.round((c / total) * 1000) / 10 : null; }

  function renderCoverage(runs) {
    const p = el('div', 'panel cov');
    p.dataset.coverage = '1';
    p.append(el('h2', null, t('cov.title')), el('p', 'hint', t('cov.hint')));
    const list = el('ul', 'cov-files');
    const files = runs.flatMap((r) => r.files.map((f) => Object.assign({ lang: r.lang }, f)));
    files.sort((a, b) => (pct(a.branches.covered, a.branches.total) ?? 101) - (pct(b.branches.covered, b.branches.total) ?? 101) || a.file.localeCompare(b.file));
    for (const f of files) {
      const li = el('li');
      const b = el('button', 'cov-file');
      b.type = 'button';
      b.dataset.file = f.file;
      if (state.covFile && state.covFile.file === f.file) b.setAttribute('aria-current', 'true');
      const bp = pct(f.branches.covered, f.branches.total);
      const lp = pct(f.lines.covered, f.lines.total);
      const val = el('span', 'cov-val', `${t('cov.branches')} ${bp === null ? '-' : `${num(bp)} %`} · ${t('cov.lines')} ${lp === null ? '-' : `${num(lp)} %`}`);
      // Цвет - квадратиком рядом, а не цветом текста: жёлтый текст на светлой теме не читается.
      if (bp !== null) { const dot = el('i', 'cov-dot'); dot.style.background = barColor(bp); val.prepend(dot); }
      b.append(el('span', 'cov-name mono', f.file), val);
      if (f.ui) b.append(el('span', 'cov-tag', t('cov.window')));
      else if (f.core) b.append(el('span', 'cov-tag', t('cov.core')));
      b.addEventListener('click', () => openFile(f));
      li.append(b);
      list.append(li);
    }
    p.append(list);
    if (state.covFile) p.append(renderSource());
    return p;
  }

  async function openFile(f) {
    const root = state.report.project.path;
    state.covFile = { file: f.file, data: f, text: null, error: null };
    renderResult();
    try {
      const r = await api(`/api/source?path=${encodeURIComponent(root)}&file=${encodeURIComponent(f.file)}`);
      const data = await r.json();
      if (!state.covFile || state.covFile.file !== f.file) return;
      if (r.ok) state.covFile.text = data.text; else state.covFile.error = data.error || String(r.status);
    } catch (e) {
      if (state.covFile) state.covFile.error = e.message;
    }
    renderResult();
  }

  function renderSource() {
    const c = state.covFile;
    const box = el('div', 'cov-source');
    const head = el('div', 'cov-head');
    head.append(el('strong', 'mono', c.file));
    const legend = el('span', 'cov-legend');
    for (const k of ['hit', 'part', 'miss']) { const s = el('span', `lg lg-${k}`, t(`cov.${k}`)); legend.append(s); }
    head.append(legend);
    box.append(head);
    if (c.error) { box.append(el('p', 'error', t('error.server', { msg: c.error }))); return box; }
    if (c.text === null) { box.append(el('p', 'hint', t('loading.file'))); return box; }
    const miss = new Set(c.data.missing || []);
    const part = new Set(c.data.partial || []);
    const hit = new Set(c.data.covered || []);
    const ol = el('ol', 'code mono');
    c.text.split(/\r?\n/).forEach((line, i) => {
      const n = i + 1;
      const cls = miss.has(n) ? 'miss' : part.has(n) ? 'part' : hit.has(n) ? 'hit' : '';
      const li = el('li', cls ? `ln ${cls}` : 'ln');
      li.dataset.line = String(n);
      li.append(el('span', 'num', n), el('span', 'src', line || ' '));
      ol.append(li);
    });
    box.append(ol);
    return box;
  }

  // Панель раздела: что проверено и находки.
  function details(title, s, data) {
    const L = state.lang;
    const p = el('div', 'panel');
    Object.assign(p.dataset, data);
    p.append(el('h2', null, title));
    const checks = el('ul', 'checks');
    for (const c of s.checks) {
      const li = el('li');
      const mark = el('span', `mark ${c.status}`, { ok: '✓', fail: '✗', skip: '?', na: '○' }[c.status]);
      mark.title = t(`status.${c.status}`);
      mark.setAttribute('aria-label', t(`status.${c.status}`));
      const txt = el('span', 'c-text', c.name ? c.name[L] : t(`check.${c.id}`));
      if (c.note) { txt.append(document.createTextNode(' ')); txt.append(el('span', 'c-note', `(${c.note[L]})`)); }
      li.append(mark, txt);
      checks.append(li);
    }
    p.append(checks);
    p.append(el('h3', null, t('result.findings')));
    if (s.findings.length === 0) {
      p.append(el('p', 'ok-all', t('result.noFindings')));
    } else {
      const fl = el('ul', 'findings');
      for (const f of s.findings) {
        const li = el('li', 'finding');
        li.dataset.rule = f.rule;
        const tx = f.text[L];
        li.append(levelChip(f.level), el('span', 'f-title', tx.title));
        if (f.file) li.append(el('span', 'f-where mono', `${f.file}${f.line ? `:${f.line}` : ''}`));
        li.append(el('p', 'f-why', tx.why), el('p', 'f-fix', tx.fix));
        fl.append(li);
      }
      p.append(fl);
    }
    return p;
  }

  // ---------- Запуск ----------
  async function init() {
    const savedLang = stored(LANG_KEY);
    state.lang = savedLang === 'en' ? 'en' : 'ru';
    setTheme(currentTheme());   // theme.js уже поставил запомненную (и перенёс старую) - здесь кнопка, карточки, эффекты
    $('lang').addEventListener('click', () => setLang(state.lang === 'ru' ? 'en' : 'ru'));
    $('theme-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      if ($('theme-menu').hidden) openThemeMenu(); else closeThemeMenu();
    });
    document.addEventListener('click', (e) => { if (!e.target.closest('.theme-picker')) closeThemeMenu(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !$('theme-menu').hidden) { closeThemeMenu(); $('theme-btn').focus(); }
    });
    // Плитки и подписи считаются под ширину окна: окно изменилось - перерисовать.
    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (state.report || state.view === 'rating') renderResult(); }, 150);
    });
    // окна снега и развёртки над панелями: панели двигаются и меняют размер - дыры следом
    if (window.ResizeObserver) new ResizeObserver(refreshFx).observe(document.body);
    window.addEventListener('scroll', refreshFx, { passive: true, capture: true });
    $('filter').addEventListener('input', (e) => { state.filter = e.target.value; renderProjects(); });
    $('score-form').addEventListener('submit', (e) => { e.preventDefault(); score($('path').value); });
    $('tab-project').addEventListener('click', () => showView('project'));
    $('tab-rating').addEventListener('click', () => showView('rating'));
    $('import').addEventListener('click', () => importUrl());
    $('zip-btn').addEventListener('click', () => $('zip').click());
    $('zip').addEventListener('change', (e) => importZip(e.target.files[0]));
    $('phone').addEventListener('click', () => toggleLan());
    setLang(state.lang);
    try {
      const st = await (await api('/api/state')).json();
      $('ver').textContent = `v${st.version}`;
      state.lan = st.lan || null;
      state.fromLan = !!st.fromLan;
      if (st.fromLan) $('phone').hidden = true;
      renderLan();
    } catch (e) { /* сервер ответит позже */ }
    try {
      state.projects = await (await api('/api/projects')).json();
    } catch (e) {
      state.projects = [];
    }
    state.projectsLoaded = true;
    renderProjects();
  }

  window.ProjectScoreApp = { setTheme, setLang, score, state, showView, renderResult };
  init();
}());
