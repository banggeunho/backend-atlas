// 원고의 표를 셈으로 다시 내고, 점수를 매기는 코드를 돌린다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { LOSSES, PEOPLE, lost, restore } from './model.mjs';

const book = openChapter('reliability/12-restore-goal');
const { grade } = await book.evaluate('복구 연습에 점수 매기기', {}, ['grade']);
const say = (minutes) => {
  if (minutes < 0.75) return `${Math.round(minutes * 6) * 10}초`;
  const all = Math.round(minutes);
  const [hours, rest] = [Math.floor(all / 60), all % 60];
  if (hours >= 10) return `${Math.round(all / 60)}시간`;
  return [hours && `${hours}시간`, rest && `${rest}분`].filter(Boolean).join(' ');
};

test('표: 보관하는 것과 잃는 시간', () => {
  const seen = Object.values(LOSSES).map((lossAt) => lost(lossAt));
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen.map(({ usual, worst }) => [say(usual), say(worst)]));
});

test('표: 백업하는 간격과 멈추는 시간', () => {
  const seen = [168, 24, 6].map(restore);
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)), seen.map(({ copy, replay, all }) => [PEOPLE, copy, replay, all].map(say)));
});

test('그림: 사람의 50분', () => {
  const { rows } = book.figureOf('사람의 50분은 무엇일까?');
  assert.equal(rows.reduce((sum, { label }) => sum + parseInt(label, 10), 0), PEOPLE);
});

test('원고의 코드: 목표를 넘은 것을 말한다', () => {
  const at = (clock) => Date.parse(`2026-12-01T${clock}:00Z`);
  const drill = { failedAt: at('17:00'), lastMark: at('16:59'), openedAt: at('18:50') };
  assert.deepEqual(grade(drill, { lose: 1, stop: 60 }), { lost: 1, down: 110, missed: ['멈춘 시간'] });
  assert.deepEqual(grade({ ...drill, lastMark: at('03:00') }, { lose: 1, stop: 120 }).missed, ['잃은 양']);
  assert.deepEqual(grade({ failedAt: at('17:00') }, { lose: 1, stop: 60 }).missed, ['잴 수 없음']);
  assert.deepEqual(grade({ ...drill, openedAt: undefined }, { lose: 1, stop: 60 }).missed, ['잴 수 없음']);
});
