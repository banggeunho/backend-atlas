// 두 표를 다시 셈하고, 원고의 값 계산과 예산 코드를 같은 요청으로 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { ASK, PRICE, T1, T2, won } from './scenes.mjs';

const book = openChapter('llm/09-cost');

test('표: 질문 하나의 값', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 예산을 막는 방법', () => assert.deepEqual(book.experimentRows(1), T2()));

test('원고의 코드: 표와 같은 값', async () => {
  const { costOf, mostOf } = await book.evaluate('질문 하나의 값', {}, ['costOf', 'mostOf']);
  const kept = ASK.fixed * 0.9;
  const used = { input: ASK.fixed + ASK.changing - kept, kept, output: ASK.output };
  assert.ok(Math.abs(costOf(used, PRICE) - won(ASK, { kept: 0.9 })) < 1e-9);
  assert.equal(mostOf(8000, 500, PRICE), won(ASK));
});

test('원고의 코드: 함께 몰려도 예산을 넘지 않고, 두 번 정산해도 한 번만 더한다', async () => {
  const { budget } = await book.evaluate('잡아 두고 바꾸기', {}, ['budget']);
  const random = seeded(2);
  const day = budget(10000);
  const running = [];
  for (let id = 0; id < 5000; id += 1) {
    if (day.hold(id, 200)) running.push(id);
    assert.ok(day.sum() <= 10000);
    if (running.length > 30) { const done = running.shift(); const real = 40 + random() * 120; day.settle(done, real); }
  }
  running.forEach((id) => day.settle(id, 100));
  const before = day.sum();
  day.settle(running[0], 100);
  assert.equal(day.sum(), before);
  assert.ok(before <= 10000 && before > 9000 - 30 * 100);
});

test('원고의 코드: 같은 이름표로는 한 번만 부르게 한다', async () => {
  const { budget } = await book.evaluate('잡아 두고 바꾸기', {}, ['budget']);
  const day = budget(200);
  assert.equal(day.hold('a', 100), true);
  assert.equal(day.hold('a', 100), false);
  assert.equal(day.sum(), 100);
  assert.equal(day.hold('b', 100), true);
  assert.equal(day.hold('c', 1), false);
});

test('그림: 다시 쓴 비율과 앞부분의 값', () => {
  const card = book.chapter.sections.flatMap((one) => one.blocks).find((one) => one.card?.term.startsWith('다시 썼는지')).card;
  for (const { label, cells } of card.figure.diagram.rows) {
    const value = won({ fixed: ASK.fixed, changing: 0, output: 0 }, { kept: parseFloat(label) / 100 });
    assert.equal(cells[0].text ?? cells[0], `${value.toFixed(1)}원`);
  }
});
