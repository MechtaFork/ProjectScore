# Точка продолжения: П-725, задание 83 - ProjectScore сам пишет тесты

Агент В, 13.12.2026, остановлен по решению Алексея (на ПК остаётся только агент А).
Ветка `ps-gentests` в Gitea (origin), от main cc415f5. В main не сливать и не выпускать без «да» Алексея.
Рабочая копия была `D:\DevCache\ps-gen` (worktree основного репо `ProjectScore`;
node_modules - ссылка на основной). Задание: `C:\Work\Projects\Workspace\задания\83-projectscore-пишет-тесты.md`.

## Сделано

- Ядро `src/core/gen/`: mutants.js (текстовые мутанты с маской строк и комментариев, 4 языка), select.js
  (два зелёных прогона, жадный отбор: тест остаётся, только если ловит мутанта, которого не ловят другие),
  patch.js (патч git diff; ветка `tests/score-<дата>` через git plumbing - рабочая папка, индекс и HEAD не трогаются),
  index.js (конвейер: копия -> пробник -> черновик -> 2 прогона -> мутанты -> отбор -> итоговые файлы с «что ловит»).
- Языки: Python (py/probe.py, runner.py, unittest), JS (js/probe.js, CommonJS, ES-модули, скрипты страниц в vm
  с заглушкой страницы, node:test), Lua для модов Teardown (харнесс проекта `_shared/harness/run.py`, закон
  `<мод>/tests/score_gen_law.lua`), C# (пробник через отражение, xUnit-класс в `<тест-проект>/ScoreGen/`).
- Страница: блок «Предложенные тесты» (web/app.js renderGenPanel, i18n RU/EN, стили .gen-*), API
  POST /api/gen, GET /api/gen/patch, POST /api/gen/branch (с телефона - 403; ZIP/чужое - только с confirm).
- Консоль: `--write-tests [--langs python,js,lua,csharp] [--patch файл] [--json]`.
- Законы: `tests/core/gen.test.js` - 21 закон, все зелёные (Lua и C# - сквозь двойники харнесса и dotnet,
  без lupa и .NET). Мутанты: 16 новых «П-725: ...» в tools/mutate.js, `node tools/mutate.js --check` - 242 из 242
  образцов на месте (сами мутанты ещё НЕ прогнаны).
- По пути исправлено: подсказки JS по имени (items считались числом из-за /i у хвоста Ms); выбор вида параметра
  (ответ «вход как есть» весит половину, подсказка +1 - иначе функция pad(s) получала числа и тест ничего не ловил);
  файлы только с методами `{ half(n) { } }` теперь пробуются; к строкам и спискам добавлены длины на границе
  из чисел в теле (последняя правка - законами ещё не закреплена, см. ниже).

## Дальше по порядку

1. Последняя правка (длины на границе: py/probe.py values_of, js/probe.js valuesOf, lua/probe.lua valuesOf) -
   закон: функция `shout`/`pad` с `len(v) < 4` - мутанты `<`->`<=` и `4`->`5` пойманы (в фикстуре
   PY_FIX и JS-законе пробника); мутант на эту правку в tools/mutate.js.
2. Покрытие по ветвям: генератор сейчас ~86 % (было 80). Нужно ядро >= 90 (`npm run test:cov-core`),
   без окон >= 80 (`npm run test:cov`). Слабые места: csharp.js, javascript.js (runTests: таймаут, ошибка node),
   index.js (отмена, broken-сборка мутанта, more), mutants.js.
3. Агенту А (тяжёлое, под ulock, Idle): `npm test`, `npm run test:cov`, `npm run test:cov-core`,
   `node tools/mutate.js "П-725"` (16 мутантов, все должны быть пойманы), `npm run test:app`
   (Playwright, 1-2 воркера; блоку нужны законы страницы - 10 тем, RU/EN, узкое окно - их ещё нет).
4. Прогон на 4 настоящих проектах (тоже агенту А, под ulock). Раннер `gen-run.js` ниже: idle-приоритет
   ставится ДО require. Проверить: оставленные тесты проходят в проекте и каждый ловит мутанта.
   - SortProgramm, python, maxMutants 150
   - ProjectScore, js, 150
   - TearDownMyMods, lua, 200 (нужен .venv проекта с lupa)
   - Calculators, csharp, 40
5. Справка на странице про новый блок, README (EN и RU), CHANGELOG, версия 0.2.0 (package.json и README).
6. Снимки блока в `C:\Work\Projects\_Review\ProjectScore` + «что смотреть».
7. Учёт: plan.py П-725 (сейчас «в работе», владелец «агент В»), actuality.py, память, записка ноутбуку, mem.git.

Не реализовано и сказать честно: критерий «или поднимает покрытие ветки» - остаётся только критерий мутанта.

## Раннер прогона на настоящем проекте (gen-run.js)

```js
process.env.PROJECTSCORE_PRIORITY = 'idle';   // до require: run.js читает при загрузке
const [dir, lang, out, maxM] = process.argv.slice(2);
require('<ветка>/src/core/gen').generate(dir, { langs: [lang], maxMutants: Number(maxM) || undefined, onProgress: (s) => console.error(s) })
  .then((r) => { require('fs').writeFileSync(out, JSON.stringify(r, null, 1)); for (const l of r.langs) console.log(l.lang, l.written, l.kept.length, l.mutants); });
```
