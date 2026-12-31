// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('data-split/02-partitioning');
const text = (cell) => cell.text ?? cell;
const near = (value, want, ratio) => assert.ok(Math.abs(value - want) <= want * ratio, `${value}은 ${want}과 다름`);
const scene = (name) => lab.run('split-partitioning/scenes.mjs', name);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-split-part' }); });
after(() => lab.stop());

test('표: 떼어 내면 WAL이 거의 없고 디스크가 돌아온다', async () => {
  const seen = await scene('remove');
  const [rows, wal, disk] = book.experimentRows(0);
  assert.deepEqual([seen.delete.rows, seen.detach.rows, rows[1], rows[2]], [200_000, 200_000, '20만 건', '20만 건']);
  near(seen.delete.walKB, parseFloat(wal[1]) * 1000, 0.2);
  assert.ok(seen.detach.walKB < 40, `떼어 낼 때의 WAL ${seen.detach.walKB}KB`);
  assert.deepEqual([seen.delete.kept, disk[1]], [1, '그대로']);
  near(seen.detach.kept, 2 / 3, 0.02);
});

test('그림: 명령마다 부모에 얻는 락', async () => {
  const seen = await scene('locks');
  const name = (modes) => modes.map((mode) => ({ AccessExclusiveLock: 'ACCESS EXCLUSIVE', ShareUpdateExclusiveLock: 'SHARE UPDATE EXCLUSIVE' })[mode]).join();
  const rows = book.figureOf('조각을 다루는 동안 서비스는 어떻게 될까?').rows.map(({ cells }) => text(cells[0]));
  assert.deepEqual([rows[0], rows[1], rows[2], rows[4]], [seen.drop, seen.detach, seen.create, seen.attach].map(name));
  assert.equal(seen.inTransaction.code, '25001', 'CONCURRENTLY는 트랜잭션 안에서 쓸 수 없다');
});

test('표: 기본 파티션은 저장을 살리지만 조각을 만들 수 없게 한다', async () => {
  const seen = await scene('missing');
  const told = ({ ok, code }) => (ok ? '성공' : `실패 (${code})`);
  const rows = book.experimentRows(1);
  assert.deepEqual([told(seen.without), told(seen.withDefault), told(seen.late), told(seen.detach)], [rows[0][1], rows[0][2], rows[1][2], rows[2][2]]);
});

test('카드: 시간대가 섞이면 겹치거나 9시간이 빈다', async () => {
  const { utcThenSeoul, seoulThenUtc } = await scene('zones');
  assert.deepEqual([utcThenSeoul.made, utcThenSeoul.code], [false, '42P17']);
  assert.deepEqual([seoulThenUtc.made, seoulThenUtc.between], [true, false]);
});

test('원고의 코드: 확인해 둔 옛 테이블은 읽지 않고 첫 조각이 된다', async () => {
  const seen = await scene('adopt');
  assert.deepEqual([seen.checked, seen.unchecked, seen.rows], [0, 100_000, 100_000]);
  assert.deepEqual(seen.parts, ['log_20261231']);
});

test('원고의 코드: 있어야 할 것과 있는 것의 차이만 고른다', async () => {
  const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const { planDays } = await book.evaluate('만들 것과 떼어 낼 것 고르기', { addDays }, ['planDays']);
  const have = Array.from({ length: 31 + 7 }, (_, i) => addDays('2026-11-29', i));
  const plan = planDays('2026-12-30', have);
  assert.deepEqual(plan, { create: ['2027-01-06'], drop: ['2026-11-29'], left: 6 });
  const after = [...have.filter((day) => !plan.drop.includes(day)), ...plan.create];
  assert.deepEqual(planDays('2026-12-30', after), { create: [], drop: [], left: 7 }, '두 번 돌면 할 일이 없다');
  assert.equal(planDays('2026-12-30', after.filter((day) => day !== '2026-12-31')).left, 0, '내일이 빠지면 뒤가 있어도 0');
  const rest = planDays('2027-01-04', after);
  assert.equal(rest.left, 2, '닷새를 멈추면 둘이 남는다');
  assert.deepEqual([rest.create.length, rest.drop.length], [5, 5], '밀린 것을 한 번에 맞춘다');
});
