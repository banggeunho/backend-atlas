// 원고의 저장 규칙을 모형의 CDN에 넣고 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { pressAfterSoldOut, visit } from './model.mjs';

const book = openChapter('traffic/02-edge');
const { headersOf } = await book.evaluate('조각마다 저장 규칙 붙이기', { Headers }, ['headersOf']);
const comma = (n) => n.toLocaleString('en');
const ruleOf = (kind) => headersOf(kind, {}).get('cache-control');

test('표: 저장 규칙과 서버까지 온 요청', () => {
  const shared = ruleOf('shared');
  const onlyFresh = shared.replace(/, stale.*/, '');
  const seen = [{ rule: ruleOf('personal') }, { rule: onlyFresh, merge: false }, { rule: onlyFresh }, { rule: shared }, { rule: shared.replace('s-maxage=1', 's-maxage=10') }].map(visit);
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen.map(({ origin, waited }) => [`${comma(origin)}건`, `${comma(waited)}명`]));
});

test('곳마다 손님이 끊이지 않으면 서버의 일은 거의 늘지 않는다', () => {
  const [few, many] = [10_000, 20_000].map((rate) => visit({ rule: ruleOf('shared'), rate }).origin);
  assert.deepEqual([few, many], [1000, 1000]);
});

test('표: 저장하는 시간과 헛걸음', () => {
  assert.deepEqual(book.experimentRows(1).map(([, pressed]) => pressed), [0, 1, 3, 10, 30].map((ttl) => `${comma(pressAfterSoldOut({ ttl }))}명`));
});

test('원고의 코드: 모르는 조각과 쿠키를 심는 답은 저장하지 않는다', () => {
  assert.match(ruleOf('shared'), /^public, max-age=0, s-maxage=1, stale-while-revalidate=5$/);
  for (const kind of ['personal', 'coupon', 'constructor', undefined]) assert.equal(ruleOf(kind), 'private, no-store');
  assert.equal(ruleOf('live'), 'public, max-age=0, s-maxage=1');
  for (const name of ['set-cookie', 'Set-Cookie']) assert.equal(headersOf('shared', { [name]: 'sid=1' }).get('cache-control'), 'private, no-store');
});
