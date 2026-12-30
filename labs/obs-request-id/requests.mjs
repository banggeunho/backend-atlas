// 겹쳐 도는 요청 200개가 저마다 로그 세 줄을 남긴다. 줄에 찍힌 번호가 그 요청의 것인지 센다.
import { AsyncLocalStorage } from 'node:async_hooks';
import { pickOne, seeded } from '../collect-common/random.mjs';
import { makeClock } from '../obs-common/clock.mjs';

const COUNT = 200;
// 조회를 10ms 동안 모았다가 한 번에 묻는다. 모으는 시간은 처음 부른 요청이 연다.
const makeBatcher = (clock) => {
  let calls = [];
  const flush = async () => {
    await clock.wait(10);
    const taken = calls;
    calls = [];
    taken.forEach((done) => done());
  };
  return (done) => { calls.push(done); if (calls.length === 1) flush(); };
};

// carry: { enter(id, work), current(), wrap(callback) }
const measure = async ({ enter, current, wrap = (callback) => callback }, batched) => {
  const [clock, random, lines] = [makeClock(), seeded(41), []];
  const load = makeBatcher(clock);
  const log = (truth) => lines.push(current() === truth);
  const work = async (id) => {
    log(id);
    if (batched) load(wrap(() => log(id)));
    await clock.wait(20 + pickOne(random, 180));
    if (!batched) log(id);
    await clock.wait(20 + pickOne(random, 80));
    log(id);
  };
  const arrive = async (id) => { await clock.wait(pickOne(random, 1000)); await enter(id, () => work(id)); };
  const all = Promise.all(Array.from({ length: COUNT }, (_, id) => arrive(id + 1)));
  await clock.run();
  await all;
  const right = lines.filter(Boolean).length;
  return [right, lines.length - right];
};
const globalValue = () => {
  let current = null;
  return { enter: (id, work) => { current = id; return work(); }, current: () => current };
};
const context = () => {
  const store = new AsyncLocalStorage();
  return { enter: (id, work) => store.run(id, work), current: () => store.getStore() };
};
const wrapped = (callback) => {
  const inContext = AsyncLocalStorage.snapshot();
  return () => inContext(callback);
};
export const all = async () => [
  await measure(globalValue(), false),
  await measure(context(), false),
  await measure(context(), true),
  await measure({ ...context(), wrap: wrapped }, true),
];
