// 재고 3만 개를 기다리는 줄에서 차례로 맡긴다. 맡아 두는 시간을 바꾼다. 시각의 단위는 초다.
import { makeClock } from '../rel-common/clock.mjs';
import { exponential, seeded } from '../cap-common/random.mjs';

const [STOCK, PEOPLE, PATIENCE, HOUR] = [30_000, 600_000, 300, 3600];
const [LEAVES, TYPICAL, SPREAD] = [0.3, 60, 0.9];
// 결제까지 걸린 시간. 절반은 1분 안에 끝나고, 드물게 몇 분이 걸린다.
const normal = (random) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const payTime = (random) => TYPICAL * Math.exp(SPREAD * normal(random));

// more: 결제를 누른 때부터 한 번 늘려 주는 시간. 결제를 누른 뒤 끝날 때까지 20초가 걸린다.
export const event = ({ hold, more = 0 }) => {
  const random = seeded(101);
  const clock = makeClock();
  // 10시에 함께 줄을 섰고, 기다리다 떠나는 때가 저마다 다르다.
  const leaveAt = Float64Array.from({ length: PEOPLE }, () => exponential(random, PATIENCE));
  let [next, sold, late, lastSale, held] = [0, 0, 0, 0, 0];
  const sales = [];
  const nextWaiting = () => {
    while (next < PEOPLE && leaveAt[next] <= clock.now()) next += 1;
    return next < PEOPLE ? next++ : null;
  };
  const give = () => {
    if (nextWaiting() === null) return;
    held += 1;
    if (random() < LEAVES) return void clock.after(hold, back);
    const pays = payTime(random);
    const limit = pays - 20 <= hold ? Math.max(hold, more && pays - 20 + more) : hold;
    if (pays <= limit) return void clock.after(pays, () => { held -= 1; sold += 1; sales.push(clock.now()); });
    clock.after(limit, () => { late += 1; back(); });
  };
  const back = () => { held -= 1; give(); };
  for (let i = 0; i < STOCK; i += 1) give();
  clock.run(HOUR);
  lastSale = sales[Math.ceil(STOCK * 0.95) - 1];
  return { left: STOCK - sold, late, soldBy: lastSale, at10: sales.filter((at) => at <= 600).length };
};
