// 컨테이너 없이 돈다. 순서를 정하는 부분만 보고, 캐시 서버와 잇는 openLane은 9~11장의 실습이 시험한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createShuffle } from './shuffle.mjs';

// 이름마다 세 걸음을 걷는 요청 셋. 걸은 차례를 돌려준다.
const orderOf = async (seed) => {
  const { turn, run } = createShuffle(seed);
  const order = [];
  const walk = (name) => async () => {
    for (const step of [1, 2, 3]) {
      await turn();
      order.push(`${name}${step}`);
    }
    return name;
  };
  const results = await run(['a', 'b', 'c'].map(walk));
  return { order, results };
};

test('시드가 같으면 순서도 같다', async () => {
  assert.deepEqual(await orderOf(7), await orderOf(7));
});

test('시드를 바꾸면 여러 순서가 나온다', async () => {
  const orders = new Set();
  for (let seed = 1; seed <= 50; seed += 1) orders.add((await orderOf(seed)).order.join());
  assert.ok(orders.size > 40, `${orders.size}가지`);
});

test('요청 하나의 걸음은 순서를 지키고, 모두 끝난 뒤 결과를 돌려준다', async () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const { order, results } = await orderOf(seed);
    assert.deepEqual(results, ['a', 'b', 'c']);
    assert.equal(order.length, 9);
    for (const name of results) assert.deepEqual(order.filter((step) => step.startsWith(name)), [1, 2, 3].map((step) => `${name}${step}`));
  }
});

test('요청 하나가 실패해도 나머지를 끝내고 그 오류를 던진다', async () => {
  const { turn, run } = createShuffle(1);
  let finished = 0;
  const work = async () => { await turn(); await turn(); finished += 1; };
  const broken = async () => { await turn(); throw new Error('실패'); };
  await assert.rejects(run([work, broken, work]), /실패/);
  assert.equal(finished, 2);
});
