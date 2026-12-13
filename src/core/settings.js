'use strict';
// Настройки: %LOCALAPPDATA%\ProjectScore\settings.json (папку можно задать PROJECTSCORE_DATA).
// Файл только читается; нет его, испорчен или в нём чужие типы - берутся значения по
// умолчанию для каждого поля отдельно, программа не падает.
//
// Пути по умолчанию считаются от места самой программы: ProjectScore лежит в
// <Projects>\Apps\ProjectScore, значит папка проектов - на два уровня выше.

const fs = require('fs');
const os = require('os');
const path = require('path');

const APP_ROOT = path.resolve(__dirname, '..', '..');

function dataDir(env = process.env) {
  if (env.PROJECTSCORE_DATA) return env.PROJECTSCORE_DATA;
  const base = env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'ProjectScore');
}

function defaults(appRoot = APP_ROOT) {
  const projectsRoot = path.resolve(appRoot, '..', '..');
  return {
    port: 4777,
    host: '127.0.0.1',
    projectsRoot,
    catalogFile: path.resolve(projectsRoot, '..', 'Notes', 'ClaudeMem', 'projects-catalog.json'),
    installAllFile: path.join(projectsRoot, 'Apps', 'InstallAll', 'install-all.ps1'),
    owners: ['MechtaFork'],
    skip: ['Python/programms'],
    giteaTokenFile: path.join(os.homedir(), '.config', 'gitea-token'),
    memoryRoot: path.join(os.homedir(), '.claude', 'projects'),
    network: true,
    audit: true,
  };
}

const CHECKERS = {
  port: (v) => Number.isInteger(v) && v >= 0 && v <= 65535,
  host: (v) => v === '127.0.0.1' || v === 'localhost',
  projectsRoot: (v) => typeof v === 'string' && v.length > 0,
  catalogFile: (v) => typeof v === 'string' && v.length > 0,
  installAllFile: (v) => typeof v === 'string' && v.length > 0,
  owners: (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x.length > 0),
  skip: (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'),
  giteaTokenFile: (v) => typeof v === 'string' && v.length > 0,
  memoryRoot: (v) => typeof v === 'string' && v.length > 0,
  network: (v) => typeof v === 'boolean',
  audit: (v) => typeof v === 'boolean',
  // Тайм-аут прогона тестов одного языка, минуты (иначе - из CI проекта или 15; ревью 30.10, Б3).
  testTimeoutMin: (v) => Number.isInteger(v) && v >= 1 && v <= 1440,
};

// Возвращает { settings, file, problem }; problem - почему файл не взят целиком (или null).
function load(opts = {}) {
  const dir = opts.dir || dataDir(opts.env);
  const file = path.join(dir, 'settings.json');
  const out = defaults(opts.appRoot);
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return { settings: out, file, problem: null }; }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  let json;
  try { json = JSON.parse(raw); } catch { return { settings: out, file, problem: 'broken-json' }; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { settings: out, file, problem: 'not-object' };
  let problem = null;
  for (const k of Object.keys(CHECKERS)) {
    if (!(k in json)) continue;
    if (CHECKERS[k](json[k])) out[k] = json[k];
    else problem = 'bad-field';
  }
  return { settings: out, file, problem };
}

module.exports = { load, defaults, dataDir, APP_ROOT };
