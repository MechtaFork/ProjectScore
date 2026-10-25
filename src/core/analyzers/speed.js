'use strict';
// Раздел «Скорость и память» (этап 8). Без прогона - только размер сборки (dist), если она
// лежит рядом. С прогоном (speed/speed-run.js): время открытия, память после запуска и
// после простоя, нагрузка процессора в простое, долгие кадры, N запусков подряд, битые
// файлы настроек.

const { finding, check, sectionResult } = require('../format');
const { section } = require('../sections');
const { register } = require('../messages');
const { distSize } = require('../speed/speed-run');
const { grows } = require('../speed/proc');

const DIST_MB = 300;

register({
  messages: {
    'speed.dist': {
      ru: { title: 'Тяжёлая сборка: {file} - {mb} МБ', why: 'Большой установщик дольше качается и выкладывается, GitHub не принимает файлы больше 2 ГБ.', fix: 'Проверить, что в сборку не попали лишние файлы (модели, видео, отладка).' },
      en: { title: 'Heavy build: {file} - {mb} MB', why: 'A big installer takes longer to download and publish; GitHub refuses files over 2 GB.', fix: 'Check that no extra files (models, videos, debug) got into the build.' },
    },
    'speed.startup': {
      ru: { title: 'Долгое открытие: {ms} мс', why: 'Пользователь ждёт пустую страницу.', fix: 'Отложить тяжёлое (загрузку моделей, больших файлов) до первого действия.' },
      en: { title: 'Slow start: {ms} ms', why: 'The user stares at an empty page.', fix: 'Defer heavy work (models, big files) until the first action.' },
    },
    'speed.idle': {
      ru: { title: 'Грузит процессор в простое: {pct} % одного ядра', why: 'Программа открыта и ничего не делает, а вентилятор шумит и батарея садится.', fix: 'Останавливать анимацию и таймеры, когда ничего не меняется (и когда окно скрыто).' },
      en: { title: 'Busy CPU while idle: {pct} % of one core', why: 'The program is open and doing nothing, but the fan spins and the battery drains.', fix: 'Stop animations and timers when nothing changes (and when the window is hidden).' },
    },
    'speed.memIdle': {
      ru: { title: 'Память растёт в простое: {from} -> {to} МБ', why: 'Ничего не делая, программа съедает всё больше памяти - через час её не хватит.', fix: 'Найти, что копится (кэш, история, слушатели событий) и ограничить.' },
      en: { title: 'Memory grows while idle: {from} -> {to} MB', why: 'Doing nothing, the program eats more and more memory.', fix: 'Find what piles up (cache, history, event listeners) and limit it.' },
    },
    'speed.frames': {
      ru: { title: 'Долгие кадры: {count} (до {max} мс)', why: 'Задача дольше 200 мс подвешивает страницу - щелчки и прокрутка запаздывают.', fix: 'Разбить тяжёлую работу на части или вынести в Worker.' },
      en: { title: 'Long frames: {count} (up to {max} ms)', why: 'A task over 200 ms freezes the page - clicks and scrolling lag.', fix: 'Split heavy work or move it to a Worker.' },
    },
    'speed.leak': {
      ru: { title: 'Память растёт от запуска к запуску: {from} -> {to} МБ за {n} запусков', why: 'Что-то копится между запусками (файл истории, кэш в профиле) - программа будет открываться всё медленнее.', fix: 'Ограничить то, что сохраняется в профиле, и проверить законом N >= 20 запусков.' },
      en: { title: 'Memory grows launch after launch: {from} -> {to} MB over {n} launches', why: 'Something piles up between launches (history, cache in the profile).', fix: 'Limit what is saved in the profile and check with an N >= 20 launches law.' },
    },
    'speed.handles': {
      ru: { title: 'Хэндлы растут от запуска к запуску: {from} -> {to}', why: 'Незакрытые файлы и окна копятся - однажды программа упадёт.', fix: 'Закрывать файлы, таймеры и окна (with / using / dispose).' },
      en: { title: 'Handles grow launch after launch: {from} -> {to}', why: 'Unclosed files and windows pile up - one day the program crashes.', fix: 'Close files, timers and windows (with / using / dispose).' },
    },
    'speed.broken': {
      ru: { title: 'Битые настройки роняют программу ({files})', why: 'Испорченный файл настроек (сбой питания, ручная правка) - и программа больше не открывается.', fix: 'Читать настройки с проверкой: не разобрался файл - значения по умолчанию.' },
      en: { title: 'Broken settings crash the program ({files})', why: 'A spoiled settings file (power loss, hand edit) and the program never opens again.', fix: 'Read settings defensively: if the file does not parse, use defaults.' },
    },
    'speed.dead': {
      ru: { title: 'Программа не запустилась без окна (код {code})', why: 'Невидимый запуск сразу упал - замеры сделать нельзя.', fix: 'Проверить запуск с QT_QPA_PLATFORM=offscreen; вывод: {out}.' },
      en: { title: 'The program did not start without a window (code {code})', why: 'The invisible start crashed at once - nothing to measure.', fix: 'Check the start with QT_QPA_PLATFORM=offscreen; output: {out}.' },
    },
  },
  checks: {
    distSize: { ru: 'Размер сборки', en: 'Build size' },
    startup: { ru: 'Время открытия и память', en: 'Start time and memory' },
    idle: { ru: 'Простой: процессор и память', en: 'Idle: CPU and memory' },
    launches: { ru: 'Запуск 20 раз: память и хэндлы не растут', en: '20 launches: memory and handles do not grow' },
    brokenSettings: { ru: 'Битые настройки не роняют', en: 'Broken settings do not crash' },
  },
  notes: {
    'no-dist': { ru: 'сборки рядом нет', en: 'no build next to the project' },
    'press-speed': { ru: 'по кнопке (галочка «скорость и память»)', en: 'by button (tick "speed and memory")' },
    'device-risk': { ru: 'программа работает с устройствами (принтер, камера, порты) - без слова Алексея не запускаем', en: 'the program uses devices (printer, camera, ports) - not started without Alexey\'s word' },
    'no-temp-profile': { ru: 'проект не умеет брать папку данных из переменной окружения - запуск тронул бы настоящий профиль', en: 'the project cannot take its data folder from an environment variable - a start would touch the real profile' },
    electron: { ru: 'окна Electron не запускаем: они зажимали курсор', en: 'Electron windows are never started: they grabbed the mouse' },
    wpf: { ru: 'окно WPF невидимо не запустить', en: 'a WPF window cannot be started invisibly' },
    'no-app': { ru: 'нечего запускать', en: 'nothing to start' },
    'no-settings-files': { ru: 'программа не пишет файлов настроек', en: 'the program writes no settings files' },
  },
});

