'use strict';
// Заметки прогонов тестов: код (с параметром через «:») -> понятный текст с советом, ru/en.
// Итог прогона одного языка (ревью 30.10, А2/А3): 0 тестов - никогда не «зелёные».

const TEXT = {
  'no-python': { ru: 'Python не найден', en: 'Python not found' },
  'no-pytest': { ru: 'нет pytest - тесты прогнаны unittest', en: 'no pytest - tests run with unittest' },
  'venv-no-pytest': { ru: 'в окружении проекта {p} нет pytest: поставить в него pytest и coverage (requirements-dev.txt) или убрать {p}, если это окружение сборки', en: 'the project environment {p} has no pytest: add pytest and coverage to it (requirements-dev.txt) or remove {p} if it is a build environment' },
  'pytest-style': { ru: 'тесты написаны для pytest (функции test_...), а pytest в окружении нет - unittest их не видит', en: 'the tests are pytest functions (test_...), but the environment has no pytest - unittest does not see them' },
  'no-coverage': { ru: 'нет инструмента покрытия', en: 'no coverage tool' },
  'coverage-report-failed': { ru: 'отчёт покрытия не собрался: {p}', en: 'the coverage report failed: {p}' },
  'coverlet-empty': { ru: 'coverlet подключён, но отчёт пустой (0 классов): coverlet не смог инструментировать сборку (часто WPF)', en: 'coverlet is on, but the report is empty (0 classes): coverlet could not instrument the assembly (often WPF)' },
  'no-tests-collected': { ru: 'тесты не найдены раннером (0 тестов), хотя тестовые файлы есть', en: 'the runner found no tests (0 tests) although test files exist' },
  timeout: { ru: 'тайм-аут {p} мин', en: 'timeout {p} min' },
  exit: { ru: 'код выхода {p}', en: 'exit code {p}' },
  cancelled: { ru: 'отменено', en: 'cancelled' },
  'no-dotnet': { ru: 'нет dotnet', en: 'no dotnet' },
  'no-test-script': { ru: 'в package.json нет скрипта тестов', en: 'package.json has no test script' },
  'deps-in-copy': { ru: 'зависимости поставлены во временной копии ({p}): npm ci без скриптов установки, проект не тронут', en: 'dependencies installed in the temporary copy ({p}): npm ci without install scripts, the project is untouched' },
  'deps-failed': { ru: 'зависимости во временной копии не поставились ({p}) - хвост вывода ниже', en: 'dependencies could not be installed in the temporary copy ({p}) - output tail below' },
  'node-test-direct': { ru: 'скрипта тестов нет, но тесты на node:test - запущен сам node --test в {p}', en: 'no test script, but the tests use node:test - ran node --test itself in {p}' },
  'no-node-modules': { ru: 'нет node_modules в {p}: выполнить npm ci в этой папке (ProjectScore сам ничего не ставит)', en: 'no node_modules in {p}: run npm ci there (ProjectScore installs nothing itself)' },
  'game-missing': { ru: 'на ПК нет игры - сборку модов проверить нельзя (это не ошибка модов)', en: 'the game is not on this PC - the mod build cannot be checked (not a mod bug)' },
  'build-failed': { ru: 'сборка модов не прошла', en: 'the mod build failed' },
  'electron-never': { ru: 'тесты окон Electron не запускаются (зажимали курсор)', en: 'Electron window tests are never run (they grabbed the mouse)' },
  'work-in-branch': { ru: 'в main почти пусто, работа в ветке {p} - тесты смотреть там', en: 'main is almost empty, the work is in branch {p} - the tests are there' },
};

// Текст одной заметки. Неизвестный код - как есть.
function noteText(note, lang = 'ru') {
  const s = String(note);
  const i = s.indexOf(':');
  const legacy = s.match(/^exit (\S+)$/);
  const code = legacy ? 'exit' : i > 0 ? s.slice(0, i) : s;
  const param = legacy ? legacy[1] : i > 0 ? s.slice(i + 1) : '';
  const t = TEXT[code];
  if (!t) return s;
  return t[lang === 'en' ? 'en' : 'ru'].replace(/\{p\}/g, param);
}

function explain(notes, lang = 'ru') {
  return (notes || []).map((n) => noteText(n, lang)).join('; ');
}

// Довести результат прогона одного языка до честного вида: 0 тестов - прогона не было.
function settle(r) {
  if (!r || !r.found) return r;
  if (!Array.isArray(r.notes)) r.notes = [];
  if (r.summary && !(r.summary.total > 0)) {
    r.ran = false;
    if (!r.notes.includes('no-tests-collected')) r.notes.push('no-tests-collected');
  }
  if (!r.summary) r.ran = false;
  return r;
}

// Итог строки языка: 'game-missing' | 'not-run' | 'none' | 'red' | 'green'.
function runVerdict(r) {
  if (!r || !r.found) return 'none';
  const notes = r.notes || [];
  if (notes.includes('game-missing')) return 'game-missing';
  const s = r.summary;
  if (s && !(s.total > 0)) return 'none';
  if (!s) return 'not-run';
  if (s.failed > 0) return 'red';
  return 'green';
}

module.exports = { noteText, explain, settle, runVerdict, TEXT };
