// 앞 장의 문을 한 줄로 이어 행사 한 번을 돌린다. 1초씩 나아가며 고장을 넣는다.
import { exponential, seeded } from '../cap-common/random.mjs';

const [STOCK, PEOPLE, PATIENCE, HOUR] = [30_000, 600_000, 300, 3600];
const [LEAVES, DECLINED, HOLD, CONFIRM] = [0.3, 0.05, 180, 400];
const [FROM, SLOW, LONG] = [60, 50, 120];
const normal = (random) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const during = (t, seconds) => t >= FROM && t < FROM + seconds;

// fault: slow | refill | board | lost. guard를 끄면 그 고장을 막는 방어 하나를 뺀다.
// nextLevel은 14장의 규칙이다.
export const event = ({ fault = null, guard = true, enter = 400, nextLevel }) => {
  const levels = [0, enter / 10, enter / 2, enter];
  const random = seeded(151);
  const leaveAt = Float64Array.from({ length: PEOPLE }, () => exponential(random, PATIENCE));
  const [backAt, payAt] = [new Int32Array(2 * HOUR), new Int32Array(2 * HOUR)];
  let [next, gate, stock, level, calm, sold, longest, refused, soldBy] = [0, STOCK, STOCK, 3, 0, 0, 0, 0, null];
  let queue = []; // [들어온 때, 건수]
  const waiting = () => queue.reduce((sum, [, n]) => sum + n, 0);
  const comes = (t) => {
    while (next < PEOPLE && leaveAt[next] <= t) next += 1;
    if (next >= PEOPLE) return false;
    next += 1;
    return true;
  };
  const hold = (t) => {
    gate -= 1;
    // DB가 남은 수를 다시 본다. 방어가 없으면 문만 믿는다.
    if (stock <= 0 && guard) { refused += 1; return; }
    stock -= 1;
    const pays = 60 * Math.exp(0.9 * normal(random));
    if (random() < LEAVES || pays > HOLD) { backAt[t + HOLD] += 1; return; }
    payAt[t + Math.max(1, Math.round(pays))] += 1;
  };
  const giveBack = (n) => { stock += n; gate += n; };
  // 서버 절반이 사라지면 안에 있던 손님의 절반이 결제하지 못하고 떠난다.
  const lose = (t) => {
    for (let at = t; at < t + HOLD; at += 1) {
      const gone = Math.floor(payAt[at] / 2);
      payAt[at] -= gone;
      if (guard) backAt[t + HOLD] += gone;
    }
  };
  for (let t = 0; t < HOUR; t += 1) {
    if (fault === 'refill' && t === FROM) gate = STOCK;
    if (fault === 'lost' && t === FROM) lose(t);
    giveBack(backAt[t]);
    if (payAt[t]) queue.push([t, payAt[t]]);
    const speed = fault === 'slow' && during(t, LONG) ? SLOW : CONFIRM;
    let room = speed;
    while (room > 0 && queue.length) {
      const [at, n] = queue[0];
      const done = Math.min(room, n);
      const bad = Math.round(done * DECLINED);
      sold += done - bad;
      giveBack(bad);
      room -= done;
      longest = Math.max(longest, t - at + 1);
      if (done === n) queue.shift(); else queue[0][1] -= done;
    }
    if (soldBy === null && sold >= STOCK * 0.95) soldBy = t;
    const wait = waiting() / speed;
    calm = wait < 1 ? calm + 1 : 0;
    if (t % 5 === 0 && (guard || fault !== 'slow')) {
      const to = nextLevel(level, { wait, calm });
      if (to !== level) { level = to; calm = 0; }
    }
    // 부른 번호를 올리던 곳이 멈춘다. 방어가 있으면 10초 뒤 다른 곳이 이어받는다.
    const stuck = fault === 'board' && during(t, guard ? 10 : 600);
    for (let i = 0; i < (stuck ? 0 : levels[level]) && gate > 0 && comes(t); i += 1) hold(t);
  }
  return { soldBy, longest, over: Math.max(0, sold - STOCK), left: Math.max(0, STOCK - sold), refused, called: next };
};
