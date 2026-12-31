// 원고의 표를 그대로 다시 만들어 견준다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { makeEvening } from './evening.mjs';

const { percentile } = await openChapter('observability/05-percentiles').evaluate('줄 세워 p99 찾기', {}, ['percentile']);
const comma = (n) => Math.round(n).toLocaleString('en');

test('표: 전체로 묶으면 느린 요청이 묻힌다', () => {
  const [usual, tonight] = [makeEvening(false), makeEvening(true)];
  const orders = tonight.filter(({ order }) => order);
  const rows = [usual, tonight, orders, orders.filter(({ coupon }) => coupon === '쿠폰 3번')].map((list) => {
    const times = list.map(({ ms }) => ms);
    return [`${comma(times.length)}건`, `${comma(times.reduce((a, b) => a + b) / times.length)}ms`, `${comma(percentile(times, 0.99))}ms`];
  });
  assert.deepEqual(openChapter('observability/00-overview').experimentRows(0).map(([, ...rest]) => rest), rows);
  const slow = tonight.filter(({ ms }) => ms > 1000).length;
  assert.ok(slow > 100 && slow < 140, String(slow));
});

test('0장과 12장의 증상 지도가 같은 장을 가리킨다', async () => {
  const maps = await Promise.all(['00-overview', '12-diagnosis'].map(async (name) => {
    const { sections } = JSON.parse(await readFile(new URL(`../../content/observability/${name}.json`, import.meta.url), 'utf8'));
    return sections.flatMap(({ blocks }) => blocks).map(({ figure }) => figure).filter(Boolean)
      .find(({ answers }) => answers === '보이는 일마다 어느 장을 볼까?').diagram.rows;
  }));
  assert.equal(maps[0].length, 9);
  assert.deepEqual(maps[0], maps[1]);
});
