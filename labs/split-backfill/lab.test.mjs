// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('data-split/08-backfill');
const text = (cell) => cell.text ?? cell;
const comma = (n) => n.toLocaleString('en-US');
const scene = (name) => lab.run('split-backfill/scenes.mjs', name);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-split-fill' }); });
after(() => lab.stop());

test('표: 번호만 보고 쓰면 방금 고친 값을 덮는다', async () => {
  const { early, found, mended, coarse, ...seen } = await scene('race');
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), Object.values(seen).map(({ kg, g }) => [`${kg}kg`, `${comma(g)}g`]));
  assert.deepEqual([early, found], [{ kg: 3, g: 2000 }, { empty: 0, wrong: 1 }], '옛 코드가 남아 있으면 채운 뒤에 어긋나고, 세는 조회가 찾아낸다');
  assert.deepEqual(mended, { kg: 3, g: 3000 }, '처음부터 다시 훑으면 어긋난 것도 고친다');
  assert.deepEqual(coarse, { kg: 2, g: 2000, empty: 0, wrong: 0 }, '같은 kg 안의 수정은 덮고, 세는 조회도 모른다');
});

test('그림: 나눠 채우면 파일이 거의 커지지 않는다', async () => {
  const seen = Object.values(await scene('cost'));
  book.figureOf('20만 행을 채우면 무엇이 남을까?').rows.forEach(({ cells }, i) => {
    assert.equal(text(cells[0]), `${seen[i].grown.toFixed(1)}배`);
    assert.ok(Math.abs(parseFloat(cells[1]) - seen[i].walMB) < 6, `WAL ${seen[i].walMB}MB`);
  });
});

test('표: 끊겨도, 둘이 함께 돌아도 자리와 채운 행이 같다', async () => {
  const { cut, after: done, check } = await scene('resume');
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)), [cut, done].map(({ at, filled }) => [`${at}번`, `${comma(filled)}행`]));
  assert.deepEqual(check, { empty: 0, wrong: 0 });
});

test('본문: 초당 5,000건이면 5억 건에 걸리는 시간', () => {
  assert.equal(Math.round(5e8 / 5000 / 3600), 28);
});
