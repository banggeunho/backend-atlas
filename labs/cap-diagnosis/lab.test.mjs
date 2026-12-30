// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { CASES, observe } from './cases.mjs';

const book = openChapter('capacity/12-diagnosis');
const { plan } = await book.evaluate('늘린 뒤의 예상 적기', {}, ['plan']);
const { nextLook } = await book.evaluate('잰 값에서 다음에 볼 곳 고르기', {}, ['nextLook']);
const percent = (ratio) => `${Math.round(ratio * 100)}%`;
const seen = Object.entries(CASES).map(([name, change]) => [name, observe(change)]);

test('그림: 정상일 때의 예상과 잰 값', () => {
  const usual = observe();
  const rows = book.figureOf('서버를 열두 대로 늘리면 무엇이 얼마나 바빠질까?').rows.map((row) => row.cells);
  assert.deepEqual(rows, [
    [`초당 ${plan.done}건`, `초당 ${usual.done}건`],
    ...['appCpu', 'dbCpu', 'seats'].map((name) => [percent(plan[name]), percent(usual[name])]),
  ]);
  assert.equal(nextLook(usual), '목표에 듦');
  assert.equal(nextLook({ ...usual, done: 700 }), '표에 없는 자원');
});

test('DB만 두 배로 키우면 그대로이고, 번호표의 기다림을 없애면 정상이 된다', () => {
  const [before, bigger, fixed] = [{ line: 1.25 }, { line: 1.25, dbCpus: 16 }, { line: 0 }].map(observe);
  assert.deepEqual([before.done, bigger.done, fixed.done], [795, 795, 892]);
  assert.deepEqual([percent(before.dbCpu), percent(bigger.dbCpu)], ['90%', '45%']);
});

test('표: 고장마다의 값', () => {
  assert.deepEqual(book.experimentRows(0), seen.map(([name, one]) => [
    name, `${one.sent}건`, `${one.done}건`, percent(one.appCpu), percent(one.appMax), percent(one.dbCpu), one.lockWaits.toLocaleString('en-US'), percent(one.seats)]));
});

test('여섯 고장에서 볼 곳을 모두 맞힌다', () => {
  assert.deepEqual(seen.map(([, one]) => nextLook(one)), ['한 줄로 서는 곳', 'DB의 조회', '나누는 방법', '바깥의 답', '보내는 쪽', '서버의 코드']);
});

test('증상 지도는 0장과 같다', () => {
  const name = '지금 보이는 모습은 어느 장의 일일까?';
  assert.deepEqual(book.figureOf(name), openChapter('capacity/00-overview').figureOf(name));
});
