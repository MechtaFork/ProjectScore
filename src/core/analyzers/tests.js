'use strict';
// Раздел «Тесты» (этапы 3-4). Быстрая оценка - только чтение: есть ли тесты, пустые и
// навсегда пропущенные, законы со случайными входами, mutate-скрипт. Прогон (по кнопке) -
// результаты анализаторов языков (tests/python.js, tests/js.js, tests/csharp.js):
// зелёные/красные, покрытие по ветвям ядра и кода без окон, медленные, мигающие,
// проба «зелёные при любом коде», мутанты.

const path = require('path');
const { finding, check, sectionResult } = require('../format');
const { section } = require('../sections');
const { register, note } = require('../messages');
const { ctxOf } = require('../context');
const python = require('../tests/python');
const js = require('../tests/js');
const csharp = require('../tests/csharp');
const common = require('../tests/common');
const { settle, explain } = require('../tests/notes');

const CORE_GOAL = 90;
const ALL_GOAL = 80;
const LANG = { python: 'Python', js: 'JS', csharp: 'C#', lua: 'Lua', mods: { ru: 'моды', en: 'mods' } };

register({
  messages: {
    'tests.none': {
      ru: { title: 'Тестов нет', why: 'Любая правка может сломать программу, и никто этого не заметит.', fix: 'Начать с законов ядра: свойства, верные всегда, на случайных входах с зерном.' },
      en: { title: 'No tests', why: 'Any edit can break the program and nobody will notice.', fix: 'Start with laws for the core: properties that always hold, on random inputs with a seed.' },
    },
    'tests.red': {
      ru: { title: 'Красные тесты ({lang}): {count}', why: 'Тесты падают: либо сломан код, либо тесты устарели.', fix: 'Починить: {list}.' },
      en: { title: 'Failing tests ({lang}): {count}', why: 'Tests fail: either the code is broken or the tests are outdated.', fix: 'Fix: {list}.' },
    },
    'tests.env': {
      ru: { title: 'Тестам не хватает пакетов ({lang}): {list}', why: 'В окружении {env} нет нужных пакетов - тесты падают ещё до проверок, и результат ничего не говорит о коде.', fix: 'Завести у проекта своё окружение (.venv) с requirements-dev.txt; ProjectScore сам ничего не ставит.' },
      en: { title: 'Tests miss packages ({lang}): {list}', why: 'The {env} environment lacks packages, tests fail before any check and say nothing about the code.', fix: 'Give the project its own environment (.venv) with requirements-dev.txt; ProjectScore installs nothing itself.' },
    },
    'tests.noCoverage': {
      ru: { title: 'Покрытие не меряется ({lang})', why: 'В окружении тестов нет инструмента покрытия: неизвестно, какие ветви кода не проверены.', fix: 'Добавить coverage (Python) / c8 (JS) / coverlet (C#) в зависимости для тестов и порог по ветвям в CI.' },
      en: { title: 'Coverage is not measured ({lang})', why: 'The test environment has no coverage tool: nobody knows which branches are untested.', fix: 'Add coverage (Python) / c8 (JS) / coverlet (C#) to the test dependencies and a branch threshold in CI.' },
    },
    'tests.notRun': {
      ru: { title: 'Тесты не запустились ({lang})', why: 'Прогон не дал ни одного результата: ошибка импорта, нет пакета или тайм-аут.', fix: 'Запустить тесты руками и посмотреть первую ошибку: {why}.' },
      en: { title: 'Tests did not run ({lang})', why: 'The run gave no results: import error, missing package or timeout.', fix: 'Run the tests by hand and read the first error: {why}.' },
    },
    'tests.coverCore': {
      ru: { title: 'Покрытие ядра по ветвям {pct} % ({lang}), цель 90 %', why: 'Непокрытые ветви ядра - места, где ошибка пройдёт незамеченной.', fix: 'Дописать законы на непокрытые ветви (карта покрытия - на странице файла).' },
      en: { title: 'Core branch coverage {pct} % ({lang}), goal 90 %', why: 'Uncovered core branches are where a bug goes unnoticed.', fix: 'Add laws for the uncovered branches (see the coverage map).' },
    },
    'tests.coverAll': {
      ru: { title: 'Покрытие кода без окон по ветвям {pct} % ({lang}), цель 80 %', why: 'Больше пятой части логики не проверяется ни одним тестом.', fix: 'Покрыть разбор файлов, сохранение и настройки; окна - законами вида.' },
      en: { title: 'Branch coverage of code without windows {pct} % ({lang}), goal 80 %', why: 'Over a fifth of the logic is not checked by any test.', fix: 'Cover parsing, saving and settings; windows - with look laws.' },
    },
    'tests.noMutants': {
      ru: { title: 'Нет мутационной проверки', why: 'Неизвестно, ловят ли тесты ошибки: зелёные тесты ещё не значат, что они что-то проверяют.', fix: 'Добавить mutate-скрипт (tools/mutate.py или tools/mutate.js): каждый закон ловит свой мутант.' },
      en: { title: 'No mutation testing', why: 'It is unknown whether the tests catch bugs: green tests may check nothing.', fix: 'Add a mutate script (tools/mutate.py or tools/mutate.js): every law catches its mutant.' },
    },
    'tests.mutantsSurvived': {
      ru: { title: 'Выжили мутанты: {survived} из {total}', why: 'Код ломали нарочно, а тесты остались зелёными.', fix: 'Для каждого выжившего мутанта дописать закон, который его ловит.' },
      en: { title: 'Mutants survived: {survived} of {total}', why: 'The code was broken on purpose and the tests stayed green.', fix: 'Add a law that catches every surviving mutant.' },
    },
    'tests.empty': {
      ru: { title: 'Тесты без проверок: {count}', why: 'Тест без assert зелёный при любом коде.', fix: 'Добавить проверки результата: {list}.' },
      en: { title: 'Tests without checks: {count}', why: 'A test without assert is green whatever the code does.', fix: 'Check the result: {list}.' },
    },
    'tests.skipped': {
      ru: { title: 'Тесты пропущены навсегда: {count}', why: 'skip без условия - тест, которого фактически нет.', fix: 'Починить и включить или удалить: {list}.' },
      en: { title: 'Tests skipped forever: {count}', why: 'skip without a condition is a test that does not exist.', fix: 'Fix and enable or delete: {list}.' },
    },
    'tests.noLaws': {
      ru: { title: 'Нет законов на случайных входах', why: 'Примеры проверяют только то, о чём подумал автор; законы с зерном находят остальное.', fix: 'Добавить законы: hypothesis / fast-check или свой цикл со случайными входами и зерном.' },
      en: { title: 'No laws on random inputs', why: 'Examples check only what the author thought of; seeded laws find the rest.', fix: 'Add laws: hypothesis / fast-check or an own loop with random inputs and a seed.' },
    },
    'tests.slow': {
      ru: { title: 'Медленные тесты (5 с и дольше): {count}', why: 'Медленные тесты реже запускают, и ошибки живут дольше.', fix: 'Ускорить или вынести в полный прогон: {list}.' },
      en: { title: 'Slow tests (5 s or more): {count}', why: 'Slow tests are run less often, so bugs live longer.', fix: 'Speed up or move to the full run: {list}.' },
    },
    'tests.flaky': {
      ru: { title: 'Мигающие тесты: {count}', why: 'Тест то зелёный, то красный на одном и том же коде - ему перестают верить.', fix: 'Найти гонку или случайность без зерна: {list}.' },
      en: { title: 'Flaky tests: {count}', why: 'Green and red on the same code - nobody trusts such a test.', fix: 'Find the race or the unseeded randomness: {list}.' },
    },
    'tests.blind': {
      ru: { title: 'Тесты не заметили поломку {name}', why: 'Тело функции заменили на return None, а все тесты остались зелёными.', fix: 'Добавить закон на результат {name}.' },
      en: { title: 'Tests did not notice that {name} was broken', why: 'The function body was replaced with return None and all tests stayed green.', fix: 'Add a law on the result of {name}.' },
    },
  },
  checks: {
    testsExist: { ru: 'Тесты есть', en: 'Tests exist' },
    testsGreen: { ru: 'Тесты зелёные', en: 'Tests are green' },
    coverCore: { ru: 'Покрытие ядра по ветвям >= 90 %', en: 'Core branch coverage >= 90 %' },
    coverAll: { ru: 'Покрытие кода без окон >= 80 %', en: 'Coverage of code without windows >= 80 %' },
    mutants: { ru: 'Мутанты', en: 'Mutants' },
    emptyTests: { ru: 'Тесты с проверками, без вечных skip', en: 'Tests with checks, no permanent skips' },
    laws: { ru: 'Законы на случайных входах', en: 'Laws on random inputs' },
    slow: { ru: 'Нет медленных тестов', en: 'No slow tests' },
    flaky: { ru: 'Нет мигающих тестов', en: 'No flaky tests' },
    probe: { ru: 'Тесты замечают поломку функций', en: 'Tests notice broken functions' },
    webTests: { ru: 'Тесты страниц (Playwright)', en: 'Page tests (Playwright)' },
    appTests: { ru: 'Тесты окон Electron', en: 'Electron window tests' },
  },
  notes: {
    'env-missing': { ru: 'окружению не хватает пакетов', en: 'the environment misses packages' },
    'static-only': { ru: 'без прогона - только чтение тестов', en: 'without a run - tests only read' },
    'press-run': { ru: 'по кнопке «Прогнать тесты»', en: 'press "Run tests"' },
    'press-deep': { ru: 'по кнопке (долго)', en: 'by button (slow)' },
    'no-coverage-tool': { ru: 'нет инструмента покрытия ({lang})', en: 'no coverage tool ({lang})' },
    'core-not-found': { ru: 'ядро не выделено папкой - считается весь код без окон', en: 'no core folder - all code without windows counts' },
    'mutants-unparsed': { ru: 'скрипт мутантов отработал, но итог не прочитан', en: 'the mutant script ran but its total was not read' },
    'not-run-langs': { ru: 'не запускались: {langs}', en: 'not run: {langs}' },
    'mutants-found': { ru: 'есть {script}', en: '{script} exists' },
    'press-full': { ru: 'по галочке «полный прогон»', en: 'tick "full run"' },
    'electron-never': { ru: 'не запускаются: окна Electron зажимали курсор', en: 'never run: Electron windows grabbed the mouse' },
    'pw-blocked': { ru: 'Playwright не запускался: тест может захватить мышь', en: 'Playwright was not run: a test could grab the mouse' },
  },
});

