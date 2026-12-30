// 상품 화면과 주문을 함께 받는 서버 한 대의 모형. 상대마다 고장을 넣고 손님이 본 것을 센다.
import { arrivals, exponential, seeded } from '../cap-common/random.mjs';
import { makeAsyncClock } from './async-clock.mjs';

const SEATS = 100;
const PATIENCE = 3_000;
const [START, END, LAST] = [30_000, 150_000, 200_000];
const USUAL = { recommend: 50, stock: 30, pay: 200, db: 10 };
const never = () => Infinity;
// 고장마다 상대가 답하는 데 걸리는 시간을 바꾼다. Infinity면 답하지 않는다.
export const FAULTS = {
  none: {},
  slowRecommend: { recommend: () => 2_000 },
  deadStock: { stock: never },
  deadPay: { pay: never },
  deadDb: { db: never, end: 90_000 },
};

const makeWorld = (fault, clock) => {
  const random = seeded(71);
  const { end = END } = fault;
  const isOn = () => clock.now() >= START && clock.now() < end;
  // waitMs까지만 기다린다. 답이 없으면 고장이 끝날 때까지 붙잡힌다.
  const ask = (name) => async (waitMs = Infinity) => {
    const usual = exponential(random, USUAL[name]);
    const slow = isOn() && fault[name] ? fault[name]() : null;
    const took = slow === null ? usual : slow === Infinity ? end - clock.now() : exponential(random, slow);
    const fails = slow === Infinity || took > waitMs;
    await clock.sleep(Math.min(took, waitMs));
    if (fails) throw new Error(`${name} 답 없음`);
    return name;
  };
  return Object.fromEntries(Object.keys(USUAL).map((name) => [name, ask(name)]));
};

// 자리가 나면 부르고, 없으면 줄을 선다. pick은 줄에서 꺼내는 법이다.
const makeSeats = (clock, pick) => {
  const line = [];
  let used = 0;
  const enter = () => new Promise((resolve) => {
    if (used < SEATS) { used += 1; return resolve(true); }
    line.push({ at: clock.now(), go: () => resolve(true), drop: () => resolve(false) });
  });
  const leave = () => {
    const next = pick(line, clock.now());
    if (next) next.go();
    else used -= 1;
  };
  return { enter, leave };
};

// design(world, clock)은 { view, order, pick }을 준다. 화면은 1초에 100번, 주문은 20번 온다.
export const runShop = async (faultName, design) => {
  const clock = makeAsyncClock();
  const fault = FAULTS[faultName];
  const shop = design(makeWorld(fault, clock), clock);
  const seats = makeSeats(clock, shop.pick ?? ((line) => line.shift()));
  const seen = { view: [], order: [] };
  const serve = async (kind, id) => {
    const at = clock.now();
    if (!await seats.enter()) return seen[kind].push({ at, ok: false });
    const answer = await shop[kind](id).then((value) => ({ ok: true, value }), () => ({ ok: false }));
    seats.leave();
    const took = clock.now() - at;
    return seen[kind].push({ at, took, ...answer, ok: answer.ok && took <= PATIENCE });
  };
  Object.entries({ view: 100, order: 20 }).forEach(([kind, rate], i) =>
    arrivals(seeded(80 + i), rate, LAST / 1000).forEach((at, id) => clock.at(Math.ceil(at * 1000), () => { serve(kind, id); })));
  await clock.run(LAST + 60_000);
  const end = fault.end ?? END;
  const during = (list) => list.filter(({ at }) => at >= START && at < end);
  const rate = (list) => list.filter(({ ok }) => ok).length / list.length;
  const after = (list) => list.filter(({ at }) => at >= end + 5_000 && at < LAST);
  const sum = (kind) => {
    const list = during(seen[kind]);
    const times = list.filter(({ took }) => took !== undefined).map(({ took }) => took).sort((a, b) => a - b);
    return { during: rate(list), after: rate(after(seen[kind])), half: times[Math.floor(times.length / 2)], list };
  };
  return { view: sum('view'), order: sum('order'), shop, clock };
};
