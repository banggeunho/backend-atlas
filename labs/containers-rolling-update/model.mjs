import { createDb, SECOND } from '../containers-health-checks/model.mjs';
import { random } from '../containers-health-checks/clock.mjs';
import { limits, planDeploy } from './plan.mjs';

export const BASE = {
  desired: 4, minPercent: 100, maxPercent: 200, prepare: false, countStopping: true, digestFirst: true,
  onRefused: 'exit', warmProducts: 600, healthyCount: 5,
  requestsPerSecond: 240, cpu: 10, products: 600, queryCost: 150, slots: 8,
  pool: 15, connectionLimit: 97, connectCost: 50,
  loadQueries: 30, loadCost: 300, loadConcurrency: 3, retry: 5 * SECOND,
  launch: 60 * SECOND, interval: 10 * SECOND, timeout: 5 * SECOND, unhealthyCount: 2, drain: 60 * SECOND, tick: SECOND,
  deployAt: 30 * SECOND, tail: 60 * SECOND, limit: 1500 * SECOND, slowRequest: SECOND,
};

// DB 서버가 받아 주는 연결 수. 넘으면 바로 거절한다.
const createServerLimit = (max) => {
  const seat = { used: 0, peak: 0, refused: 0 };
  return Object.assign(seat, {
    take() {
      if (seat.used >= max) { seat.refused += 1; return false; }
      seat.used += 1; seat.peak = Math.max(seat.peak, seat.used);
      return true;
    },
    give: (n) => { seat.used -= n; },
  });
};

// node-postgres처럼 필요할 때 연결을 하나씩 늘리고, 맺은 연결은 계속 둔다. 연결을 거절당하면 그 요청이 실패한다.
const createPool = ({ clock, seats, opts }) => {
  const waiting = [];
  const pool = { size: 0, idle: 0 };
  const release = () => { const next = waiting.shift(); if (next) next(true); else pool.idle += 1; };
  const connect = (got) => {
    if (!seats.take()) return got(false);
    pool.size += 1;
    clock.after(opts.connectCost, () => got(true));
  };
  pool.acquire = (got) => {
    if (pool.idle > 0) { pool.idle -= 1; return got(true); }
    if (pool.size < opts.pool) return connect(got);
    waiting.push(got);
  };
  pool.release = release;
  pool.close = () => { seats.give(pool.size); pool.size = 0; };
  return pool;
};

const createTask = ({ id, version, clock, db, seats, opts, rand }) => {
  const pool = createPool({ clock, seats, opts });
  const cache = new Set();
  const task = { id, version, pool, cache, state: 'starting', health: 'initial', ready: false, fails: 0, passes: 0 };
  let cpuFree = 0;
  const compute = (done) => {
    cpuFree = Math.max(cpuFree, clock.now()) + opts.cpu;
    clock.after(cpuFree - clock.now(), done);
  };
  const query = (cost, done) => pool.acquire((ok) => {
    if (!ok) return done(false);
    db.query(cost, () => { pool.release(); done(true); });
  });
  const product = (reply) => compute(() => {
    const id = Math.floor(rand() * opts.products);
    if (cache.has(id)) return reply(200);
    query(opts.queryCost, (ok) => { if (ok) cache.add(id); reply(ok ? 200 : 500); });
  });
  task.handle = (path, reply) => (path === '/health' ? reply(task.ready ? 200 : 503) : product(reply));
  const warm = (count = opts.products) => { for (let i = 0; i < count; i += 1) cache.add(i); };
  // 'exit': 한꺼번에 청해 하나라도 거절당하면 얻은 것을 돌려주고 끝난다(본문 코드).
  const connectOrExit = (then) => {
    let got = 0;
    while (got < opts.pool && seats.take()) got += 1;
    pool.size = got;
    clock.after(opts.connectCost, () => {
      if (got < opts.pool) return task.exit();
      pool.idle = got; then();
    });
  };
  // 'retry': 얻은 연결을 쥔 채 모자란 것을 다시 청한다.
  const connectAndRetry = (then) => {
    if (pool.size >= opts.pool) return then();
    if (seats.take()) { pool.size += 1; pool.idle += 1; return clock.after(opts.connectCost, () => connectAndRetry(then)); }
    clock.after(opts.retry, () => connectAndRetry(then));
  };
  const connectAll = (then) => (opts.onRefused === 'exit' ? connectOrExit : connectAndRetry)(then);
  const load = () => {
    let left = opts.loadQueries;
    let open = 0;
    const more = () => {
      if (left === 0 && open === 0) { warm(opts.warmProducts); task.ready = true; return; }
      while (left > 0 && open < opts.loadConcurrency) {
        left -= 1; open += 1;
        query(opts.loadCost, () => { open -= 1; more(); });
      }
    };
    more();
  };
  task.boot = () => {
    task.state = 'running';
    if (!opts.prepare) { task.ready = true; return; }
    connectAll(load);
  };
  task.seed = () => { warm(); for (let i = 0; i < opts.pool; i += 1) { seats.take(); pool.size += 1; pool.idle += 1; } task.ready = true; task.state = 'running'; task.health = 'healthy'; };
  return task;
};