function list(items, max = 4) {
  return items.slice(0, max).join(', ') + (items.length > max ? ', ...' : '');
}

const MUTATE_FILES = ['tools/mutate.py', 'tools/mutants.py', 'tests/mutate.py', 'tools/mutate.js', 'tools/mutate.cjs', 'tools/mutate.mjs', 'tools/mutate.ps1', 'scripts/mutate.js'];

// Статика по всем языкам: сколько тестов, пустые, вечные skip, законы, mutate-скрипт.
function staticFacts(ctx) {
  const files = ctx.own();
  const py = python.staticScan(files, (f) => ctx.read(f));
  const jsS = js.staticScan(files, (f) => ctx.read(f));
  const cs = csharp.staticScan(files, (f) => ctx.read(f));
  // Lua (моды Teardown): каждый файл <мод>/tests/*.lua - один тест харнесса; *_law - закон.
  const lua = files.filter((f) => /(^|\/)tests\/[^/]+\.lua$/.test(f) && !/(^|\/)selftest\//.test(f));
  const mutate = MUTATE_FILES.find((f) => files.includes(f)) || common.mutateScript(files);
  return {
    langs: { python: py, js: jsS, csharp: cs, lua: { count: lua.length } },
    count: py.count + jsS.count + cs.count + lua.length,
    empty: [...py.empty, ...jsS.empty, ...cs.empty],
    skipped: [...py.skipped, ...jsS.skipped, ...cs.skipped],
    laws: py.laws || jsS.laws || cs.laws || lua.some((f) => /_law\.lua$/.test(f)),
    mutate,
  };
}

const where = (t) => `${t.file}:${t.line} ${t.name}`;

// opts.testRuns: { python, js, csharp } - результаты прогонов (по кнопке).
function analyze(root, opts = {}) {
  const ctx = ctxOf(root, opts);
  const facts = staticFacts(ctx);
  const runs = Object.values(opts.testRuns || {}).filter((r) => r && r.found).map(settle);
  const checks = [];
  const findings = [];

  if (facts.count === 0 && runs.length === 0) {
    findings.push(finding('A', 'tests.none'));
    checks.push(check('testsExist', 'fail'));
    const s = section('tests');
    return Object.assign(sectionResult('tests', s.weight, checks, findings), { facts: { count: 0 } });
  }
  checks.push(check('testsExist', 'ok'));

  if (facts.empty.length || facts.skipped.length) {
    if (facts.empty.length) findings.push(finding('V', 'tests.empty', { file: facts.empty[0].file, line: facts.empty[0].line, params: { count: facts.empty.length, list: list(facts.empty.map(where), 3) } }));
    if (facts.skipped.length) findings.push(finding('V', 'tests.skipped', { file: facts.skipped[0].file, line: facts.skipped[0].line, params: { count: facts.skipped.length, list: list(facts.skipped.map(where), 3) } }));
    checks.push(check('emptyTests', 'fail'));
  } else {
    checks.push(check('emptyTests', 'ok'));
  }
  if (!facts.laws) findings.push(finding('V', 'tests.noLaws'));
  checks.push(check('laws', facts.laws ? 'ok' : 'fail'));

  // Прогон.
  if (runs.length === 0) {
    for (const id of ['testsGreen', 'coverCore', 'coverAll', 'slow']) checks.push(check(id, 'skip', 'press-run'));
  } else {
    const red = [];
    let anyRan = false;
    for (const r of runs) {
      if (r.missing && r.missing.length) {
        // Тесты упали из-за окружения (нет пакета), а не из-за кода: красными их не считаем.
        findings.push(finding('B', 'tests.env', { params: { lang: LANG[r.lang], list: list(r.missing, 5), env: r.python || (r.lang === 'js' ? 'Node' : '?') } }));
        continue;
      }
      // Сборке модов нужна игра: её нет на ПК - это не поломка проекта.
      if (!r.ran && (r.notes || []).includes('game-missing')) continue;
      if (!r.ran) {
        findings.push(finding('B', 'tests.notRun', { params: { lang: LANG[r.lang], why: (r.notes || []).length ? { ru: explain(r.notes, 'ru'), en: explain(r.notes, 'en') } : 'no result' } }));
        continue;
      }
      anyRan = true;
      if (r.summary.failed > 0) {
        const names = (r.tests || []).filter((t) => t.status === 'failed').map((t) => t.name);
        findings.push(finding('A', 'tests.red', { params: { lang: LANG[r.lang], count: r.summary.failed, list: list(names.length ? names : ['?'], 3) } }));
        red.push(r.lang);
      }
    }
    const envOnly = !anyRan && runs.some((r) => r.missing && r.missing.length);
    checks.push(envOnly ? check('testsGreen', 'skip', 'env-missing') : check('testsGreen', !anyRan || red.length ? 'fail' : 'ok'));
    const cov = runs.filter((r) => r.coverage);
    if (cov.length === 0) {
      const lang = runs.map((r) => LANG[r.lang]).join(', ');
      checks.push(check('coverCore', 'skip', 'no-coverage-tool', { lang }), check('coverAll', 'skip', 'no-coverage-tool', { lang }));
      // Тесты прошли, а покрытие мерить нечем: по скиллу project-cycle отчёт покрытия обязателен.
      const noTool = runs.filter((r) => r.ran && (r.notes || []).includes('no-coverage'));
      if (noTool.length) findings.push(finding('B', 'tests.noCoverage', { params: { lang: noTool.map((r) => LANG[r.lang]).join(', ') } }));
    } else {
      let coreBad = false;
      let allBad = false;
      let coreNote = null;
      for (const r of cov) {
        const c = r.coverage.core.branches;
        const a = r.coverage.all.branches;
        if (!r.coverage.coreFound) coreNote = 'core-not-found';
        if (c !== null && c < CORE_GOAL) {
          coreBad = true;
          findings.push(finding(c < 50 ? 'A' : 'B', 'tests.coverCore', { params: { pct: c, lang: LANG[r.lang] } }));
        }
        if (a !== null && a < ALL_GOAL) {
          allBad = true;
          findings.push(finding('B', 'tests.coverAll', { params: { pct: a, lang: LANG[r.lang] } }));
        }
      }
      checks.push(check('coverCore', coreBad ? 'fail' : 'ok', coreNote), check('coverAll', allBad ? 'fail' : 'ok'));
    }
    const slow = runs.flatMap((r) => r.slow || []);
    if (slow.length) findings.push(finding('V', 'tests.slow', { params: { count: slow.length, list: list(slow.map((t) => `${t.name} (${t.time} s)`), 3) } }));
    checks.push(check('slow', !anyRan ? 'skip' : slow.length ? 'fail' : 'ok'));
  }

  // Тесты страниц (Playwright) и окон Electron: что запускали и почему нет.
  const jsRun = runs.find((r) => r.lang === 'js');
  if (jsRun && (jsRun.packages || []).some((p) => p.web)) {
    if (jsRun.playwright === 'blocked') checks.push(check('webTests', 'skip', 'pw-blocked'));
    else if ((jsRun.packages || []).some((p) => p.ran.includes(String(p.web)))) checks.push(check('webTests', 'ok'));
    else checks.push(check('webTests', 'skip', 'press-full'));
  }
  if (jsRun && jsRun.electron === 'never') checks.push(check('appTests', 'skip', 'electron-never'));
  if (jsRun && jsRun.flakyCount) findings.push(finding('B', 'tests.flaky', { params: { count: jsRun.flakyCount, list: 'Playwright' } }));

  // Мигание и проба - только если их запускали.
  const flakyRuns = runs.filter((r) => Array.isArray(r.flaky));
  if (flakyRuns.length) {
    const fl = flakyRuns.flatMap((r) => r.flaky);
    if (fl.length) findings.push(finding('B', 'tests.flaky', { params: { count: fl.length, list: list(fl, 3) } }));
    checks.push(check('flaky', fl.length ? 'fail' : 'ok'));
  } else {
    checks.push(check('flaky', 'skip', 'press-deep'));
  }
  const probeRuns = runs.filter((r) => Array.isArray(r.probe) && r.probe.length);
  if (probeRuns.length) {
    const blind = probeRuns.flatMap((r) => r.probe.filter((p) => !p.caught));
    for (const b of blind.slice(0, 2)) findings.push(finding('B', 'tests.blind', { file: b.file, line: b.line, params: { name: b.name } }));
    checks.push(check('probe', blind.length ? 'fail' : 'ok'));
  } else {
    checks.push(check('probe', 'skip', 'press-deep'));
  }

  // Мутанты: нет скрипта - находка; есть - результат прогона или «по кнопке».
  const mutRuns = runs.filter((r) => r.mutants);
  if (!facts.mutate) {
    findings.push(finding('V', 'tests.noMutants'));
    checks.push(check('mutants', 'fail'));
  } else if (mutRuns.length) {
    const m = mutRuns[0].mutants;
    if (m.total === null) checks.push(check('mutants', 'skip', 'mutants-unparsed'));
    else if (m.caught < m.total) {
      findings.push(finding('B', 'tests.mutantsSurvived', { params: { survived: m.total - m.caught, total: m.total } }));
      checks.push(check('mutants', 'fail'));
    } else checks.push(check('mutants', 'ok'));
  } else {
    checks.push(check('mutants', 'skip', 'mutants-found', { script: path.posix.basename(facts.mutate) }));
  }

  const s = section('tests');
  const res = sectionResult('tests', s.weight, checks, findings);
  res.facts = { count: facts.count, mutate: facts.mutate, laws: facts.laws };
  if (runs.length) res.runs = runs.map(slimRun);
  else res.note = note('static-only');
  return res;
}

// В отчёт - без длинных списков тестов; покрытие по файлам остаётся для карты.
function slimRun(r) {
  return {
    lang: r.lang, runner: r.runner, ran: !!r.ran, summary: r.summary || null, coverage: r.coverage || null,
    files: (r.files || []).map((f) => ({ file: f.file, lines: f.lines, branches: f.branches, missing: f.missing, partial: f.partial, covered: f.covered || [], ui: f.ui, core: f.core })),
    slow: r.slow || [], flaky: r.flaky || null, probe: r.probe || null, mutants: r.mutants || null, notes: r.notes || [],
    output: r.output || null, playwright: r.playwright || null, packages: r.packages || null, electron: r.electron || null, coverlet: r.coverlet,
  };
}

module.exports = { analyze, staticFacts, slimRun, MUTATE_FILES };
