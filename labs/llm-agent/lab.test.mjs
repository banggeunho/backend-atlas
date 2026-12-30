// 두 표를 다시 재고, 원고의 고리와 이어 하기를 되풀이·한도·꺼짐에서 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { jobs, T1, T2, walk } from './scenes.mjs';

const book = openChapter('llm/13-agent');

test('표: 멈추는 규칙', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 꺼질 때 든 걸음', () => assert.deepEqual(book.experimentRows(1), T2()));

test('그림: 걸음마다 읽는 토큰', () => {
  const card = book.chapter.sections.flatMap((one) => one.blocks).find((one) => one.card?.term.startsWith('걸음이 쌓일수록')).card;
  for (const { label, cells } of card.figure.diagram.rows) {
    const n = parseInt(label, 10);
    const now = 2000 + (n - 1) * 3000;
    const sum = Array.from({ length: n }, (_, i) => 2000 + i * 3000).reduce((a, b) => a + b);
    assert.deepEqual(cells.map((cell) => cell.text ?? cell), [now, sum].map((value) => value.toLocaleString('en-US')));
  }
});

test('원고의 코드: 모형과 같은 걸음에서 멈춘다', async () => {
  const { work } = await book.evaluate('한도와 되풀이를 보는 고리', {}, ['work']);
  for (const job of jobs().slice(0, 60)) {
    let ran = 0;
    let asked = 0;
    const ask = async () => {
      asked += 1;
      if (job.stuckAt !== null && asked >= job.stuckAt) return { tool: 'find', input: { same: true } };
      return asked === job.need ? { done: true, text: '보고서' } : { tool: 'find', input: { page: asked } };
    };
    const got = await work({ ask, full: () => true, run: async () => { ran += 1; return []; } }, { steps: 30, same: 3 });
    const told = walk(job, { most: 30, same: 3 });
    assert.equal(got.end === '끝남', told.done);
    assert.equal(asked, told.steps);
    assert.equal(got.log.length, ran);
  }
  const long = await work({ ask: async (log) => ({ tool: 'find', input: { page: log.length } }), run: async () => [] }, { steps: 7, same: 3 });
  assert.deepEqual([long.end, long.log.length], ['한도', 7]);
  const stuck = { ask: async () => ({ tool: 'find', input: 1 }), run: async () => [] };
  const again = await work(stuck, { steps: 30, same: 3 }, [{ tool: 'find', input: 1, result: [] }, { tool: 'find', input: 1, result: [] }]);
  assert.deepEqual([again.end, again.log.length], ['되풀이', 2], '꺼지기 전에 센 되풀이도 이어진다');
  const drafts = [{ done: true, cells: 3 }, { done: true, cells: 5, end: '모델이 정한 끝' }];
  const report = await work({ ask: async (log) => drafts[log.length], full: ({ cells }) => cells === 5 }, { steps: 7, same: 3 });
  assert.deepEqual([report.end, report.log.length], ['끝남', 1], '빈칸이 있으면 돌려보내고, 끝은 서버가 정한다');
});

test('원고의 코드: 꺼진 뒤 정한 일과 결과를 다시 만들지 않고, 겹치면 같은 이름표를 준다', async () => {
  const { step } = await book.evaluate('걸음을 적으며 가기', {}, ['step']);
  const rows = new Map();
  let failPut = null;
  const kept = { get: async (key) => rows.get(key), keep: async (key, value) => { if (key === failPut) { failPut = null; throw new Error('꺼짐'); } if (!rows.has(key)) rows.set(key, value); return rows.get(key); } };
  const asked = [];
  const ran = [];
  const does = { ask: async () => { asked.push(1); return { tool: 'mail', input: asked.length }; }, run: async (next, key) => { ran.push(key); return `보냄 ${next.input}`; } };
  failPut = 'j1:1:결과';
  await assert.rejects(step('j1', 1, kept, does), /꺼짐/);
  assert.deepEqual(await step('j1', 1, kept, does), { tool: 'mail', input: 1, result: '보냄 1' });
  assert.deepEqual(await step('j1', 1, kept, does), { tool: 'mail', input: 1, result: '보냄 1' });
  assert.equal(asked.length, 1);
  assert.deepEqual(ran, ['j1:1:결과', 'j1:1:결과']);
  const both = await Promise.all([step('j1', 2, kept, does), step('j1', 2, kept, does)]);
  assert.deepEqual(both[0], both[1], '두 일꾼이 겹쳐도 먼저 적힌 하나를 따른다');
  assert.equal(new Set(both.map(({ input }) => input)).size, 1);
});
