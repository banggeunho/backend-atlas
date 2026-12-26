import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULTS, readAssumptions } from './assumptions.mjs';
import { countryHitRatio, estimateWhole, firstResponse, hitRatio, serversPerZone } from './estimate.mjs';
import { createRandom } from './random.mjs';
import { simulate } from './simulate.mjs';

test('저장된 동안 9건이 더 오면 히트율은 90%다', () => {
  assert.equal(hitRatio(0.15, 60), 0.9);
});

test('같은 요청을 여러 캐시가 나눠 받으면 히트율이 떨어진다', () => {
  assert.ok(countryHitRatio(20, 3, 60) < countryHitRatio(20, 1, 60));
});

test('히트면 서울까지의 거리가 첫 응답에 들어가지 않는다', () => {
  assert.equal(firstResponse(1, 180), 60);
  assert.equal(firstResponse(0, 180), 300);
});

test('영역 하나가 멈춰도 남은 서버로 처리한다', () => {
  assert.equal(serversPerZone(300, { perServer: 50, zones: 3 }), 3);
  assert.equal(serversPerZone(301, { perServer: 50, zones: 3 }), 4);
});

test('결제가 느려지면 영역 하나가 멈췄을 때 남은 서버의 연결이 늘어난다', () => {
  assert.equal(estimateWhole({ ...DEFAULTS, ttl: 600 }).reusedPerServer, 5);
  assert.equal(estimateWhole({ ...DEFAULTS, ttl: 600, payTime: 15 }).reusedPerServer, 45);
});

test('무료 1,000개를 넘는 무효화만 요금에 들어간다', () => {
  assert.equal(estimateWhole({ ...DEFAULTS, prices: 30 }).pathCost, 0);
  assert.equal(estimateWhole({ ...DEFAULTS, prices: 100 }).pathCost, 10);
});

test('가정은 이름으로 바꾸고 모르는 이름이나 0은 거절한다', () => {
  assert.equal(readAssumptions(['ttl=600']).ttl, 600);
  assert.throws(() => readAssumptions(['tll=600']), /tll/);
  assert.throws(() => readAssumptions(['ttl=0']), /ttl/);
  assert.throws(() => readAssumptions(['toString=1']), /toString/);
  assert.throws(() => readAssumptions(['ttl=60=9']), /ttl/);
});

test('영역은 둘 이상의 정수만 받는다', () => {
  assert.equal(readAssumptions(['zones=2']).zones, 2);
  assert.throws(() => readAssumptions(['zones=1']), /zones/);
  assert.throws(() => readAssumptions(['zones=2.5']), /zones/);
});

test('세 나라의 본문이 같으면 해외의 미스가 한국이 저장한 화면을 쓴다', () => {
  const run = (shared) => simulate({ requests: DEFAULTS, ttl: 600, shield: true, shared, seconds: 600, warmup: 1_200, next: createRandom(7) });
  assert.ok(run(true).jp.origin < run(false).jp.origin / 2);
});

test('가상 시간 실험의 히트율이 식과 1%포인트 안에서 같다', () => {
  const run = simulate({ requests: DEFAULTS, ttl: 60, seconds: 1_800, warmup: 120, next: createRandom(7) });
  assert.ok(Math.abs(run.kr.hits / run.kr.total - countryHitRatio(DEFAULTS.kr, 1, 60)) < 0.01);
});
