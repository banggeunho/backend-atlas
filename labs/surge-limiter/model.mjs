// 손님의 누름과 프로그램의 요청을 시각으로만 흉내 낸다. 시각의 단위는 초다.
import { pickOne, seeded } from '../cap-common/random.mjs';

const [LIMIT, WINDOW] = [5, 10];
// 정해진 10초마다 처음부터 센다.
export const fixed = () => {
  const counts = new Map();
  return (key, now) => {
    const slot = `${key}:${Math.floor(now / WINDOW)}`;
    counts.set(slot, (counts.get(slot) ?? 0) + 1);
    return counts.get(slot) <= LIMIT ? 0 : 1;
  };
};
// 바로 앞 10초를 센다. countBlocked면 막힌 것도 센다.
export const sliding = ({ countBlocked = false } = {}) => {
  const logs = new Map();
  return (key, now) => {
    const log = (logs.get(key) ?? []).filter((at) => at > now - WINDOW);
    const ok = log.length < LIMIT;
    if (ok || countBlocked) log.push(now);
    logs.set(key, log);
    return ok ? 0 : 1;
  };
};

const every = (from, gap, count) => Array.from({ length: count }, (_, i) => from + i * gap);
export const presses = { tapping: every(0, 0.05, 20), edge: every(9.525, 0.05, 20), steady: every(0, 1, 120) };
export const passed = (take, times) => times.filter((at) => take('손님', at) === 0);
export const mostWithin = (times, span) => Math.max(...times.map((from) => times.filter((at) => at >= from && at < from + span).length));

const [PEOPLE, OFFICE, SECONDS] = [10_000, 300, 60];
const people = (random) => Array.from({ length: PEOPLE }, (_, id) => {
  const address = id < OFFICE ? '회사' : `집${id}`;
  let at = random() * 20;
  return Array.from({ length: 1 + pickOne(random, 4) }, () => {
    at += 1 + random() * 3;
    return { at, user: `손님${id}`, address, from: 'people' };
  });
}).flat();
const program = (from, accounts, perSec) => every(0, 1 / perSec, perSec * SECONDS)
  .map((at, i) => ({ at, user: `${from}${i % accounts}`, address: from, from }));

// allow(request)가 참이면 통과. 한 번도 통과하지 못한 손님과 프로그램마다 통과한 수를 센다.
export const minute = (allow) => {
  const requests = [...people(seeded(71)), ...program('one', 1, 100), ...program('many', 500, 250)].sort((a, b) => a.at - b.at);
  const through = requests.filter(allow);
  const count = (from) => through.filter((one) => one.from === from).length;
  const users = new Set(through.filter(({ from }) => from === 'people').map(({ user }) => user));
  return { shut: PEOPLE - users.size, one: count('one'), many: count('many') };
};
