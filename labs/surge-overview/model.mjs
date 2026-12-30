// 60만 명이 3만 개를 두고 한꺼번에 온다. 서버만 늘릴 때와 앞에서 돌려보낼 때를 견준다. 시각의 단위는 초다.
import { exponential, percentile, seeded } from '../cap-common/random.mjs';

const [PEOPLE, STOCK, SPREAD, PATIENCE] = [600_000, 30_000, 15, 10];
const [SELL, REFUSE] = [1 / 400, 1 / 2000];

// servers: 1초에 화면과 주문을 받아 내는 수. gate: 재고만큼만 들이고 나머지에게 바로 답한다.
export const morning = ({ servers = 4_000, gate = false }) => {
  const random = seeded(141);
  const times = Float64Array.from({ length: PEOPLE }, () => exponential(random, SPREAD)).sort();
  let [server, db, stock, passed, inTime, gone] = [0, 0, STOCK, 0, 0, 0];
  let outside = 0; // 대기실에서 가장 오래 기다린 시간
  const answers = [];
  for (const at of times) {
    if (gate && passed >= STOCK) { answers.push(0); inTime += 1; continue; }
    passed += 1;
    // 문을 지난 손님은 차례가 될 때까지 대기실에서 남은 시간을 보며 기다리고, 떠나지 않는다고 본다.
    const starts = gate ? Math.max(at, db) : at;
    outside = Math.max(outside, starts - at);
    server = Math.max(server, starts) + 1 / servers;
    const sells = stock > 0;
    db = Math.max(db, server) + (sells ? SELL : REFUSE);
    const waited = db - starts;
    if (sells) stock -= 1;
    if (sells && waited > PATIENCE) gone += 1;
    // 답을 들은 때는 대기실에서 기다린 시간까지 넣어 잰다.
    inTime += Number(db - at <= PATIENCE);
    answers.push(db - at);
  }
  return { inTime, gone, outside, last: percentile(answers, 99) };
};
