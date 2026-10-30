'use strict';
// Тесты Python (этап 3): pytest или unittest проекта в его собственном окружении
// (.venv, venv, build_env ...), во временной копии, с coverage.py --branch.
// Окна невидимы (QT_QPA_PLATFORM=offscreen), приоритет пониженный, есть тайм-аут.
//
// Что отдаёт: { lang: 'python', found, runner, ran, summary, tests, slow, coverage,
//   files, empty, skippedForever, mutants, probe, flaky, notes }

const fs = require('fs');
const path = require('path');
const { runAsync } = require('../run');
const common = require('./common');
const { settle } = require('./notes');
const jsStatic = require('./js');

const VENVS = ['.venv', 'venv', 'build_env', '.ci-venv', 'env', '.env'];
const TEST_FILE_RE = /(^|\/)(test_[^/]*|[^/]*_test)\.py$/;
const ENV = {
  QT_QPA_PLATFORM: 'offscreen',
  QT_OPENGL: 'software',
  MPLBACKEND: 'Agg',
  SDL_VIDEODRIVER: 'dummy',
  SDL_AUDIODRIVER: 'dummy',
  PYTHONDONTWRITEBYTECODE: '1',
  PYTHONUTF8: '1',
  PYTHONIOENCODING: 'utf-8',
  PROJECTSCORE_RUN: '1',
};

