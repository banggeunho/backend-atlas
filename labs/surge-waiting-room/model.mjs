// 대기실 앞에는 늘 기다리는 손님이 있다. 문이 1초마다 몇 명을 들일지만 바꾼다. 시각의 단위는 초다.
import { exponential, seeded } from '../cap-common/random.mjs';
import { makeClock } from '../rel-common/clock.mjs';

const [STEPS, THINK, COST, PATIENCE, STOCK, UNTIL] = [5, 6, 1 / 2000, 10, 30_000, 900];
const SLOW = [30, 90];

const makeServer = (clock, slow) => {
  let freeAt = 0;
  return () => {
    const now = clock.now();
    const cost = slow && now >= SLOW[0] && now < SLOW[1] ? COST * 2 : COST;
    freeAt = Math.max(now, freeAt) + cost;
    return freeAt - now;
  };
};
// quiet: 다른 까닭으로 떠나지 않을 때 단계마다 quiet / 4의 확률로 말없이 떠난다. 다 팔린 뒤의 거절은 넣지 않았다
export const open = (makeDoor, { slots = Infinity, perSec = Infinity, idle = Infinity, slow = false, quiet = 0 }) => {
  const clock = makeClock();
  const [think, leave] = [seeded(51), seeded(52)];
  const server = makeServer(clock, slow);
  const door = makeDoor({ slots, perSec, idle });
  const seen = { sold: 0, soldOutAt: null, tired: 0, kicked: 0, most: 0, worst: 0, inside: {} };
  let next = 0;
  const line = [];
  const inside = new Set();
  const out = (id) => { inside.delete(id); door.leave(id); };
  const buy = (id) => {
    out(id);
    seen.sold += 1;
    if (seen.sold === STOCK) seen.soldOutAt = clock.now();
  };
  const ask = (id, step) => {
    if (!door.seen(id, clock.now())) { seen.kicked += 1; inside.delete(id); return; }
    const wait = server();
    seen.worst = Math.max(seen.worst, Math.min(wait, PATIENCE));
    if (wait > PATIENCE) { clock.after(PATIENCE, () => { seen.tired += 1; out(id); }); return; }
    clock.after(wait, () => (step === STEPS ? buy(id) : rest(id, step)));
  };
  const rest = (id, step) => {
    if (leave() < quiet / (STEPS - 1)) { inside.delete(id); return; }
    clock.after(exponential(think, THINK * STEPS / (STEPS - 1)), () => ask(id, step + 1));
  };
  const tick = () => {
    if (seen.sold >= STOCK) return;
    // 밖에는 늘 기다리는 손님이 있다
    while (line.length < Math.min(slots, perSec)) line.push(next += 1);
    door.admit(line, clock.now()).forEach((id) => { inside.add(id); ask(id, 1); });
    seen.most = Math.max(seen.most, inside.size);
    clock.after(1, tick);
  };
  [30, 60, 90, 120].forEach((at) => clock.at(at + 0.5, () => { seen.inside[at] = inside.size; }));
  tick();
  clock.run(UNTIL);
  return seen;
};
