// 겹친 두 요청의 버그를 우연에 맡길 때와 순서를 정할 때, 재시도를 진짜 시계와 가짜 시계로 볼 때를 견준다.
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/10-flaky');
export const { gate } = await book.evaluate('멈춤 자리로 순서 정하기', {}, ['gate']).catch(() => ({}));

// 읽고, 셈하고, 쓰는 재고. broken이면 읽은 뒤의 변화를 모른다.
export const makeStock = (io, broken = true) => {
  const row = { left: 10 };
  return {
    row,
    take: async (who) => {
      if (!broken) { row.left -= 1; return; }
      const { left } = row;
      await io(who);
      row.left = left - 1;
    },
  };
};
// 가상의 시계로 기다림을 순서대로 푼다. 도착과 걸리는 시간은 씨앗에서 나온다.
export async function byLuck(runs, gap) {
  const random = seeded(7);
  let caught = 0;
  for (let i = 0; i < runs; i += 1) {
    mock.timers.enable({ apis: ['setTimeout'] });
    const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
    const stock = makeStock(() => wait(1 + random() * 4));
    const both = Promise.all(['a', 'b'].map(async (who) => { await wait(1 + random() * gap); await stock.take(who); }));
    for (let ms = 0; ms < (gap + 6) * 10; ms += 1) { mock.timers.tick(0.1); await null; await null; await null; }
    await both;
    mock.timers.reset();
    if (stock.row.left !== 8) caught += 1;
  }
  return caught;
}
export async function byGate(runs, broken = true) {
  let caught = 0;
  for (let i = 0; i < runs; i += 1) {
    const g = gate();
    const stock = makeStock(async (who) => { if (who === 'a') await g.stop(); }, broken);
    const first = stock.take('a');
    if (broken) await g.reached;
    await stock.take('b');
    g.open();
    await first;
    if (stock.row.left !== 8) caught += 1;
  }
  return caught;
}
export const T1 = async () => [
  ['거의 같은 때 부름', `200번 중 ${await byLuck(200, 3)}번`],
  ['조금 떨어져 부름', `200번 중 ${await byLuck(200, 40)}번`],
  ['순서를 정해 부름', `200번 중 ${await byGate(200)}번`],
];

// 원고의 테스트를 그대로 돌린다. 몇 개가 돌았는지도 준다.
export async function runTests(title, scope) {
  const works = [];
  await book.evaluate(title, { assert, ...scope, test: (name, work) => works.push(work) }, []);
  for (const work of works) await work();
  return works.length;
}
export const { retry } = await book.evaluate('기다렸다 다시 부르기', {}, ['retry']).catch(() => ({}));