// Чего не хватает окружению: модули и фикстуры плагинов pytest.
const FIXTURE_PLUGIN = { qapp: 'pytest-qt', qtbot: 'pytest-qt', mocker: 'pytest-mock', benchmark: 'pytest-benchmark', httpserver: 'pytest-httpserver', freezer: 'pytest-freezer' };
function missingDeps(output) {
  const out = new Set();
  for (const m of String(output).matchAll(/No module named ['"]([\w.]+)['"]/g)) out.add(m[1].split('.')[0]);
  for (const m of String(output).matchAll(/fixture '(\w+)' not found/g)) out.add(FIXTURE_PLUGIN[m[1]] || `fixture ${m[1]}`);
  return [...out].sort();
}

function testFiles(files) {
  return files.filter((f) => TEST_FILE_RE.test(f) && !/(^|\/)(node_modules|\.venv|venv|site-packages)\//.test(f));
}

// Python проекта: своё окружение или системный.
function findPython(root, env = process.env) {
  for (const v of VENVS) {
    const win = path.join(root, v, 'Scripts', 'python.exe');
    if (fs.existsSync(win)) return { exe: win, own: true, venv: v };
    const nix = path.join(root, v, 'bin', 'python');
    if (fs.existsSync(nix)) return { exe: nix, own: true, venv: v };
  }
  return { exe: env.PROJECTSCORE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), own: false, venv: null };
}

// Законы на случайных входах: hypothesis, свой цикл с зерном (random.Random(seed), random.seed(...),
// np.random.default_rng(seed), np.random.seed(...), RandomState(seed)) - ревью 30.10, Б10.
const LAWS_RE = /\bhypothesis\b|@given\(|fast_check|\bseed\b.*random|random\.Random\(|random\.seed\(|default_rng\(|RandomState\(/i;

// Статический разбор тестов: пустые (без проверок) и пропущенные навсегда.
function staticScan(files, read) {
  const empty = [];
  const skipped = [];
  let laws = false;
  let count = 0;
  let plain = 0;      // функции test_... вне классов - их видит только pytest
  let cases = 0;      // классы unittest.TestCase
  const checks = /\bassert\b|\.assert\w*\(|pytest\.raises|pytest\.approx|assertRaises|\bexpect\w*\(|\bcheck\w*\(|\bverify\w*\(|self\.fail\(|pytest\.fail\(/;
  const tf = testFiles(files);
  const texts = new Map();
  for (const f of new Set([...tf, ...files.filter((f) => /(^|\/)(conftest|helpers?|support|utils?)[^/]*\.py$/i.test(f) && /(^|\/)tests?\//.test(f))])) {
    const t = read(f);
    if (t !== null && t !== undefined) texts.set(f, t);
  }
  // Свои помощники с проверкой внутри (ревью 30.10, Б11): вызов - тоже проверка.
  const helpers = jsStatic.checkingHelpers([...texts.values()], /^([ \t]*)(?:async\s+)?def\s+(\w+)\s*\(/gm, checks, (code, m) => {
    const lines = code.slice(m.index).split(/\r?\n/);
    const indent = m[1].length;
    const body = [];
    for (let j = 1; j < lines.length; j++) {
      if (lines[j].trim() === '') continue;
      if (lines[j].match(/^(\s*)/)[1].length <= indent && !/^\s*[)\]}]/.test(lines[j])) break;
      body.push(lines[j]);
    }
    return body.join('\n');
  }, 2);
  for (const f of tf) {
    const text = texts.get(f);
    if (text === undefined) continue;
    if (LAWS_RE.test(text)) laws = true;
    const lines = text.split(/\r?\n/);
    for (const l of lines) if (/^class\s+\w+\s*\([^)]*TestCase[^)]*\)/.test(l)) cases++;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(\s*)(async\s+)?def\s+(test\w*)\s*\(/);
      if (!m) continue;
      count++;
      const indent = m[1].length;
      if (indent === 0) plain++;
      const body = [];
      for (let j = i + 1; j < lines.length; j++) {
        const s = lines[j];
        if (s.trim() === '') continue;
        if (s.match(/^(\s*)/)[1].length <= indent && !/^\s*[)\]}]/.test(s)) break;
        body.push(s);
      }
      const decorators = [];
      for (let j = i - 1; j >= 0 && /^\s*@/.test(lines[j]); j--) decorators.push(lines[j]);
      const text2 = body.join('\n');
      if (!checks.test(text2) && !/\byield\b/.test(text2) && !jsStatic.callsHelper(text2, helpers)) empty.push({ file: f, line: i + 1, name: m[3] });
      if (decorators.some((d) => /@(pytest\.mark\.skip|unittest\.skip)\s*(\(|$)/.test(d) && !/skipif|skipUnless|skipIf/.test(d))) skipped.push({ file: f, line: i + 1, name: m[3] });
    }
  }
  return { empty, skipped, laws, count, plain, cases };
}

// coverage json -> файлы с ветвями и строками.
function parseCoverageJson(json, read) {
  const out = [];
  for (const [file, d] of Object.entries((json && json.files) || {})) {
    const rel = file.replace(/\\/g, '/');
    if (TEST_FILE_RE.test(rel) || /(^|\/)(tests?|conftest\.py)/.test(rel)) continue;
    const s = d.summary || {};
    const partial = new Set();
    for (const br of d.missing_branches || []) partial.add(br[0]);
    if (!(s.num_statements > 0)) continue; // пустые __init__.py на карте не нужны
    const cls = common.classify(rel, read(rel));
    out.push({
      file: rel,
      lines: { covered: s.covered_lines || 0, total: s.num_statements || 0 },
      branches: { covered: s.covered_branches || 0, total: s.num_branches || 0 },
      missing: (d.missing_lines || []).slice(),
      covered: (d.executed_lines || []).slice(),
      partial: [...partial].filter((n) => !(d.missing_lines || []).includes(n)).sort((a, b) => a - b),
      ui: cls.ui,
      core: cls.core,
    });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

// unittest без pytest: «Ran N tests», «FAILED (failures=1, errors=2, skipped=3)».
function parseUnittest(text) {
  const ran = text.match(/Ran (\d+) tests? in ([\d.]+)s/);
  if (!ran) return null;
  const total = Number(ran[1]);
  const num = (k) => { const m = text.match(new RegExp(`${k}=(\\d+)`)); return m ? Number(m[1]) : 0; };
  const failed = num('failures') + num('errors');
  const skipped = num('skipped');
  return { total, passed: total - failed - skipped, failed, skipped, time: Number(ran[2]) };
}

// Имя пакета pip -> имя модуля для import.
const PIP_MODULE = { 'pytest-qt': 'pytestqt', pillow: 'PIL', pyside6: 'PySide6', 'pyside6-essentials': 'PySide6', 'pyside6-addons': 'PySide6', pyqt5: 'PyQt5', pyqt6: 'PyQt6', 'opencv-python': 'cv2',
  'opencv-python-headless': 'cv2', 'scikit-learn': 'sklearn', pyyaml: 'yaml', 'python-dateutil': 'dateutil', 'pytest-mock': 'pytest_mock',
  'pytest-timeout': 'pytest_timeout', 'pytest-xdist': 'xdist', 'beautifulsoup4': 'bs4', 'pywin32': 'win32api', 'python-docx': 'docx' };
// Сборка и выкладка тестам не нужны - их отсутствие не беда.
const NOT_FOR_TESTS = new Set(['pyinstaller', 'build', 'twine', 'wheel', 'setuptools', 'pip', 'ruff', 'black', 'flake8', 'mypy', 'pip-audit']);

// Пакеты из requirements*.txt (кроме обучения и сборки): [{ pip, module }].
function requiredModules(files, read) {
  const out = new Map();
  const reqs = files.filter((f) => /^requirements(-dev|-test|_dev|_test)?\.txt$/i.test(f));
  for (const f of reqs) {
    for (const raw of String(read(f) || '').split(/\r?\n/)) {
      const line = raw.replace(/#.*/, '').trim();
      const m = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)/);
      if (!m || line.startsWith('-')) continue;
      const pip = m[1].toLowerCase();
      if (NOT_FOR_TESTS.has(pip)) continue;
      out.set(pip, PIP_MODULE[pip] || pip.replace(/-/g, '_'));
    }
  }
  return [...out].map(([pip, module]) => ({ pip, module }));
}

async function probeTools(py, cwd, run, env, required = []) {
  const mods = ['pytest', 'coverage', ...required.map((r) => r.module)];
  const code = `import importlib.util as u\nfor m in ${JSON.stringify(mods)}:\n    try:\n        ok = u.find_spec(m) is not None\n    except Exception:\n        ok = False\n    print(m if ok else "")`;
  const r = await run(py.exe, ['-c', code], { cwd, env, timeout: 60000 });
  if (r.error || r.code !== 0) return null;
  const have = new Set(r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
  return { pytest: have.has('pytest'), coverage: have.has('coverage'), missing: required.filter((x) => !have.has(x.module)).map((x) => x.pip) };
}

// Первая строка с ошибкой из вывода (для заметки).
function firstError(text) {
  const lines = String(text).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const l = lines.find((s) => /error|no source|exception|failed/i.test(s)) || lines[0] || '';
  return l.slice(0, 160);
}

// Как запускать unittest: папка тестов (-s tests, ревью 30.10, А3) и шаблон имён файлов.
function unittestArgs(tf, files) {
  const tops = new Set(tf.map((f) => (f.includes('/') ? f.split('/')[0] : '.')));
  const args = [];
  if (tops.size === 1 && !tops.has('.')) {
    const dir = [...tops][0];
    args.push('-s', dir);
    if (files.includes(`${dir}/__init__.py`)) args.push('-t', '.');
  }
  if (!tf.some((f) => /(^|\/)test_[^/]*\.py$/.test(f))) args.push('-p', '*_test.py');
  return args;
}

// Один прогон в копии: { summary, tests, coverage json | null, output }.
async function runOnce(copy, py, tools, opts, withCoverage) {
  const run = opts.runAsync || runAsync;
  const env = Object.assign({}, process.env, ENV, opts.env || {});
  const tmp = path.join(copy.base, `out-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  fs.mkdirSync(tmp, { recursive: true });
  const junit = path.join(tmp, 'junit.xml');
  const data = path.join(tmp, '.coverage');
  const cov = withCoverage && tools.coverage ? ['-m', 'coverage', 'run', '--branch', `--data-file=${data}`, '--source=.',
    '--omit=*/site-packages/*,*/tests/*,*/test_*.py,*conftest.py,tools/*,setup.py,*/__main__.py'] : [];
  const testArgs = tools.pytest
    ? ['-m', 'pytest', '-q', '-p', 'no:cacheprovider', `--junitxml=${junit}`, '-o', 'junit_family=xunit1']
    : ['-m', 'unittest', 'discover', ...(opts.unittestArgs || []), '-v'];
  const args = [...cov, ...testArgs];
  const r = await run(py.exe, args, { cwd: copy.dir, env, timeout: opts.timeout || common.DEFAULT_TIMEOUT, signal: opts.signal });
  let tests = [];
  let summary = null;
  if (tools.pytest && fs.existsSync(junit)) {
    tests = common.parseJunit(fs.readFileSync(junit, 'utf8')).tests;
    summary = common.summarize(tests);
  } else {
    summary = parseUnittest(`${r.stdout}\n${r.stderr}`);
  }
  // Отчёт покрытия: -i - код, собранный из строки (exec с выдуманным именем файла), не роняет
  // весь отчёт (ревью 30.10, А1). Не собрался - заметка с первой строкой ошибки, а не тихое «-».
  let covJson = null;
  let covError = null;
  if (cov.length && fs.existsSync(data)) {
    const out = path.join(tmp, 'cov.json');
    const c = await run(py.exe, ['-m', 'coverage', 'json', '-i', `--data-file=${data}`, '-o', out, '-q'], { cwd: copy.dir, env, timeout: 120000 });
    try { covJson = JSON.parse(fs.readFileSync(out, 'utf8')); } catch { covJson = null; }
    if (!covJson) covError = firstError(`${c.stderr || ''}\n${c.stdout || ''}`) || `exit ${c.code}`;
  } else if (cov.length && summary && summary.total > 0) {
    covError = 'no coverage data';
  }
  const full = `${r.stdout}\n${r.stderr}`;
  return { summary, tests, covJson, covError, code: r.code, timedOut: r.timedOut, cancelled: r.cancelled, missing: missingDeps(full), output: full.slice(-4000) };
}

// Проба «тесты зелёные при любом коде»: тело функции ядра заменяется на return None.
const PROBE_PY = [
  'import ast, sys',
  'p, name = sys.argv[1], sys.argv[2]',
  'src = open(p, encoding="utf-8").read()',
  'tree = ast.parse(src)',
  'for n in ast.walk(tree):',
  '    if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == name:',
  '        doc = n.body[0] if n.body and isinstance(n.body[0], ast.Expr) and isinstance(getattr(n.body[0], "value", None), ast.Constant) else None',
  '        n.body = ([doc] if doc else []) + [ast.Return(value=ast.Constant(value=None))]',
  '        break',
  'else:',
  '    sys.exit(3)',
  'open(p, "w", encoding="utf-8").write(ast.unparse(tree))',
].join('\n');

// Функции для пробы: из файлов ядра, хорошо покрытых, публичные, не короче 4 строк.
function probeTargets(files, read, max = 3) {
  const out = [];
  const ranked = files.filter((f) => !f.ui && f.lines.total > 0).sort((a, b) => (b.core - a.core) || (b.lines.covered - a.lines.covered));
  for (const f of ranked) {
    const text = read(f.file);
    if (!text) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length && out.length < max; i++) {
      const m = lines[i].match(/^(\s*)def\s+([a-z]\w*)\s*\(/);
      if (!m || m[2].startsWith('_') || m[2].startsWith('test')) continue;
      if (f.missing.includes(i + 2)) continue;
      let end = i + 1;
      while (end < lines.length && (lines[end].trim() === '' || lines[end].match(/^(\s*)/)[1].length > m[1].length)) end++;
      if (end - i < 5) continue;
      out.push({ file: f.file, line: i + 1, name: m[2] });
    }
    if (out.length >= max) break;
  }
  return out;
}

// opts: { files, read(rel), deep: { flaky, probe, mutants }, timeout, signal, onProgress, runAsync, python }
async function analyze(root, opts = {}) {
  const files = opts.files;
  const read = opts.read;
  const tf = testFiles(files);
  const result = { lang: 'python', found: tf.length > 0, testFiles: tf.length, notes: [] };
  if (!result.found) return result;
  const st = staticScan(files, read);
  Object.assign(result, { empty: st.empty, skippedForever: st.skipped, laws: st.laws, declared: st.count });
  const run = opts.runAsync || runAsync;
  const py = opts.python || findPython(root);
  result.python = py.own ? py.venv : 'system';
  const progress = opts.onProgress || (() => {});
  const copy = common.copyProject(root, { linkNodeModules: false });
  try {
    const env = Object.assign({}, process.env, ENV);
    const tools = await probeTools(py, copy.dir, run, env, requiredModules(files, read));
    if (!tools) { result.notes.push('no-python'); return result; }
    if (!tools.pytest) result.notes.push(py.own ? `venv-no-pytest:${py.venv}` : 'no-pytest');
    if (!tools.coverage) result.notes.push('no-coverage');
    result.runner = tools.pytest ? 'pytest' : 'unittest';
    // Без pytest тесты-функции (pytest-стиль) unittest не видит: не прогоняем вслепую.
    if (!tools.pytest && st.plain > 0 && st.cases === 0) { result.notes.push('pytest-style'); result.ran = false; return result; }
    opts = Object.assign({}, opts, { unittestArgs: unittestArgs(tf, files) });
    if (!opts.timeout) opts.timeout = common.ciTimeout(files, read, opts.testTimeoutMin);
    // Окружению не хватает пакетов из requirements: прогон дал бы ложные красные или
    // падение интерпретатора - не запускаем, честно говорим, чего нет.
    if (tools.missing.length) { result.missing = tools.missing; result.ran = false; return result; }
    progress('tests.run');
    const first = await runOnce(copy, py, tools, opts, true);
    if (first.cancelled) { result.notes.push('cancelled'); return result; }
    if (first.timedOut) result.notes.push(`timeout:${Math.round(opts.timeout / 60000)}`);
    if (!first.summary && first.code !== 0) result.notes.push(`exit ${first.code}`);
    if (first.covError) result.notes.push(`coverage-report-failed:${first.covError}`);
    result.missing = first.missing;
    result.ran = !!first.summary;
    result.summary = first.summary;
    result.output = first.summary && first.summary.failed === 0 ? null : first.output;
    result.tests = first.tests.map((t) => ({ name: t.name, time: t.time, status: t.status }));
    result.slow = first.tests.filter((t) => t.time >= 5).sort((a, b) => b.time - a.time).slice(0, 10).map((t) => ({ name: t.name, time: t.time }));
    if (first.covJson) {
      result.files = parseCoverageJson(first.covJson, read);
      result.coverage = common.coverageSummary(result.files);
    }
    const deep = opts.deep || {};
    if (deep.flaky && result.ran) {
      progress('tests.flaky');
      const verdicts = new Map(first.tests.map((t) => [t.name, new Set([t.status])]));
      for (let i = 0; i < 2; i++) {
        const again = await runOnce(copy, py, tools, opts, false);
        for (const t of again.tests) {
          if (!verdicts.has(t.name)) verdicts.set(t.name, new Set());
          verdicts.get(t.name).add(t.status);
        }
      }
      result.flaky = [...verdicts].filter(([, s]) => s.has('passed') && s.has('failed')).map(([n]) => n);
    }
    if (deep.probe && result.files && result.summary && result.summary.failed === 0) {
      progress('tests.probe');
      result.probe = [];
      const helper = path.join(copy.base, 'probe.py');
      fs.writeFileSync(helper, PROBE_PY);
      for (const t of probeTargets(result.files, read)) {
        const file = path.join(copy.dir, t.file);
        const orig = fs.readFileSync(file);
        const w = await run(py.exe, [helper, file, t.name], { cwd: copy.dir, env, timeout: 60000 });
        if (w.code !== 0) { fs.writeFileSync(file, orig); continue; }
        const r = await runOnce(copy, py, tools, opts, false);
        fs.writeFileSync(file, orig);
        const caught = !r.summary || r.summary.failed > 0 || r.code !== 0;
        result.probe.push({ file: t.file, line: t.line, name: t.name, caught });
      }
    }
    settle(result);
    if (deep.mutants) {
      const script = common.mutateScript(files, 'py');
      if (!script) {
        result.mutants = null;
      } else {
        progress('tests.mutants');
        const r = await run(py.exe, [script], { cwd: copy.dir, env, timeout: opts.mutantTimeout || 60 * 60000, signal: opts.signal });
        result.mutants = common.parseMutants(`${r.stdout}\n${r.stderr}`) || { caught: null, total: null, script };
        result.mutants.script = script;
      }
    } else {
      result.mutantScript = common.mutateScript(files, 'py');
    }
    return result;
  } finally {
    common.removeTmp(copy.base);
  }
}

module.exports = { analyze, missingDeps, requiredModules, findPython, staticScan, parseCoverageJson, parseUnittest, probeTargets, testFiles, unittestArgs, firstError, ENV, PROBE_PY, LAWS_RE };
