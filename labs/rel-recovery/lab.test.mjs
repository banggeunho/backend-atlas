// 원고의 코드를 모형의 서버에 넣어 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { RATE, UP, drain, openAtOnce, openSlowly, openTooSoon, recover } from './model.mjs';

const book = openChapter('reliability/11-recovery');
const { takeFresh } = await book.evaluate('오래 기다린 요청을 버리기', {}, ['takeFresh']);
const when = (seconds) => ({ null: '돌아오지 않음', 0: '바로' })[seconds] ?? [`${Math.floor(seconds / 60)}분`, ...(seconds % 60 ? [`${seconds % 60}초`] : [])].join(' ');
const people = (n) => `${n.toLocaleString('en-US')}명`;
const fresh = (most) => ({ take: (line, now) => takeFresh(line, now, most) });

test('표: 돌아온 뒤에 한 일과 정상까지의 시간', () => {
  const ways = [{}, { clear: true }, { admit: openAtOnce }, { admit: openSlowly }, { retryUntil: UP }, { tries: 1 }, fresh(2)];
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), ways.map(recover).map(({ minutesBack, lost }) => [when(minutesBack), people(lost)]));
});

test('본문: 줄이 남은 채로 넓히면 돌아오지 않는다', () => {
  assert.equal(recover({ admit: openTooSoon }).minutesBack, null);
});

test('본문: 돌아온 직후의 알림은 48분을 기다린다', () => {
  assert.equal(RATE * 3600 / 100 / 60, 48);
});

test('본문: 한도를 손님과 똑같이 두면 헛일이 된다', () => {
  assert.ok(recover(fresh(3)).wasted > 1_000);
  assert.equal(recover(fresh(2)).wasted, 0);
});

test('표: 한 시간 멈춘 큐를 비우는 시간', () => {
  const hours = (minutes) => (minutes >= 60 ? `${minutes / 60}시간` : `${minutes}분`);
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)), [100, 120, 160, 240].map((n) => [`${n - RATE}건`, hours(drain(n))]));
  assert.equal(RATE * 3600, 288_000);
});

test('원고의 코드: 버린 요청에 알리고, 없으면 비운다', () => {
  const dropped = [];
  const line = [0, 1, 9].map((at) => ({ at, drop: () => dropped.push(at) }));
  assert.equal(takeFresh(line, 10, 2).at, 9);
  assert.deepEqual(dropped, [0, 1]);
  assert.equal(takeFresh(line, 10, 2), undefined);
});
