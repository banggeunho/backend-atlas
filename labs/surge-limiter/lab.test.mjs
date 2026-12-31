// 원고의 코드를 모형에 끼워 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { fixed, minute, mostWithin, passed, presses, sliding } from './model.mjs';

const book = openChapter('traffic/07-limiter');
const { makeBucket } = await book.evaluate('표가 차는 통으로 세기', {}, ['makeBucket']);
const narrow = () => makeBucket({ burst: 5, perSec: 0.5 });
const wide = () => makeBucket({ burst: 500, perSec: 50 });
const comma = (n) => n.toLocaleString('en');
const rowsOf = (index) => book.experimentRows(index).map((row) => row.slice(1));

test('표: 세는 방법과 통과한 수', () => {
  const ways = [fixed, sliding, () => sliding({ countBlocked: true }), narrow];
  const rows = ways.map((make) => Object.values(presses).map((times) => `${passed(make(), times).length}번`));
  assert.deepEqual(rowsOf(0), rows);
  assert.equal(mostWithin(passed(fixed(), presses.edge), 1), 10);
  assert.equal(mostWithin(passed(narrow(), presses.steady), 10), 9);
});

test('표: 무엇마다 세느냐에 따라 막힌 손님과 통과한 프로그램', () => {
  const by = (take, key) => (one) => take(one[key], one.at) === 0;
  const [user, address] = [by(narrow(), 'user'), by(wide(), 'address')];
  const ways = [() => true, by(narrow(), 'address'), by(narrow(), 'user'), (one) => user(one) && address(one)];
  const rows = ways.map(minute).map(({ shut, one, many }) => [`${shut}명`, `${comma(one)}번`, `${comma(many)}번`]);
  assert.deepEqual(rowsOf(1), rows);
});

test('원고의 코드: 막히면 표가 찰 때까지의 시간을 알려 주고, 그때는 통과한다', () => {
  const take = narrow();
  assert.deepEqual(Array.from({ length: 6 }, () => take('가', 0)), [0, 0, 0, 0, 0, 2]);
  assert.equal(take('나', 0), 0);
  assert.equal(take('가', 1), 1);
  assert.equal(take('가', 2), 0);
});

test('원고의 코드: 받아 둔 주문은 한도와 관계없이 답하고, 내용이 다르면 거절한다', async () => {
  const { early } = await book.evaluate('받아 둔 주문부터 보고 한도를 세기', {}, ['early']);
  const orders = new Map([['가:K1', { sum: 'a', body: '주문 77' }], ['가:K3', { sum: 'c', url: '/orders/K3' }]]);
  const tools = { find: async ({ user, orderKey }) => orders.get(`${user}:${orderKey}`), take: narrow() };
  const ask = (user, orderKey, sum) => early({ user, orderKey, sum }, 0.5, tools);
  for (let i = 0; i < 5; i += 1) assert.equal(await ask('가', 'K2', 'b'), null);
  assert.deepEqual(await ask('가', 'K2', 'b'), { status: 429, headers: { 'Retry-After': '2' } });
  assert.deepEqual(await ask('가', 'K1', 'a'), { status: 200, body: '주문 77' });
  assert.deepEqual(await ask('가', 'K1', 'z'), { status: 422 });
  assert.deepEqual(await ask('가', 'K3', 'c'), { status: 202, headers: { Location: '/orders/K3' } });
  assert.equal(await ask('나', 'K1', 'a'), null);
});
