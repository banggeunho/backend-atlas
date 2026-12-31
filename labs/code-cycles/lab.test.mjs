// 표를 다시 얻고, 고친 두 서비스가 같은 답을 내는지, 까닭이 정말 순환인지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { boot, cycle, oneWay, T1 } from './scenes.mjs';

const book = openChapter('code-structure/03-cycles');
test('표: 네 방법과 두 모듈 방식', async () => assert.deepEqual(book.experimentRows(0), await T1()));

test('멈춘 까닭: 아직 만들지 않은 클래스와 undefined인 부품', async () => {
  assert.match((await boot(cycle(), 'module')).message, /before initialization/);
  assert.match((await boot(cycle(), 'commonjs')).message, /can't resolve dependencies.*undefined at runtime/s);
});

test('원고의 코드: 첫 구매 쿠폰은 처음에만 쓴다', async () => {
  const { up, result } = await boot(oneWay(), 'module', ({ orders }) => [orders.place('kim', 'WELCOME'), orders.place('kim', 'WELCOME'), orders.place('kim', 'SPRING'), orders.place('lee', 'WELCOME')]);
  assert.equal(up, true);
  assert.deepEqual(result, [true, false, true, true]);
});

test('원고의 말: 방향을 고쳐도 읽고 건네는 사이에 겹치면 둘 다 첫 구매로 보인다', async () => {
  const { result } = await boot(oneWay(), 'module', ({ coupons }) => {
    const used = new Set();
    const seen = [0, 1].map(() => ({ first: !used.has('kim') }));
    const allowed = seen.filter((buyer) => coupons.canUse('WELCOME', buyer));
    const kept = allowed.filter(() => !used.has('kim') && used.add('kim'));
    return [allowed.length, kept.length];
  });
  assert.deepEqual(result, [2, 1]);
});
