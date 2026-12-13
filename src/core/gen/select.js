'use strict';
// Отбор предложенных тестов (задание 83): чистые функции без ввода-вывода.
//   stable  - тест проходит на настоящем коде в двух прогонах подряд;
//   kills   - какие мутанты он поймал;
//   select  - остаются только ловящие хотя бы одного мутанта, и из них только те, что ловят
//             что-то, чего не ловят уже взятые (жадно, сначала самые сильные).

// Два прогона на настоящем коде -> { ok: [id], dropped: [{ id, why }] }.
// status: pass | fail | error | undefined (не дошёл).
function stable(ids, run1, run2) {
  const ok = [];
  const dropped = [];
  for (const id of ids) {
    const a = run1.get(id);
    const b = run2.get(id);
    if (a === 'pass' && b === 'pass') ok.push(id);
    else if (a !== b) dropped.push({ id, why: 'unstable' });
    else if (a === undefined) dropped.push({ id, why: 'not-run' });
    else dropped.push({ id, why: 'fails-on-real-code' });
  }
  return { ok, dropped };
}

// Кто поймал мутанта: тест не прошёл (fail/error), файл тестов не загрузился, или на нём зависли.
// candidates - id тестов, запущенных против этого мутанта; testFile(id) - его файл.
function killers(candidates, run, testFile = (id) => id.split('::')[0]) {
  const out = [];
  const broken = new Set(run.loadErrors || []);
  for (const id of candidates) {
    const s = run.results.get(id);
    if (s === 'fail' || s === 'error' || run.hung === id) out.push(id);
    else if (s === undefined && broken.has(testFile(id))) out.push(id);
  }
  return out;
}

// mutants: [{ key, killedBy: [id] }] -> { kept: [{ id, kills: [key] }], dropped: [{ id, why }] }.
// why: catches-nothing | duplicate (ловит только то, что уже ловят взятые).
function select(ids, mutants) {
  const kills = new Map(ids.map((id) => [id, new Set()]));
  for (const m of mutants) for (const id of m.killedBy || []) if (kills.has(id)) kills.get(id).add(m.key);
  const order = ids.slice().sort((a, b) => kills.get(b).size - kills.get(a).size || a.localeCompare(b));
  const covered = new Set();
  const kept = [];
  const dropped = [];
  for (const id of order) {
    const k = kills.get(id);
    if (k.size === 0) { dropped.push({ id, why: 'catches-nothing' }); continue; }
    const fresh = [...k].filter((x) => !covered.has(x));
    if (fresh.length === 0) { dropped.push({ id, why: 'duplicate' }); continue; }
    for (const x of k) covered.add(x);
    kept.push({ id, kills: [...k].sort() });
  }
  kept.sort((a, b) => a.id.localeCompare(b.id));
  return { kept, dropped, caught: covered.size, total: mutants.length };
}

module.exports = { stable, killers, select };
