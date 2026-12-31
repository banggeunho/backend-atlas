// 가게의 수수료율을 큰 서버(ordering)에서 정산 서비스(settlement)로 넘긴다. 두 스키마를 두 DB로 삼는다.
import { arrivals, exponential, pickOne, seeded } from '../cap-common/random.mjs';

export const SETUP = `
CREATE SCHEMA ordering; CREATE SCHEMA settlement;
CREATE TABLE ordering.shops (id int PRIMARY KEY, rate int NOT NULL, ver int NOT NULL);
CREATE TABLE settlement.shops (LIKE ordering.shops INCLUDING ALL);
CREATE ROLE ordering; CREATE ROLE settlement; CREATE ROLE settlement_sync;
GRANT USAGE ON SCHEMA ordering TO ordering; GRANT USAGE ON SCHEMA settlement TO settlement, settlement_sync;
GRANT SELECT, INSERT, UPDATE ON settlement.shops TO settlement_sync;
CREATE TABLE ordering.owned (id int PRIMARY KEY, rate int NOT NULL, owner text NOT NULL);
INSERT INTO ordering.owned VALUES (1, 0, 'ordering');`;
const SHOPS = 200;
export const FILL = `TRUNCATE ordering.shops, settlement.shops;
INSERT INTO ordering.shops SELECT i, 0, 0 FROM generate_series(1, ${SHOPS}) i;
INSERT INTO settlement.shops SELECT * FROM ordering.shops;
GRANT SELECT, INSERT, UPDATE, DELETE ON ordering.shops TO ordering; GRANT SELECT ON settlement.shops TO settlement;
REVOKE INSERT, UPDATE ON settlement.shops FROM settlement;`;

// 100초 동안 1,000번쯤 바꾸고, 열에 하나는 0.1초 뒤에 다른 사람이 같은 가게를 또 바꾼다
const changes = (random, perSecond, seconds, shops = SHOPS) => arrivals(random, perSecond, seconds).map((at, i) => ({ at, value: i + 1, shop: 1 + pickOne(random, shops) }));
const busy = (random) => changes(random, 10, 100)
  .flatMap((one) => (random() < 0.1 ? [one, { ...one, at: one.at + 0.1 }] : [one]))
  .sort((a, b) => a.at - b.at)
  .map((one, i) => ({ ...one, value: i + 1 }));
// 두 번째 DB에는 평균 0.2초 뒤에 쓴다
export const twice = ({ crash = 0 }) => {
  const random = seeded(11);
  return busy(random).flatMap(({ at, ...one }) => {
    const first = { at, to: 'ordering', ...one };
    const second = { at: at + exponential(random, 0.2), to: 'settlement', ...one };
    return random() < crash ? [first] : [first, second];
  }).sort((a, b) => a.at - b.at);
};
// 주인에게만 쓰고 이벤트가 따라간다. shuffled면 뒤바뀌고 열에 하나는 두 번 온다
export const follow = ({ shuffled }) => {
  const random = seeded(11);
  const writes = busy(random);
  const late = () => (shuffled ? exponential(random, 20) : 1);
  return writes.flatMap(({ at, ...one }) => [
    { at, kind: 'write', ...one },
    { at: at + late(), kind: 'event', ...one },
    ...(shuffled && random() < 0.1 ? [{ at: at + late(), kind: 'event', ...one }] : []),
  ]).sort((a, b) => a.at - b.at);
};
// 가게 20곳을 1초에 열 번쯤 바꾸는 동안 주인을 넘긴다. 서버 열두 대는 60초부터 4초에 걸쳐 새 설정을 읽는다
export const handover = () => {
  const random = seeded(21);
  const turns = Array.from({ length: 12 }, () => 60 + random() * 4);
  return changes(random, 10, 90, 20).map((one) => ({ ...one, side: one.at < turns[pickOne(random, 12)] ? 'ordering' : 'settlement' }));
};
export const LAG = 5; // 따라 적기가 늦는 초
