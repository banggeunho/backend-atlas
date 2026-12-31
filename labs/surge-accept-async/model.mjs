// 주문을 접수한 뒤 차례로 확정한다. 얼마나 접수할지를 바꾼다. 시각의 단위는 초다.
import { exponential, seeded } from '../cap-common/random.mjs';

const [STOCK, ORDERS, SPREAD, FAIL, STEP] = [30_000, 600_000, 15, 0.05, 0.1];
const FAST = 400;
// 정한 때부터 확정이 느려진다.
const speedAt = ({ slowAt = Infinity, slow = FAST }, t) => (t >= slowAt ? slow : FAST);

// decide({ waiting, speed, stock })의 status가 202면 접수한다. stock은 접수하지 않은 재고다.
export const sale = (decide, change = {}) => {
  const random = seeded(111);
  const times = Float64Array.from({ length: ORDERS }, () => exponential(random, SPREAD)).sort();
  const queue = [];
  const doneAt = []; // 1초마다 끝낸 수
  let [i, head, stock, sold, sorry, longest, room, idleAt] = [0, 0, STOCK, 0, 0, 0, 0, 0];
  // 일이 쌓여 있던 최근 5초의 평균. 그동안 한 번이라도 비었으면 재어 둔 빠르기로 본다.
  const speed = (t) => {
    const now = Math.floor(t);
    return t - idleAt < 5 ? FAST : doneAt.slice(now - 5, now).reduce((sum, n) => sum + (n ?? 0), 0) / 5;
  };
  const finish = (t) => {
    const at = queue[head];
    head += 1;
    longest = Math.max(longest, t - at);
    doneAt[Math.floor(t)] = (doneAt[Math.floor(t)] ?? 0) + 1;
    if (sold >= STOCK) { sorry += 1; return; }
    if (random() < FAIL) { sorry += 1; stock += 1; return; }
    sold += 1;
  };
  for (let n = 0; i < ORDERS || head < queue.length; n += 1) {
    const t = n * STEP;
    if (head === queue.length) idleAt = t;
    const now = speed(t);
    for (; i < ORDERS && times[i] <= t; i += 1) {
      if (decide({ waiting: queue.length - head, speed: now, stock }).status !== 202) continue;
      queue.push(times[i]);
      stock -= 1;
    }
    room = head < queue.length ? room + speedAt(change, t) * STEP : 0;
    for (; room >= 1 && head < queue.length; room -= 1) finish(t);
  }
  return { accepted: queue.length, sorry, sold, longest, left: STOCK - sold };
};
