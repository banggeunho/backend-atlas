import { random } from './clock.mjs';
import { SECOND, createDb, createService, directTransport } from './model.mjs';

export const BASE = {
  desired: 4, minPercent: 100, maxPercent: 200,
  check: 'db', interval: 5 * SECOND, timeout: 2 * SECOND, unhealthyCount: 2, healthyCount: 2, grace: 0,
  launch: 30 * SECOND, drain: 10 * SECOND, tick: SECOND, countStopping: true, stopGraced: true, trimEarly: false, openToInitial: true,
  slots: 8, requestCost: 100, requestsPerSecond: 40,
  loadQueries: 100, loadCost: 300, loadConcurrency: 10,
  slowFrom: 30 * SECOND, slowFor: 10 * SECOND, slowBy: 6 * SECOND,
  until: 630 * SECOND, slowRequest: SECOND,
};

export const METHODS = {
  'DB까지, 5초마다': {},
  'DB까지, 30초마다': { interval: 30 * SECOND, timeout: 5 * SECOND, healthyCount: 5 },
  'DB까지, 유예 60초': { grace: 60 * SECOND },
  '준비 상태까지': { check: 'ready', grace: 60 * SECOND },
};

export const simulate = async ({ clock, seed = 1, transport = directTransport(), ...over }) => {
  const opts = { ...BASE, ...over };
  const rand = random(seed);
  const events = [];
  const log = (text, data) => events.push({ at: clock.now() - opts.slowFrom, text, ...data });
  const db = createDb({ clock, ...opts });
  const service = createService({ clock, rand, db, transport, opts, log });
  await service.seed();
  const requests = [];
  let turn = 0;
  let nth = 0;
  const due = () => (nth * SECOND) / opts.requestsPerSecond;
  const send = () => {
    const list = service.targets();
    const request = { at: clock.now(), took: Infinity };
    requests.push(request);
    if (list.length) transport.call(list[turn++ % list.length], '/order', () => { request.took = clock.now() - request.at; });
    nth += 1;
  };
  // 실제 타이머는 1ms보다 촘촘하지 않다. 밀린 요청을 한 번에 보내야 배속을 올려도 요청 수가 줄지 않는다.
  const arrive = () => {
    do send(); while (due() <= clock.now());
    clock.after(due() - clock.now(), arrive);
  };
  const samples = [];
  const sample = () => {
    const by = (f) => service.tasks.filter(f).length;
    samples.push({
      at: clock.now() - opts.slowFrom,
      starting: by((t) => t.state === 'starting'), stopping: by((t) => t.state === 'stopping'),
      healthy: by((t) => t.state === 'running' && t.health === 'healthy'),
      unhealthy: by((t) => t.state === 'running' && t.health === 'unhealthy'),
      initial: by((t) => t.state === 'running' && t.health === 'initial'),
    });
    clock.after(SECOND, sample);
  };
  arrive(); sample(); service.tick();
  if (opts.raiseAt) clock.after(opts.slowFrom + opts.raiseAt, () => { opts.unhealthyCount = opts.raiseTo; });
  await clock.run(opts.until);
  clock.stop();
  service.tasks.forEach((t) => transport.close(t));
  const back = opts.slowFrom + opts.slowFor;
  // 끝나기 직전의 요청은 결과를 알 수 없으므로 뺀다.
  const seen = requests.filter((r) => r.at < opts.until - 10 * SECOND);
  const slow = (r) => r.took > opts.slowRequest;
  const after = seen.filter((r) => r.at >= back);
  const last = events.filter((e) => e.stop || e.start).at(-1);
  return {
    events, samples, ...service.count,
    originals: service.tasks.slice(0, opts.desired).filter((t) => ['stopping', 'stopped'].includes(t.state)).length,
    lastChange: last ? last.at / SECOND : null,
    slowBefore: seen.filter((r) => r.at < opts.slowFrom - SECOND && slow(r)).length,
    slowDuring: seen.filter((r) => r.at >= opts.slowFrom && r.at < back && slow(r)).length,
    startedAfterRaise: opts.raiseAt ? events.filter((e) => e.start && e.at >= opts.raiseAt).length : null,
    after: after.length, afterPerSecond: after.length / ((opts.until - 10 * SECOND - back) / SECOND), slowAfter: after.filter(slow).length,
  };
};
