'use strict';
// Страница ProjectScore: список проектов, ввод папки, результат оценки.
// Всё, что приходит с сервера, вставляется через textContent - никакого innerHTML с данными.

(function () {
  const I18N = window.PS_I18N;
  const THEMES = ['glass', 'formal', 'light', 'night', 'warm'];
  const SWATCH = { glass: 'linear-gradient(135deg, #5b8def, #9d5bef)', formal: '#4a7ab8', light: '#e8ecf3', night: '#08090e', warm: 'linear-gradient(135deg, #d08a3c, #b4562f)' };
  const THEME_KEY = 'projectscore-theme';
  const LANG_KEY = 'projectscore-lang';

  const state = { lang: 'ru', projects: [], filter: '', report: null, current: null, busy: false, error: null, loading: null, reqId: 0, job: null, runOpts: { look: true, speed: false, flaky: false, probe: false, mutants: false, full: false }, covFile: null, pollMs: 1000 };
  const $ = (id) => document.getElementById(id);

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
  function currentTheme() {
    const id = document.documentElement.getAttribute('data-theme') || 'glass';
    return THEMES.includes(id) ? id : 'glass';
  }

  function setTheme(id) {
    const theme = THEMES.includes(id) ? id : 'glass';
    if (theme === 'glass') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', theme);
    store(THEME_KEY, theme);
    renderThemeMenu();
    return theme;
  }

  function renderThemeMenu() {
    const box = $('theme-menu');
    box.textContent = '';
    const active = currentTheme();
    for (const id of THEMES) {
      const b = el('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', String(id === active));
      b.dataset.theme = id;
      const sw = el('span', 'swatch');
      sw.style.background = SWATCH[id];
      b.append(sw, el('span', null, t(`theme.${id}`)));
      b.addEventListener('click', () => { setTheme(id); closeThemeMenu(); $('theme-btn').focus(); });
      box.append(b);
    }
  }

  function openThemeMenu() {
    $('theme-menu').hidden = false;
    $('theme-btn').setAttribute('aria-expanded', 'true');
    const cur = $('theme-menu').querySelector('[aria-checked="true"]');
    if (cur) cur.focus();
  }
  function closeThemeMenu() {
    $('theme-menu').hidden = true;
    $('theme-btn').setAttribute('aria-expanded', 'false');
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
    renderThemeMenu();
    renderProjects();
    renderForm();
    renderResult();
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
      const r = await fetch('/api/score', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p }) });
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
    const r = state.report;
    if (state.loading) { renderLoading(box); return; }
    if (!r) { if (!state.error) renderWelcome(box); return; }
    const L = state.lang;

    const sum = el('div', 'panel summary');
    const big = el('div', `big${r.overall.score === null ? ' none' : ''}`, r.overall.score === null ? t('result.notChecked') : r.overall.score);
    big.setAttribute('aria-label', `${t('result.overall')}: ${big.textContent}`);
    const who = el('div', 'who');
    who.append(el('h2', null, r.project.name), el('div', 'path mono', r.project.path));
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

    const secs = el('div', 'panel');
    secs.append(el('h2', null, t('result.sections')));
    const ul = el('ul', 'sections');
    for (const s of r.sections) {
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
      if (!none && s.note) li.append(el('small', 'sec-note', s.note[L]));
      ul.append(li);
    }
    secs.append(ul);
    box.append(secs);
    box.append(renderRunPanel());
    const covRuns = ((r.sections.find((x) => x.id === 'tests') || {}).runs || []).filter((x) => x.files && x.files.length);
    if (covRuns.length) box.append(renderCoverage(covRuns));

    for (const s of r.sections.filter((x) => x.checks.length > 0)) {
      const p = details(`${t(`section.${s.id}`)}: ${t('result.checks')}`, s, { details: s.id });
      if (s.id === 'code' && s.tiles && s.tiles.length) p.append(renderTiles(s.tiles));
      if (s.id === 'look' && s.shots && s.shots.length) p.append(renderShots(s.shots));
      box.append(p);
    }
    for (const x of Object.values(r.extras || {})) {
      box.append(details(`${t(`extra.${x.id}`)} (${t('result.noScore')})`, x, { extra: x.id }));
    }
    fitTileLabels();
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
    for (const k of ['look', 'speed', 'flaky', 'probe', 'mutants', 'full']) {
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
    go.addEventListener('click', () => startRun());
    row.append(go);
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
    } else if (job && job.status !== 'done') {
      row.append(el('span', `run-status ${job.status}`, t(`run.${job.status}`, { msg: job.error || '' })));
    }
    p.append(row);
    return p;
  }

  async function startRun() {
    const p = state.current;
    if (!p) return;
    try {
      const r = await fetch('/api/deep', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p, parts: state.runOpts }) });
      const data = await r.json();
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
    try { j = await (await fetch(`/api/jobs/${id}`)).json(); } catch (e) { j = null; }
    if (!state.job || state.job.id !== id) return;
    if (j) {
      state.job.status = j.status;
      state.job.steps = j.steps || [];
      state.job.error = j.error;
      if (j.status === 'done' && state.current === state.job.path) state.report = j.result;
    }
    renderResult();
    if (!j || j.status === 'queued' || j.status === 'running') setTimeout(() => pollJob(id), state.pollMs);
  }

  async function cancelRun() {
    if (!state.job || !state.job.id) return;
    try { await fetch(`/api/jobs/${state.job.id}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (e) { /* ответит опрос */ }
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
    const narrow = window.innerWidth < 760;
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
      const r = await fetch(`/api/source?path=${encodeURIComponent(root)}&file=${encodeURIComponent(f.file)}`);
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
    setTheme(stored(THEME_KEY) || currentTheme());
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
      resizeTimer = setTimeout(() => { if (state.report) renderResult(); }, 150);
    });
    $('filter').addEventListener('input', (e) => { state.filter = e.target.value; renderProjects(); });
    $('score-form').addEventListener('submit', (e) => { e.preventDefault(); score($('path').value); });
    setLang(state.lang);
    try {
      const st = await (await fetch('/api/state')).json();
      $('ver').textContent = `v${st.version}`;
    } catch (e) { /* сервер ответит позже */ }
    try {
      state.projects = await (await fetch('/api/projects')).json();
    } catch (e) {
      state.projects = [];
    }
    state.projectsLoaded = true;
    renderProjects();
  }

  window.ProjectScoreApp = { setTheme, setLang, score, state };
  init();
}());
