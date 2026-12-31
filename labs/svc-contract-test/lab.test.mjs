// 표를 다시 얻고, 계약 테스트가 잡는 것과 못 잡는 것을 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { broken, CHANGES, CONSUMERS, hurt, needs, NOW, T1, T2 } from './scenes.mjs';

const book = openChapter('service-evolution/09-contract-test');
test('표: 바꾼 것마다 알려 주는 테스트', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 배포해도 되는지', () => assert.deepEqual(book.experimentRows(1), T2()));
test('지금의 응답은 모든 계약을 지킨다', () => assert.deepEqual(Object.values(needs).flatMap((need) => broken(need, NOW)), []));
test('계약 테스트는 뜻이 바뀐 것을 모른다', () => {
  const response = CHANGES['amount에서 세금을 뺌'](NOW);
  assert.deepEqual(hurt(response), ['정산']);
  assert.deepEqual(broken(needs['정산'], response), []);
});
test('계약의 칸만 담아 받는 쪽을 돌리면 빠뜨린 칸이 드러난다', () => {
  const only = { amount: NOW.amount };
  assert.equal(CONSUMERS['정산'](only), CONSUMERS['정산'](NOW));
  const readsMore = (o) => o.amount - o.discount;
  assert.ok(Number.isNaN(readsMore(only)));
});
