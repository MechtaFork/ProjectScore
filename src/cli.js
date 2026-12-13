'use strict';
// Консоль:
//   node bin/projectscore.js <папка> [--json] [--lang en]   оценка одного проекта
//   node bin/projectscore.js serve [--port N] [--open]       сервер и страница
// Код выхода: 0 - оценка сделана, 2 - неверный вызов или нет такой папки.

const path = require('path');
const { scoreProject } = require('./core/report');
const { load } = require('./core/settings');
const { CHECKS } = require('./core/messages');

const SECTION_NAMES = {
  tests: { ru: 'Тесты', en: 'Tests' },
  code: { ru: 'Код', en: 'Code' },
  security: { ru: 'Безопасность и личное', en: 'Security and privacy' },
  look: { ru: 'Вид', en: 'Look' },
  build: { ru: 'Сборка и выпуск', en: 'Build and release' },
  docs: { ru: 'Оформление', en: 'Docs' },
  speed: { ru: 'Скорость и память', en: 'Speed and memory' },
};
const EXTRA_NAMES = {
  health: { ru: 'Здоровье репозитория', en: 'Repository health' },
  memory: { ru: 'Память проекта', en: 'Project memory' },
  cycle: { ru: 'Требования скилла project-cycle', en: 'project-cycle skill requirements' },
  models: { ru: 'Модели', en: 'Models' },
};
const LEVEL_NAMES = { ru: { A: 'А', B: 'Б', V: 'В' }, en: { A: 'A', B: 'B', V: 'C' } };

function parseArgs(argv) {
  const out = { _: [], json: false, open: false, lang: 'ru', port: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--open') out.open = true;
    else if (a === '--quick') out.quick = true;
    else if (a === '--deep') out.deep = true;
    else if (a === '--flaky' || a === '--probe' || a === '--mutants' || a === '--full' || a === '--look' || a === '--speed') { out.deep = true; out[a.slice(2)] = true; }
    else if (a === '--lang') out.lang = argv[++i] === 'en' ? 'en' : 'ru';
    else if (a === '--port') out.port = Number(argv[++i]);
    else if (a === '--write-tests') out.writeTests = true;
    else if (a === '--langs') out.langs = String(argv[++i] || '').split(',').filter(Boolean);
    else if (a === '--patch') out.patch = argv[++i];
    else if (a === '--help' || a === '-h') out.help = true;
    // Неизвестный ключ - ошибка, а не «папка --text» (ревью 30.10, В9).
    else if (a.startsWith('--')) out.unknown = a;
    else out._.push(a);
  }
  return out;
}

