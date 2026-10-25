'use strict';
// Требования скилла project-cycle галочками (этап 9) - без баллов, отдельным блоком.
// Строится из готовых разделов отчёта и чтения файлов проекта (только чтение).

const { check } = require('../format');
const { register } = require('../messages');
const { ctxOf } = require('../context');

register({
  checks: {
    cLaws: { ru: 'Законы-инварианты на случайных входах с зерном', en: 'Invariant laws on seeded random inputs' },
    cCoverageReport: { ru: 'Отчёт покрытия по ветвям в репо', en: 'Branch coverage report in the repo' },
    cCiThreshold: { ru: 'Порог покрытия в CI', en: 'Coverage threshold in CI' },
    cCore90: { ru: 'Ядро >= 90 % ветвей', en: 'Core >= 90 % of branches' },
    cAll80: { ru: 'Код без окон >= 80 % ветвей', en: 'Code without windows >= 80 % of branches' },
    cMutants: { ru: 'Мутанты: каждый закон ловит свой', en: 'Mutants: every law catches its own' },
    cLaunches: { ru: 'Закон N >= 20 запусков', en: 'N >= 20 launches law' },
    cBrokenSettings: { ru: 'Битые настройки не роняют (закон)', en: 'Broken settings do not crash (law)' },
    cInvisible: { ru: 'Тесты без видимых окон', en: 'Tests without visible windows' },
    cReadme: { ru: 'README честный: версия совпадает с кодом', en: 'README is honest: the version matches the code' },
    cChangelog: { ru: 'CHANGELOG на каждую версию', en: 'CHANGELOG for every version' },
    cMemory: { ru: 'Память проекта с точкой продолжения', en: 'Project memory with where to continue' },
  },
  notes: {
    'needs-run': { ru: 'нужен прогон тестов', en: 'needs a test run' },
    'no-ui-tests': { ru: 'окон нет', en: 'no windows' },
  },
});

function sec(report, id) {
  return report.sections.find((s) => s.id === id) || { checks: [], findings: [] };
}

function status(s, id) {
  const c = s.checks.find((x) => x.id === id);
  return c ? c.status : null;
}

// report - готовый отчёт без extras.cycle; opts.ctx - общий контекст файлов.
function analyze(root, report, opts = {}) {
  const ctx = ctxOf(root, opts);
  const files = ctx.own();
  const read = (f) => ctx.read(f) || '';
  const tests = sec(report, 'tests');
  const checks = [];
  const yes = (id, ok, note) => checks.push(check(id, ok ? 'ok' : 'fail', ok ? null : note));

  yes('cLaws', status(tests, 'laws') === 'ok');
  const covFiles = files.filter((f) => /(^|\/)coverage[^/]*\/coverage-summary\.json$|(^|\/)coverage\.(xml|json)$|(^|\/)\.coveragerc$|(^|\/)coverage[^/]*\.cobertura\.xml$/.test(f));
  const branchConf = files.some((f) => /(^|\/)(\.coveragerc|setup\.cfg|pyproject\.toml|package\.json|\.c8rc(\.json)?|\.nycrc(\.json)?)$/.test(f) && /branch\s*=\s*(true|True)|--branches|"branches"|branch_coverage/.test(read(f)));
  yes('cCoverageReport', covFiles.length > 0 || branchConf);
  const ci = files.filter((f) => /^\.(gitea|github)\/workflows\/[^/]+\.ya?ml$/.test(f));
  yes('cCiThreshold', ci.some((f) => /--check-coverage|--fail-under|--cov-fail-under|fail_under|Threshold=|test:cov/.test(read(f))));
  const core = status(tests, 'coverCore');
  const all = status(tests, 'coverAll');
  checks.push(core === 'ok' || core === 'fail' ? check('cCore90', core) : check('cCore90', 'skip', 'needs-run'));
  checks.push(all === 'ok' || all === 'fail' ? check('cAll80', all) : check('cAll80', 'skip', 'needs-run'));
  const mut = status(tests, 'mutants');
  checks.push(mut === 'ok' ? check('cMutants', 'ok') : mut === 'fail' ? check('cMutants', 'fail') : check('cMutants', 'skip', 'needs-run'));
  const testFiles = files.filter((f) => /(^|\/)(tests?|__tests__)\//.test(f) || /\.(test|spec)\.[cm]?[jt]s$/.test(f));
  const testText = testFiles.slice(0, 600).map(read).join('\n');
  yes('cLaunches', /range\(\s*(2\d|[3-9]\d|\d{3,})\s*\)[\s\S]{0,300}(launch|start|запуск|open|create)|(launch|запуск)[\w ]{0,20}(2\d|[3-9]\d)\b|N\s*>=?\s*20|i\s*<\s*(2\d|[3-9]\d);[\s\S]{0,200}(start|launch|open)/i.test(testText));
  yes('cBrokenSettings', /broken|битый|испорч|corrupt|garbage|мусор/i.test(testText) && /settings|config|настро/i.test(testText));
  const look = sec(report, 'look');
  const ui = look.ui || [];
  if (ui.length === 0) checks.push(check('cInvisible', 'na', 'no-ui-tests'));
  else {
    const configs = files.filter((f) => /playwright[^/]*\.config\.[cm]?[jt]s$|conftest\.py$|pytest\.ini$|setup\.cfg$/.test(f)).map(read).join('\n');
    yes('cInvisible', /offscreen|headless\s*:\s*true|show\s*:\s*false|QT_QPA_PLATFORM|-20000/.test(`${configs}\n${testText}`) && !/headless\s*:\s*false/.test(configs));
  }
  const ver = report.projectVersion;
  const readme = ['README.md', 'README.ru.md'].filter((f) => files.includes(f));
  if (!ver || readme.length === 0) checks.push(check('cReadme', 'na'));
  else yes('cReadme', readme.every((f) => read(f).includes(ver)) || readme.every((f) => !/\b\d+\.\d+\.\d+\b/.test(read(f))));
  const ch = status(sec(report, 'docs'), 'changelog');
  checks.push(ch === 'ok' || ch === 'fail' ? check('cChangelog', ch) : check('cChangelog', 'na'));
  const mem = report.extras && report.extras.memory;
  const memOk = mem && mem.checks.find((c) => c.id === 'memPoint');
  checks.push(memOk ? check('cMemory', memOk.status === 'ok' ? 'ok' : memOk.status === 'na' ? 'fail' : memOk.status) : check('cMemory', 'skip'));
  return { id: 'cycle', checks, findings: [] };
}

module.exports = { analyze };