export const directTransport = () => ({ open: (t, ready) => ready(), close: () => {}, call: (t, path, reply) => t.handle(path, reply) });

export const simulate = async ({ clock, seed = 1, transport = directTransport(), onSecond = () => {}, ...over }) => {
  const opts = { ...BASE, ...over };
  const rand = random(seed);
  const seats = createServerLimit(opts.connectionLimit);
  const db = createDb({ clock, slots: opts.slots, slowFrom: 0, slowFor: 0, slowBy: 0 });
  const { lower, upper } = limits(opts.desired, opts.minPercent, opts.maxPercent);
  const tasks = [];
  const add = (version) => {
    const task = createTask({ id: `${version}-${tasks.length + 1}`, version, clock, db, seats, opts, rand });
    tasks.push(task);
    return task;
  };
  const is = (...states) => (t) => states.includes(t.state);
  const list = (version, ...states) => tasks.filter((t) => t.version === version && is(...states)(t));
  const check = (task) => {
    if (task.state !== 'running') return;
    let open = true;
    const end = (ok) => {
      if (!open) return;
      open = false; cancel();
      task.fails = ok ? 0 : task.fails + 1;
      task.passes = ok ? task.passes + 1 : 0;
      // 새로 등록한 대상은 한 번, 비정상이 된 대상은 healthyCount번 잇달아 성공해야 정상이다.
      if (ok && (task.health !== 'unhealthy' || task.passes >= opts.healthyCount)) task.health = 'healthy';
      if (task.fails >= opts.unhealthyCount) task.health = 'unhealthy';
    };
    const cancel = clock.after(opts.timeout, () => end(false));
    transport.call(task, '/health', (status) => end(status === 200));
    clock.after(opts.interval, () => check(task));
  };
  let restarts = 0;
  let digestKnown = !opts.digestFirst;
  const start = () => {
    const task = add('new');
    task.exit = () => { restarts += 1; task.state = 'stopped'; task.pool.close(); transport.close(task); };
    clock.after(opts.launch * (0.9 + rand() * 0.2), () => transport.open(task, () => { digestKnown = true; task.boot(); clock.after(rand() * opts.interval, () => check(task)); }));
  };
  const stop = (task) => {
    task.state = 'stopping';
    clock.after(opts.drain, () => { task.state = 'stopped'; task.pool.close(); transport.close(task); });
  };
  let finishedAt = null;
  const healthyNow = () => tasks.filter((t) => t.state === 'running' && t.health === 'healthy');
  const tick = () => {
    if (finishedAt !== null) return;
    const plan = planDeploy({
      desired: opts.desired, lower, upper, healthy: healthyNow().length,
      old: list('old', 'running').length, fresh: list('new', 'starting', 'running').length,
      stopping: opts.countStopping ? list('old', 'stopping').length : 0,
    });
    list('old', 'running').slice(0, plan.stopOld).forEach(stop);
    // 이미지 태그를 쓰면 첫 태스크로 다이제스트를 확정한 뒤 나머지를 띄운다.
    const first = list('new', 'starting', 'running').length === 0 ? 1 : 0;
    const allowed = digestKnown ? plan.start : Math.min(plan.start, first);
    for (let i = 0; i < allowed; i += 1) start();
    const done = list('new', 'running').filter((t) => t.health === 'healthy').length === opts.desired
      && list('old', 'running', 'stopping').length === 0;
    if (done) finishedAt = clock.now();
    clock.after(opts.tick, tick);
  };

  const requests = [];
  let turn = 0;
  let next = 0;
  const send = () => {
    const targets = healthyNow();
    const request = { at: clock.now(), took: Infinity, status: 0 };
    requests.push(request);
    if (targets.length === 0) Object.assign(request, { took: 0, status: 503 });
    else transport.call(targets[turn++ % targets.length], '/product', (status) => Object.assign(request, { status, took: clock.now() - request.at }));
    next += (-Math.log(1 - rand()) * SECOND) / opts.requestsPerSecond;
  };
  // 실제 타이머는 1ms보다 촘촘하지 않다. 밀린 요청을 한 번에 보내야 배속을 올려도 요청 수가 줄지 않는다.
  const arrive = () => {
    do send(); while (next <= clock.now());
    clock.after(next - clock.now(), arrive);
  };
  const samples = [];
  const sample = () => {
    const s = { at: clock.now() - opts.deployAt, serving: healthyNow().length, oldServing: list('old', 'running').length,
      newServing: list('new', 'running').filter((t) => t.health === 'healthy').length,
      alive: tasks.filter(is('starting', 'running', 'stopping')).length, connections: seats.used, refused: seats.refused };
    samples.push(s); onSecond(s);
    clock.after(SECOND, sample);
  };
  for (let i = 0; i < opts.desired; i += 1) add('old').seed();
  await Promise.all(tasks.map((t) => new Promise((ok) => transport.open(t, ok))));
  tasks.forEach((t) => clock.after(rand() * opts.interval, () => check(t)));
  arrive(); sample(); clock.after(opts.deployAt, tick);
  const step = 5 * SECOND;
  let until = step;
  while (finishedAt === null && until < opts.limit) { await clock.run(until); until += step; }
  const end = (finishedAt ?? opts.limit) + opts.tail;
  await clock.run(end);
  clock.stop();
  // 배포가 끝난 뒤의 요청은 넣지 않는다. 넣으면 짧은 배포일수록 정상 구간이 섞여 좋아 보인다.
  const deployEnd = finishedAt ?? opts.limit;
  const during = requests.filter((r) => r.at >= opts.deployAt && r.at < deployEnd);
  const took = during.filter((r) => r.status === 200).map((r) => r.took).sort((a, b) => a - b);
  const deploying = samples.filter((s) => s.at >= 0);
  return {
    samples, requests, seconds: finishedAt === null ? null : (finishedAt - opts.deployAt) / SECOND,
    restarts, total: during.length, perSecond: during.length / ((deployEnd - opts.deployAt) / SECOND), failed: during.filter((r) => r.status !== 200 && r.took !== Infinity).length,
    lost: during.filter((r) => r.took === Infinity).length,
    slow: during.filter((r) => r.took > opts.slowRequest).length,
    p95: took[Math.floor(took.length * 0.95)], p99: took[Math.floor(took.length * 0.99)],
    minServing: Math.min(...deploying.map((s) => s.serving)), maxAlive: Math.max(...deploying.map((s) => s.alive)),
    peak: seats.peak, refused: seats.refused,
    slowBefore: requests.filter((r) => r.at < opts.deployAt - SECOND && r.took > opts.slowRequest).length,
  };
};

export const METHODS = {
  '100/200, 바로 등록': {},
  '100/200, 준비 뒤 등록': { prepare: true },
  '100/125, 바로 등록': { maxPercent: 125 },
  '100/125, 준비 뒤 등록': { maxPercent: 125, prepare: true },
  '50/100, 준비 뒤 등록': { minPercent: 50, maxPercent: 100, prepare: true },
};
