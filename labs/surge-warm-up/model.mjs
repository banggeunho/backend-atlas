// 10시 0초에 1초 4,000건이 서버 열 대로 온다. 서버가 얼마나 데워졌는지만 바꾼다. 시각의 단위는 초다.
import { arrivals, exponential, pickOne, seeded } from '../cap-common/random.mjs';
import { makeClock } from '../rel-common/clock.mjs';

const [SERVERS, SLOTS, PRODUCTS, RATE, SECONDS] = [10, 16, 1200, 4000, 10];
const [WORK, CONNECT, READ, DB_SLOTS] = [0.02, 0.05, 0.025, 20];
const [SLOW_UNTIL, SLOW] = [500, 3];

// 한 번에 limit개만 하는 줄
const makeLine = (clock, limit) => {
  const waiting = [];
  let busy = 0;
  const start = ({ seconds, done }) => {
    busy += 1;
    clock.after(seconds, () => { busy -= 1; done(); if (waiting.length && busy < limit) start(waiting.shift()); });
  };
  return (seconds, done) => (busy < limit ? start({ seconds, done }) : waiting.push({ seconds, done }));
};
const makeServer = (clock, readDb, { connected, ran, expiresAt }) => {
  const queue = [];
  const reading = new Map();
  const until = Array.from({ length: PRODUCTS }, (_, i) => expiresAt(i));
  let [busy, opened, count] = [0, connected ? SLOTS : 0, ran ? SLOW_UNTIL : 0];
  const fetch = (product, next) => {
    if (reading.has(product)) return reading.get(product).push(next);
    reading.set(product, [next]);
    const connect = opened < SLOTS ? CONNECT : 0;
    opened += 1;
    return clock.after(connect, () => readDb(READ, () => {
      until[product] = clock.now() + 600;
      const all = reading.get(product);
      reading.delete(product);
      all.forEach((one) => one());
    }));
  };
  const begin = ({ product, done }) => {
    busy += 1;
    const slow = count < SLOW_UNTIL ? SLOW : 1;
    count += 1;
    const work = () => clock.after(WORK * slow, () => { busy -= 1; done(); if (queue.length) begin(queue.shift()); });
    return until[product] > clock.now() ? work() : fetch(product, work);
  };
  return (job) => (busy < SLOTS ? begin(job) : queue.push(job));
};
export const open = ({ connected = true, ran = true, expiresAt = () => Infinity } = {}) => {
  const clock = makeClock();
  const [who, what] = [seeded(91), seeded(92)];
  const line = makeLine(clock, DB_SLOTS);
  let reads = 0;
  const readDb = (seconds, done) => { reads += 1; line(seconds, done); };
  const servers = Array.from({ length: SERVERS }, () => makeServer(clock, readDb, { connected, ran, expiresAt }));
  const waits = [];
  arrivals(seeded(93), RATE, SECONDS).forEach((at) => clock.at(at, () => {
    const index = waits.push(Infinity) - 1;
    servers[pickOne(who, SERVERS)]({ product: Math.floor(PRODUCTS * what() ** 3), done: () => { waits[index] = clock.now() - at; } });
  }));
  clock.run();
  const worst = Math.max(...waits.map((x) => x));
  return { reads, late: waits.filter((wait) => wait > 1).length, total: waits.length, worst };
};
const cold = () => -Infinity;
export const FLEETS = {
  started: { connected: false, ran: false, expiresAt: cold },
  connected: { ran: false, expiresAt: cold },
  ran: { expiresAt: cold },
  filled: { ran: false },
  all: {},
};
// 데운 때(10시까지 남은 분)와 저장하는 시간으로 만료되는 때를 정한다. spread면 만료를 앞뒤로 흩는다.
export const warmedAt = ({ before, keep = 10, spread = 0 }) => {
  const random = seeded(94);
  return { expiresAt: () => (keep * (1 + spread * (random() * 2 - 1)) - before) * 60 };
};
