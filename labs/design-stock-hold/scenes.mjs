// 한정 상품 100개를 잡아 두는 시간을 바꾸며 판매를 흉내 낸다. 결제에 걸리는 시간과 그만두는 비율은 정한 값이다.
import { seeded } from '../flow-common/events.mjs';
import { withSource } from '../flow-common/pg.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/04-stock-hold');
const [STOCK, SHOPPERS, PER_MINUTE] = [100, 1_200, 12];
/** 손님마다: 오는 때, 결제가 끝나는 데 걸리는 분, 그만두는지 */
const shoppers = () => {
  const random = seeded(8);
  return Array.from({ length: SHOPPERS }, (_, id) => {
    const quits = random() < 0.35;
    const slow = random() < 0.06;
    return { id, at: id / PER_MINUTE, takes: quits ? Infinity : slow ? 6 + random() * 14 : 0.5 + random() * 3 };
  });
};
const sell = (hold) => {
  const line = shoppers().flatMap((one) => [{ kind: 'come', time: one.at, one }, { kind: 'pay', time: one.at + one.takes, one }, { kind: 'free', time: one.at + hold, one }])
    .filter(({ time }) => Number.isFinite(time)).sort((a, b) => a.time - b.time);
  const held = new Set();
  const seen = { sold: 0, late: 0, turned: 0, until: 0 };
  let left = STOCK;
  const on = {
    come: (one) => { if (left > 0) { left -= 1; held.add(one.id); one.got = true; } else if (seen.sold < STOCK) seen.turned += 1; },
    pay: (one, time) => { if (!one.got) return; if (held.delete(one.id)) { seen.sold += 1; if (seen.sold === STOCK) seen.until = time; } else seen.late += 1; },
    free: (one) => { if (held.delete(one.id)) left += 1; },
  };
  for (const { kind, one, time } of line) on[kind](one, time);
  return seen;
};
export const T1 = async () => [['2분', 2], ['5분', 5], ['10분', 10], ['30분', 30]].map(([name, hold]) => {
  const { sold, late, turned, until } = sell(hold);
  return [name, `${late}건`, `${turned}명`, sold === STOCK ? `${Math.round(until)}분 뒤` : `${sold}개만 팔림`];
});
/** 늦은 승인이 왔을 때 원고의 SQL이 남은 재고만큼만 되살리는지 센다 */
export const revive = () => withSource(async (db) => {
  db.run(`CREATE TABLE stock (product_id int PRIMARY KEY, available int NOT NULL CHECK (available >= 0));
CREATE TABLE hold (order_id int PRIMARY KEY, product_id int NOT NULL, state text NOT NULL);
INSERT INTO stock VALUES (1, 2);
INSERT INTO hold SELECT g, 1, 'expired' FROM generate_series(1, 5) AS g`);
  const sql = book.codeOf('늦은 승인이 오면 다시 잡아 보기');
  await Promise.all([1, 2, 3, 4, 5].map((id) => db.later([sql.replaceAll('$1', id).replace(/;\s*$/, '')])));
  const [available] = db.one('SELECT available FROM stock');
  const [paid] = db.one("SELECT count(*) FROM hold WHERE state = 'paid'");
  return { available: Number(available), paid: Number(paid) };
});
