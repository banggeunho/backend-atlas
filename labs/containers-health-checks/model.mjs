import { limits, planReplace } from './scheduler.mjs';

export const SECOND = 1000;

// 자리(slots)가 정해진 DB. 자리가 없으면 줄을 선다. slowFor 동안 받은 쿼리는 자리와 상관없이 늦게 답한다.
export const createDb = ({ clock, slots, slowFrom, slowFor, slowBy }) => {
  const queue = [];
  let busy = 0;
  const next = () => {
    if (busy >= slots || queue.length === 0) return;
    const { cost, done } = queue.shift();
    busy += 1;
    clock.after(cost, () => { busy -= 1; done(); next(); });
  };
  const slow = () => clock.now() >= slowFrom && clock.now() < slowFrom + slowFor;
  return {
    query(cost, done) {
      const extra = slow() ? slowBy : 0;
      queue.push({ cost, done: extra ? () => clock.after(extra, done) : done });
      next();
    },
  };
};

const CHECKS = {
  // SELECT 1을 보내 답이 와야 200
  db: (task, db, reply) => db.query(1, () => reply(200)),
  // 시작할 때 할 일을 마쳤으면 200. DB는 보지 않는다
  ready: (task, db, reply) => reply(task.loaded ? 200 : 503),
};

export const createTask = ({ id, clock, db, opts, born }) => {
  const task = { id, born, state: 'starting', health: 'initial', loaded: false, runningAt: null, fails: 0, passes: 0 };
  const load = () => {
    let left = opts.loadQueries;
    let open = 0;
    const more = () => {
      if (left === 0 && open === 0) { task.loaded = true; return; }
      while (left > 0 && open < opts.loadConcurrency) {
        left -= 1; open += 1;
        db.query(opts.loadCost, () => { open -= 1; more(); });
      }
    };
    more();
  };
  task.handle = (path, reply) => {
    if (path === '/health') return CHECKS[opts.check](task, db, reply);
    return db.query(opts.requestCost, () => reply(200));
  };
  task.boot = () => { task.state = 'running'; task.runningAt = clock.now(); load(); };
  return task;
};

export const directTransport = () => ({
  open: (task, ready) => ready(), close: () => {},
  call: (task, path, reply) => task.handle(path, reply),
});

export const createHealthChecker = ({ clock, rand, transport, opts, log }) => {
  const mark = (task, health) => {
    if (task.health === health) return;
    log(`${task.id} ${task.health} → ${health}`, { task: task.id, health });
    task.health = health;
  };
  const result = (task, ok) => {
    task.fails = ok ? 0 : task.fails + 1;
    task.passes = ok ? task.passes + 1 : 0;
    if (task.fails >= opts.unhealthyCount) return mark(task, 'unhealthy');
    if (task.health === 'initial' && ok) return mark(task, 'healthy');
    if (task.passes >= opts.healthyCount) mark(task, 'healthy');
  };
  const once = (task) => {
    let open = true;
    const finish = (ok) => { if (!open) return; open = false; cancel(); if (task.state === 'running') result(task, ok); };
    const cancel = clock.after(opts.timeout, () => finish(false));
    transport.call(task, '/health', (status) => finish(status === 200));
  };
  const watch = (task) => {
    if (task.state !== 'running') return;
    once(task);
    clock.after(opts.interval, () => watch(task));
  };
  return { register: (task) => clock.after(rand() * opts.interval, () => watch(task)) };
};

export const createService = ({ clock, rand, db, transport, opts, log }) => {
  const tasks = [];
  const { upper } = limits(opts.desired, opts.minPercent, opts.maxPercent);
  const checker = createHealthChecker({ clock, rand, transport, opts, log });
  let serial = 0;
  const count = { started: 0, stopped: 0 };

  const add = () => {
    const task = createTask({ id: `t${++serial}`, clock, db, opts, born: clock.now() });
    tasks.push(task);
    return task;
  };
  const start = () => {
    const task = add();
    count.started += 1;
    log(`${task.id} 시작`, { start: task.id });
    clock.after(opts.launch, () => transport.open(task, () => { task.boot(); checker.register(task); }));
  };
  const stop = (task) => {
    count.stopped += 1;
    log(`${task.id} 멈춤(${task.health})`, { stop: task.id });
    task.state = 'stopping';
    clock.after(opts.drain, () => { task.state = 'stopped'; transport.close(task); });
  };
  const seed = () => {
    for (let i = 0; i < opts.desired; i += 1) {
      const task = add();
      Object.assign(task, { state: 'running', health: 'healthy', loaded: true, runningAt: -Infinity, passes: 9 });
      checker.register(task);
    }
    return Promise.all(tasks.map((t) => new Promise((done) => transport.open(t, done))));
  };
  const graced = (task) => clock.now() - task.runningAt < opts.grace;
  const failing = (t) => t.state === 'running' && t.health === 'unhealthy';
  const pick = (list, n) => list.map((t) => [rand(), t]).sort(([a], [b]) => a - b).slice(0, n).map(([, t]) => t);
  const tick = () => {
    const spared = tasks.filter((t) => failing(t) && graced(t));
    const unhealthy = tasks.filter((t) => failing(t) && !graced(t));
    const surplus = opts.stopGraced ? spared : [];
    const healthy = tasks.filter((t) => t.state === 'running' && t.health === 'healthy');
    const active = tasks.filter((t) => ['starting', 'running'].includes(t.state));
    const plan = planReplace({
      desired: opts.desired, upper, trimEarly: opts.trimEarly, healthy: healthy.length, unhealthy: unhealthy.length,
      graced: surplus.length, waiting: active.length - healthy.length - unhealthy.length - surplus.length,
      stopping: opts.countStopping ? tasks.filter((t) => t.state === 'stopping').length : 0,
    });
    for (let i = 0; i < plan.start; i += 1) start();
    pick(plan.stopUnhealthy > unhealthy.length || active.length > opts.desired ? [...unhealthy, ...surplus] : unhealthy, plan.stopUnhealthy).forEach(stop);
    pick(healthy, plan.stopHealthy).forEach(stop);
    clock.after(opts.tick, tick);
  };
  const targets = () => {
    const up = tasks.filter((t) => t.state === 'running');
    const ok = up.filter((t) => t.health === 'healthy');
    if (ok.length) return ok;
    // 정상인 대상이 없으면 가리지 않고 보낸다(fail open). 첫 판정을 기다리는 대상도 넣는지는 문서에 없다.
    const failed = up.filter((t) => t.health === 'unhealthy');
    return opts.openToInitial || failed.length === 0 ? up : failed;
  };
  return { tasks, count, seed, tick, targets };
};
