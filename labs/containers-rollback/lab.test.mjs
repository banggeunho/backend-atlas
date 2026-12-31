import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { countFailures, failureThreshold } from './breaker.mjs';
import { moveMissingCoupons, newCode, oldCode, openShop, readOldOrder, readWithoutDualWrite, rollBackCode, tableCouponsOf } from './coupons.mjs';
import { METHODS, alarmTimeline, extraTaskMinutes, impactOf, metricsPerMinute, missedCanary } from './impact.mjs';

describe('서킷 브레이커의 실패 횟수', () => {
  test('절반을 올림하고 3과 200 사이로 맞춘다', () => {
    const cases = [[1, 3], [4, 3], [10, 5], [25, 13], [400, 200], [800, 200]];
    cases.forEach(([desired, expected]) => assert.equal(failureThreshold(desired), expected));
  });
  const results = ['fail', 'fail', 'ok', 'fail', 'fail', 'ok'];
  test('기본값은 정상 태스크가 나오면 0으로 돌아가 기준에 닿지 않는다', () =>
    assert.deepEqual(countFailures(results, { threshold: 3 }), { counts: [1, 2, 0, 1, 2, 0], failedAt: -1 }));
  test('누적하면 네 번째 결과에서 기준에 닿는다', () =>
    assert.deepEqual(countFailures(results, { threshold: 3, reset: false }), { counts: [1, 2, 2, 3, 4, 4], failedAt: 3 }));
  test('헬스 체크를 통과하면 주문이 실패해도 세지 않는다', () =>
    assert.deepEqual(countFailures(['ok', 'ok', 'ok', 'ok'], { threshold: 3 }).counts, [0, 0, 0, 0]));
});

describe('배포 방식과 실패한 주문', () => {
  const failed = (name) => impactOf(METHODS[name]).failed;
  test('실패한 주문의 수', () =>
    assert.deepEqual(['manual', 'rolling', 'blueGreen', 'canary'].map(failed), [960, 150, 120, 12]));
  test('쿠폰 두 장으로 저장된 주문의 수', () =>
    assert.deepEqual(['manual', 'rolling', 'blueGreen', 'canary'].map((n) => impactOf(METHODS[n]).twoCoupons), [2880, 450, 360, 36]));
  test('경보는 5분에 울려 3분에 끝난 배포보다 2분 늦다', () =>
    assert.deepEqual(alarmTimeline(), { alarm: 5, finished: 3, late: 2 }));
  test('더 떠 있는 태스크 수 × 분', () =>
    assert.deepEqual(['rolling', 'blueGreen', 'canary'].map((n) => extraTaskMinutes(n)), [12, 52, 92]));
  test('카나리에서는 서비스 전체의 비율이 10분의 1로 보인다', () =>
    assert.deepEqual(metricsPerMinute(10), { newOrders: 60, failed: 3, serviceRate: 0.5, newGroupRate: 5 }));
  test('카나리 단계를 놓치는 경보로는 롤링만큼 실패한다', () =>
    assert.deepEqual(missedCanary(), { during: 30, after: 120, total: 150 }));
  test('하나씩 바꾸면 전체 비율이 1.25%씩 오른다', () =>
    assert.deepEqual([25, 50, 75, 100].map((s) => metricsPerMinute(s).serviceRate), [1.25, 2.5, 3.75, 5]));
});

describe('코드만 되돌린 뒤의 DB', () => {
  test('컬럼을 지웠으면 옛 코드는 주문을 받지도 읽지도 못한다', () => {
    const { newOrder, readTwoCoupons } = rollBackCode('move');
    assert.match(newOrder.error, /coupon_id/);
    assert.match(readTwoCoupons.error, /coupon_id/);
  });
  test('테이블만 더했으면 주문은 받지만 두 번째 쿠폰을 보지 못한다', () => {
    const { newOrder, readTwoCoupons, stored } = rollBackCode('add');
    assert.ok(newOrder.ok);
    assert.deepEqual(readTwoCoupons.value, ['WELCOME']);
    assert.deepEqual(stored, ['WELCOME', 'SPRING']);
  });
  test('새 코드가 옛 컬럼에 적지 않으면 옛 코드는 쿠폰을 하나도 보지 못한다', () =>
    assert.deepEqual(readWithoutDualWrite(), [null]));
  test('컬럼을 지우면 되돌리기 전에도 옛 태스크가 실패한다', () =>
    assert.throws(() => oldCode.order(openShop('move'), 2, ['WELCOME']), /coupon_id/));
  test('새 테이블만 읽으면 옛 버전이 저장한 쿠폰이 빠지고, 옛 컬럼도 읽으면 보인다', () =>
    assert.deepEqual(readOldOrder(), { tableOnly: [], withColumn: ['WELCOME'] }));
  test('옛 버전이 쿠폰 없이 저장한 주문은 빈 목록이다', () => {
    const db = openShop('add');
    oldCode.order(db, 2, [null]);
    assert.deepEqual(newCode.couponsOf(db, 2), []);
  });
  test('빠진 쿠폰을 옮기면 새 테이블만 읽어도 모두 보인다', () => {
    const db = openShop('add');
    oldCode.order(db, 2, ['WELCOME']);
    newCode.order(db, 3, ['WELCOME', 'SPRING']);
    moveMissingCoupons(db);
    moveMissingCoupons(db);
    assert.deepEqual([1, 2, 3].map((id) => tableCouponsOf(db, id)), [['WELCOME'], ['WELCOME'], ['WELCOME', 'SPRING']]);
  });
  test('새 코드는 두 스키마에서 모두 쿠폰 두 장을 저장한다', () =>
    ['add', 'move'].forEach((migration) => {
      const db = openShop(migration);
      newCode.order(db, 2, ['WELCOME', 'SPRING']);
      assert.equal(newCode.couponsOf(db, 2).length, 2);
    }));
});