// opts.speedRun - результат прогона (по кнопке).
function analyze(root, opts = {}) {
  const s = section('speed');
  const checks = [];
  const findings = [];
  const dist = distSize(root);
  if (!dist) checks.push(check('distSize', 'na', 'no-dist'));
  else if (dist.mb > DIST_MB) { findings.push(finding('V', 'speed.dist', { file: dist.file, params: { file: dist.file, mb: dist.mb } })); checks.push(check('distSize', 'fail')); } else checks.push(check('distSize', 'ok'));

  const r = opts.speedRun;
  if (!r) {
    for (const id of ['startup', 'idle', 'launches', 'brokenSettings']) checks.push(check(id, 'skip', 'press-speed'));
  } else if (!r.found) {
    for (const id of ['startup', 'idle', 'launches', 'brokenSettings']) checks.push(check(id, 'skip', r.note || 'no-app'));
  } else if (!r.alive) {
    findings.push(finding('A', 'speed.dead', { params: { code: r.exitCode === null || r.exitCode === undefined ? '?' : r.exitCode, out: String(r.output || '').trim().split(/\r?\n/).slice(-2).join(' / ').slice(0, 200) || '-' } }));
    checks.push(check('startup', 'fail'));
  } else {
    const start = [];
    if (r.startupMs !== undefined && r.startupMs !== null && r.startupMs > 2000) start.push(finding(r.startupMs > 5000 ? 'B' : 'V', 'speed.startup', { params: { ms: r.startupMs } }));
    if (r.longFrames && r.longFrames.length) start.push(finding('V', 'speed.frames', { params: { count: r.longFrames.length, max: Math.max(...r.longFrames) } }));
    findings.push(...start);
    checks.push(check('startup', start.length ? 'fail' : 'ok'));
    const idle = [];
    if (typeof r.idleCpuPct === 'number' && r.idleCpuPct > 5) idle.push(finding('B', 'speed.idle', { params: { pct: r.idleCpuPct } }));
    if (typeof r.memLaterMB === 'number' && typeof r.memMB === 'number' && r.memLaterMB > r.memMB * 1.3 && r.memLaterMB - r.memMB > 20) idle.push(finding('B', 'speed.memIdle', { params: { from: r.memMB, to: r.memLaterMB } }));
    findings.push(...idle);
    checks.push(check('idle', idle.length ? 'fail' : 'ok'));
    const rep = [];
    if (grows(r.launches || [])) rep.push(finding('B', 'speed.leak', { params: { from: r.launches[2], to: r.launches[r.launches.length - 1], n: r.launches.length } }));
    if (grows(r.handles || [], { total: 0.2 })) rep.push(finding('B', 'speed.handles', { params: { from: r.handles[2], to: r.handles[r.handles.length - 1] } }));
    findings.push(...rep);
    checks.push(check('launches', (r.launches || []).length < 5 ? 'skip' : rep.length ? 'fail' : 'ok'));
    if (!r.spoiled || r.spoiled.length === 0) checks.push(check('brokenSettings', 'na', 'no-settings-files'));
    else if (r.brokenOk) checks.push(check('brokenSettings', 'ok'));
    else { findings.push(finding('A', 'speed.broken', { params: { files: r.spoiled.slice(0, 3).join(', ') } })); checks.push(check('brokenSettings', 'fail')); }
  }
  const res = sectionResult('speed', s.weight, checks, findings);
  if (r && r.found) res.run = { kind: r.kind, startupMs: r.startupMs || null, memMB: r.memMB, memLaterMB: r.memLaterMB, idleCpuPct: r.idleCpuPct, launches: r.launches || [], handles: r.handles || [] };
  if (dist) res.dist = dist;
  return res;
}

module.exports = { analyze, DIST_MB };
