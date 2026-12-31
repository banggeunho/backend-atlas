// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { arrivals, makeRequests, score, SERVER_COUNT } from './traffic.mjs';

const book = openChapter('observability/08-sampling');
const { drawn, shouldKeep } = await book.evaluate('번호로 정하고 표시를 따르기', {}, ['drawn', 'shouldKeep']);
const { decide } = await book.evaluate('끝난 뒤의 규칙', { drawn }, ['decide']);
const percent = (value, digits) => `${(value * 100).toFixed(digits)}%`;
const all = (keep, weight) => ({ servers: keep ? SERVER_COUNT : 0, weight });

test('표: 고르는 방법마다 남는 실패와 실패율', () => {
  const requests = makeRequests(100_000);
  assert.deepEqual([requests.filter(({ failed }) => failed).length, requests.filter(({ ms }) => ms > 1000).length], [98, 935]);
  const ways = [
    () => all(true, 1),
    ({ dice }) => ({ servers: dice.filter((one) => one < 0.01).length, weight: 100 }),
    ({ traceId }) => all(shouldKeep(traceId, undefined, 0.01), 100),
    ({ traceId, failed, ms }) => { const { keep, weight } = decide({ traceId, spans: [{ parentId: null, failed, ms }] }); return all(keep, weight); },
  ];
  const rows = ways.map((way) => score(requests, way)).map(({ spans, failed, rate, weighted }, i) => [percent(spans, i ? 1 : 0), `${failed}건`, percent(rate, 3), percent(weighted, 3)]);
  assert.deepEqual(book.experimentRows(0).map(([, ...rest]) => rest), rows);
});

test('표: 기다리는 시간마다 온전히 온 추적', () => {
  const times = arrivals(1000);
  const rows = [5, 30, 120].map((limit) => [`${limit}초`, `${times.filter((one) => one <= limit).length}개`, `${(4000 * limit) / 10_000}만 개`]);
  assert.deepEqual(book.experimentRows(1), rows);
});

test('앞 서버의 표시를 따르고, 1%에 뽑힌 것은 10%에도 뽑힌다', () => {
  const ids = makeRequests(5000, 3).map(({ traceId }) => traceId);
  assert.ok(ids.filter((id) => drawn(id, 0.01)).every((id) => drawn(id, 0.1)));
  assert.equal(shouldKeep(ids[0], { sampled: true }, 0), true);
  assert.equal(shouldKeep(ids[0], { sampled: false }, 1), false);
});

test('맨 바깥 구간이 없거나 안쪽이 실패한 추적은 남긴다', () => {
  const traceId = 'f'.repeat(32);
  assert.equal(decide({ traceId, spans: [{ parentId: 1, failed: false, ms: 3 }] }).keep, true);
  assert.equal(decide({ traceId, spans: [{ parentId: null, failed: false, ms: 90 }, { parentId: 1, failed: true, ms: 3 }] }).keep, true);
  assert.equal(decide({ traceId, spans: [{ parentId: null, failed: false, ms: 90 }] }).keep, false);
});