function text(report, lang) {
  const t = (o) => o[lang];
  const out = [];
  const o = report.overall;
  out.push(`ProjectScore ${report.version}: ${report.project.path}`);
  out.push(lang === 'ru'
    ? `Общий балл: ${o.score === null ? 'не проверено' : o.score} (проверено ${o.checkedWeight} из ${o.totalWeight} весов)`
    : `Overall: ${o.score === null ? 'not checked' : o.score} (checked ${o.checkedWeight} of ${o.totalWeight} weight)`);
  for (const s of report.sections) {
    const score = s.score === null ? (lang === 'ru' ? 'не проверено' : 'not checked') : `${s.score}/100`;
    const why = s.note ? ` - ${t(s.note)}` : '';
    out.push(`  ${t(SECTION_NAMES[s.id])} (${s.weight}): ${score}${why}`);
    for (const c of s.checks) {
      const mark = { ok: '+', fail: '-', skip: '?', na: '.' }[c.status];
      out.push(`    ${mark} ${t(c.name || CHECKS[c.id])}${c.note ? ` (${t(c.note)})` : ''}`);
    }
    for (const f of s.findings) {
      const where = f.file ? ` ${f.file}${f.line ? `:${f.line}` : ''}` : '';
      out.push(`    [${LEVEL_NAMES[lang][f.level]}]${where} ${t(f.text).title}`);
      out.push(`        ${t(f.text).fix}`);
    }
  }
  const sm = report.summary;
  if (sm && sm.strengths.length) { out.push(lang === 'ru' ? '  Сильные стороны:' : '  Strengths:'); for (const x of sm.strengths) out.push(`    + ${t(x.text)}`); }
  if (sm && sm.weaknesses.length) { out.push(lang === 'ru' ? '  Слабые стороны:' : '  Weaknesses:'); for (const x of sm.weaknesses) out.push(`    - ${t(x.text)}`); }
  for (const x of Object.values(report.extras || {})) {
    // «Модели» с весом входят в общий балл (ревью 30.10, Б9) - показываем балл и вес, а не «без баллов».
    if (x.weight) out.push(`  ${t(EXTRA_NAMES[x.id])} (${x.weight}): ${x.score === null || x.score === undefined ? (lang === 'ru' ? 'не проверено' : 'not checked') : `${x.score}/100`}`);
    else out.push(`  ${t(EXTRA_NAMES[x.id])} (${lang === 'ru' ? 'без баллов' : 'no score'})`);
    for (const c of x.checks) {
      const mark = { ok: '+', fail: '-', skip: '?', na: '.' }[c.status];
      out.push(`    ${mark} ${t(c.name)}${c.note ? ` (${t(c.note)})` : ''}`);
    }
    for (const f of x.findings) {
      out.push(`    [${LEVEL_NAMES[lang][f.level]}] ${t(f.text).title}`);
      out.push(`        ${t(f.text).fix}`);
    }
  }
  return out.join('\n');
}

const USAGE = 'usage: projectscore <folder> [--json] [--lang en] [--quick] [--deep [--flaky] [--probe] [--mutants] [--full] [--look] [--speed]] | projectscore <folder> --write-tests [--langs python,js,lua,csharp] [--patch out.patch] | projectscore all [--full] | projectscore serve [--port N] [--open]';

