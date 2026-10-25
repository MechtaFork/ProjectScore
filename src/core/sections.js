'use strict';
// Разделы оценки и их веса (решение Алексея 24.10, в сумме 100).
// stage - этап задания, на котором раздел начинает проверяться; пока этап не сделан,
// раздел честно показывается «не проверено», а не нулём.

const SECTIONS = Object.freeze([
  Object.freeze({ id: 'tests', weight: 35, stage: 3 }),
  Object.freeze({ id: 'code', weight: 20, stage: 6 }),
  Object.freeze({ id: 'security', weight: 15, stage: 2 }),
  Object.freeze({ id: 'look', weight: 10, stage: 7 }),
  Object.freeze({ id: 'build', weight: 10, stage: 2 }),
  Object.freeze({ id: 'docs', weight: 5, stage: 1 }),
  Object.freeze({ id: 'speed', weight: 5, stage: 8 }),
]);

const BY_ID = new Map(SECTIONS.map((s) => [s.id, s]));

function section(id) {
  const s = BY_ID.get(id);
  if (!s) throw new Error(`unknown section: ${id}`);
  return s;
}

module.exports = { SECTIONS, section };
