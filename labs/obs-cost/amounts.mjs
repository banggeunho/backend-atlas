// 하루의 요청에서 이름표의 조합을 세고, 요청 하나가 남기는 로그의 크기를 잰다.
import { randomUUID } from 'node:crypto';
import { pickOne, seeded } from '../collect-common/random.mjs';

const [SERVERS, ROUTES, VERSIONS, MEMBERS, DEPLOYS] = [10, 50, 8, 20_000, 60];
// 앞쪽 경로에 요청이 몰리고, 실패는 드물다.
const crowded = (random, count) => Math.floor(count * random() ** 3);
const statusOf = (roll) => [[0.95, 200], [0.98, 304], [0.992, 404], [0.998, 400]].find(([limit]) => roll < limit)?.[1] ?? 500;

export const makeDay = (count, seed = 3) => {
  const random = seeded(seed);
  return Array.from({ length: count }, () => ({
    route: `r${crowded(random, ROUTES)}`, status: statusOf(random()), server: `s${pickOne(random, SERVERS)}`,
    version: `v${crowded(random, VERSIONS)}`, member: `m${crowded(random, MEMBERS)}`,
  }));
};
// 배포할 때마다 서버 이름이 바뀐다. 한 달에 60번 배포하면 이름도 60벌이다.
export const makeMonth = (count, seed = 4) => {
  const random = seeded(seed);
  return makeDay(count, seed).map((one) => ({ ...one, server: `${one.server}-${pickOne(random, DEPLOYS)}` }));
};

const id = randomUUID().replaceAll('-', '');
const base = { time: '2026-12-30T11:03:11.204Z', level: 'info', service: 'order-api', traceId: id };
const line = (fields) => `${JSON.stringify({ ...base, ...fields })}\n`;
const summary = line({ event: 'request.done', route: '/orders/:id', status: 200, ms: 184, orderId: 4127, memberId: 88213, dbCalls: 7, dbMs: 61, couponMs: 32, poolWaitMs: 0, appVersion: '4.2.1', version: 'a81f03c' });
const query = (i) => line({ event: 'db.query', sql: 'SELECT id, name, price, stock, updated_at FROM product WHERE id = $1', params: [1000 + i], ms: 8, rows: 1 });
const outside = (event) => line({ event, url: 'https://coupon.internal/v1/members/88213/coupons', ms: 32, status: 200 });
const product = (i) => ({ id: 1000 + i, name: '스테인리스 보온병 500ml', price: 23900, count: 1, options: ['흰색', '각인 없음'] });
const body = JSON.stringify({ orderId: 4127, items: Array.from({ length: 8 }, (_, i) => product(i)) });
const detailed = [line({ event: 'request.start', route: '/orders/:id' }), outside('coupon.start'), outside('coupon.done'), ...Array.from({ length: 7 }, (_, i) => query(i)), summary].join('');
export const LOGS = { summary, detailed, bodies: detailed + line({ event: 'response.body', body }) + line({ event: 'coupon.body', body }) };
