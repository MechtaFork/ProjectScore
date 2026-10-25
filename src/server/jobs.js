'use strict';
// Очередь долгих задач сервера: прогон тестов проекта, позже - вид, скорость, рейтинг.
// По одной задаче за раз (тяжёлое не толкается), прогресс по шагам, отмена.
// Задача: { id, kind, title, status: queued|running|done|failed|cancelled, steps, result, error }.

let seq = 0;

function createQueue() {
  const jobs = new Map();
  const order = [];
  let running = null;

  function pump() {
    if (running) return;
    const next = order.find((j) => j.status === 'queued');
    if (!next) return;
    running = next;
    next.status = 'running';
    next.started = Date.now();
    Promise.resolve()
      .then(() => next.work({ signal: next.controller.signal, progress: (step, extra) => { next.steps.push(Object.assign({ step, at: Date.now() }, extra || {})); } }))
      .then((result) => {
        if (next.controller.signal.aborted) next.status = 'cancelled';
        else { next.status = 'done'; next.result = result; }
      }, (e) => {
        next.status = next.controller.signal.aborted ? 'cancelled' : 'failed';
        next.error = String(e && e.message ? e.message : e);
      })
      .finally(() => {
        next.finished = Date.now();
        running = null;
        pump();
      });
  }

  // work({ signal, progress }) -> Promise<result>
  function add(kind, title, work) {
    const job = { id: `j${++seq}`, kind, title, status: 'queued', steps: [], result: null, error: null, created: Date.now(), controller: new AbortController(), work };
    jobs.set(job.id, job);
    order.push(job);
    // Храним последние 50 задач.
    while (order.length > 50) { const old = order.shift(); if (old.status !== 'running') jobs.delete(old.id); }
    pump();
    return job;
  }

  function cancel(id) {
    const j = jobs.get(id);
    if (!j) return false;
    if (j.status === 'queued') { j.status = 'cancelled'; j.finished = Date.now(); return true; }
    if (j.status === 'running') { j.controller.abort(); return true; }
    return false;
  }

  function view(j, withResult = true) {
    return { id: j.id, kind: j.kind, title: j.title, status: j.status, steps: j.steps, error: j.error, result: withResult ? j.result : undefined, created: j.created, started: j.started || null, finished: j.finished || null };
  }

  return {
    add,
    cancel,
    get: (id) => jobs.get(id) || null,
    view,
    list: () => order.map((j) => view(j, false)),
    idle: () => !running && !order.some((j) => j.status === 'queued'),
  };
}

module.exports = { createQueue };
