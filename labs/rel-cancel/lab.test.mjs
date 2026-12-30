// 원고의 코드를 실제 HTTP 서버와 PostgreSQL에서 돌려 표와 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { cardRows, textOf as text } from '../rel-common/cards.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('reliability/01-cancel');
const scene = (name) => lab.run('rel-cancel/scenes.mjs', name);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-rel-cancel' }); });
after(() => lab.stop());

test('표: 떠난 손님의 조회', async () => {
  const seen = Object.values(await scene('leaving'));
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen.map(({ after: left, finished }) => [`${left}개`, `${finished}개`]));
});

test('카드: 연결만 끊으면 간격을 정했을 때만 멈춘다', async () => {
  const seen = Object.values(await scene('cut'));
  assert.deepEqual(cardRows(book, '연결을 그냥 끊으면 안 될까'),
    seen.map(({ after: left, finished }) => [left ? '돌고 있음' : '멈춤', finished ? '예' : '아니요']));
});

test('원고의 코드: 취소한 뒤 다음 손님의 조회는 끊기지 않는다', async () => {
  assert.deepEqual(await scene('reuse'), ['stopped/ok']);
});

test('그림: 화면 하나의 시간을 앞에서부터 나눠 쓴다', async () => {
  const { makeBudget } = await book.evaluate('요청 하나의 시간을 나눠 쓰기', {}, ['makeBudget']);
  const leftFor = (used) => {
    let clock = 0;
    const budget = makeBudget(1000, () => clock);
    clock += used;
    return budget.take(300, 100);
  };
  const row = book.figureOf('1초짜리 화면에서 추천에 줄 시간이 남을까?').rows[2].cells.map(text);
  assert.deepEqual(row, [100 + 80, 550 + 280].map((used) => `${leftFor(used)}ms`));
});