// io: { out(str), err(str) } - для тестов; serve возвращает сервер.
async function main(argv, io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }, env = process.env) {
  const args = parseArgs(argv);
  if (args.unknown) {
    io.err(`${args.lang === 'en' ? 'unknown option' : 'неизвестный ключ'}: ${args.unknown}\n${USAGE}\n`);
    return { code: 2 };
  }
  if (args.help || args._.length === 0) {
    io.err(`${USAGE}\n`);
    return { code: args.help ? 0 : 2 };
  }
  const { settings, problem } = load({ env });
  if (args._[0] === 'all') {
    // рейтинг «все мои» из консоли: projectscore all [--full] - с --full тесты каждого проекта (ночной прогон,
    // ответ Алексея 26.10); строка на проект, итог - в rating(-full)-latest.json данных
    const rating = require('./core/rating');
    const res = await rating.rateAll(settings, {
      full: !!args.full,
      progress: (step, x) => io.out(`${x.i}/${x.n} ${x.name}\n`),
    });
    for (const r of res.rows) io.out(`${r.overall === null ? '-' : r.overall}\t${r.title || r.name}${r.seconds !== undefined ? `\t${r.seconds} с` : ''}\n`);
    for (const e of res.errors) io.err(`ошибка: ${e.path}: ${e.error}\n`);
    io.out(`готово: ${res.done} из ${res.total}; файл: ${rating.ratingFile(settings, res.full)}\n`);
    return { code: res.errors.length ? 1 : 0 };
  }
  if (args._[0] === 'serve') {
    const { start } = require('./server/server');
    const port = Number.isInteger(args.port) && args.port >= 0 ? args.port : settings.port;
    let server;
    try {
      server = await start(Object.assign({}, settings, { port, problem }));
    } catch (e) {
      // Порт занят: если там уже наш сервер (второй двойной щелчок по bat) - просто открыть страницу.
      const url = `http://127.0.0.1:${port}/`;
      if (e.code === 'EADDRINUSE' && await isOurs(port)) {
        io.out(`ProjectScore already runs: ${url}\n`);
        if (args.open) openBrowser(url);
        return { code: 0 };
      }
      io.err(`port ${port}: ${e.code || e.message}\n`);
      return { code: 2 };
    }
    const url = `http://127.0.0.1:${server.address().port}/`;
    io.out(`ProjectScore: ${url}\n`);
    if (problem) io.out(`settings.json: ${problem}, defaults used\n`);
    if (args.open) openBrowser(url);
    return { code: 0, server };
  }
  const dir = path.resolve(args._[0]);
  // П-725: ProjectScore сам пишет тесты - итог строками, патч файлом по --patch (проект не трогается).
  if (args.writeTests) {
    let r;
    try {
      if (!require('fs').statSync(dir).isDirectory()) throw Object.assign(new Error(dir), { code: 'ENOTDIR' });
      r = await require('./core/gen').generate(dir, Object.assign({}, settings, { langs: args.langs, onProgress: (step) => io.err(`... ${step}\n`) }));
    } catch (e) {
      io.err(`${e.code === 'ENOENT' || e.code === 'ENOTDIR' ? `${args.lang === 'en' ? 'not a folder' : 'не папка'}: ${dir}` : e.message}\n`);
      return { code: 2 };
    }
    if (args.patch) require('fs').writeFileSync(args.patch, r.patch);
    if (args.json) io.out(`${JSON.stringify(r, null, 1)}\n`);
    else {
      const ru = args.lang !== 'en';
      for (const l of r.langs) {
        io.out(ru ? `${l.lang}: написано ${l.written}, оставлено ${l.kept.length}, мутантов поймано ${l.mutants.caught} из ${l.mutants.total}${l.notes.length ? ` (${l.notes.join(', ')})` : ''}\n`
          : `${l.lang}: ${l.written} written, ${l.kept.length} kept, ${l.mutants.caught} of ${l.mutants.total} mutants caught${l.notes.length ? ` (${l.notes.join(', ')})` : ''}\n`);
        for (const k of l.kept) io.out(`  ${k.target}: ${k.kills.length} ${ru ? 'мутантов' : 'mutants'}\n`);
      }
      if (!r.langs.length) io.out(ru ? 'нет кода, для которого ProjectScore пишет тесты\n' : 'no code ProjectScore writes tests for\n');
      if (args.patch) io.out(`${ru ? 'патч' : 'patch'}: ${args.patch}\n`);
    }
    return { code: 0, gen: r };
  }
  let report;
  try {
    report = args.deep
      ? await require('./core/deep').deepScore(dir, Object.assign({}, settings, {
        quick: !!args.quick,
        parts: { tests: !args.lookOnly, flaky: !!args.flaky, probe: !!args.probe, mutants: !!args.mutants, full: !!args.full, look: !!args.look, speed: !!args.speed },
        onProgress: (step) => io.err(`... ${step}
`),
      }))
      : scoreProject(dir, Object.assign({}, settings, { quick: !!args.quick }));
  } catch (e) {
    const ru = args.lang !== 'en';
    io.err(`${e.code === 'ENOTDIR' ? `${ru ? 'не папка' : 'not a folder'}: ${dir}` : e.message}\n`);
    return { code: 2 };
  }
  io.out(args.json ? `${JSON.stringify(report, null, 1)}\n` : `${text(report, args.lang)}\n`);
  return { code: 0, report };
}

// Отвечает ли на порту сервер ProjectScore.
function isOurs(port) {
  return new Promise((resolve) => {
    const req = require('http').get({ host: '127.0.0.1', port, path: '/api/state', headers: { Host: `127.0.0.1:${port}` }, timeout: 2000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try { resolve(res.statusCode === 200 && typeof JSON.parse(body).version === 'string'); } catch { resolve(false); }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

/* c8 ignore start - открывает настоящий браузер, в тестах не зовётся */
function openBrowser(url) {
  const { spawn } = require('child_process');
  spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
/* c8 ignore stop */

module.exports = { main, parseArgs, text, SECTION_NAMES };
