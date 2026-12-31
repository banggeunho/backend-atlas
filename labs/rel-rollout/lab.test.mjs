// 원고의 판단 코드를 여러 번 되풀이해 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { byRival, bySample, luck, peeking } from './model.mjs';

const book = openChapter('reliability/07-rollout');
const { judge, nextStep } = await book.evaluate('새 버전을 되돌릴지 정하기', {}, ['judge', 'nextStep']);
const percent = (rate, digits = 1) => `${(rate * 100).toFixed(digits)}%`;
const clock = (seconds) => {
  const all = Math.round(seconds / 60);
  return all >= 60 ? `${Math.floor(all / 60)}시간 ${all % 60}분` : `${all}분`;
};

test('표: 표본의 수와 되돌린 비율', () => {
  const seen = [1_000, 3_000, 10_000, 20_000].map((all) => {
    const { wrong, caught } = bySample(judge, all);
    return [clock(all), percent(wrong), percent(caught)];
  });
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen);
});

test('표: 견준 상대와 멀쩡한 버전을 되돌린 비율', () => {
  const { yesterday, others, twin } = byRival(judge);
  assert.deepEqual(book.experimentRows(1).map(([, rate]) => rate), [yesterday, others, twin].map((rate) => percent(rate)));
});

test('본문: 천 번에 세 번은 운으로도 흔하다', () => {
  assert.ok(book.text.includes(`실패하는 일이 ${percent(luck(3), 0)}`));
});

test('본문: 자주 볼수록 멀쩡한 버전을 더 되돌린다', () => {
  const [one, ten] = [1, 10].map((looks) => percent(peeking(judge, looks), 2));
  assert.ok(book.text.includes(`한 번만 보면 ${one}였는데, 천 번마다 열 번 보면 ${ten}였습니다`), `${one} ${ten}`);
});

test('원고의 코드: 되돌리기는 언제든, 넘어가기는 채운 뒤에', () => {
  const old = { all: 10_000, bad: 19 };
  const calm = { errorRate: 0.002, minutes: 60 };
  const step = { requests: 10_000, minutes: 30, maxErrorRate: 0.01 };
  const ask = (fresh, other = old, now = calm) => nextStep(fresh, other, now, step);
  assert.equal(ask({ all: 1_000, bad: 3 }, { all: 1_000, bad: 2 }), 'wait');
  assert.equal(ask({ all: 20, bad: 1 }, { all: 1_000, bad: 2 }), 'wait');
  assert.equal(ask({ all: 20, bad: 12 }, { all: 1_000, bad: 2 }), 'back');
  assert.equal(ask({ all: 10_000, bad: 21 }), 'go');
  assert.equal(ask({ all: 10_000, bad: 21 }, old, { ...calm, minutes: 17 }), 'wait');
  assert.equal(ask({ all: 10_000, bad: 60 }), 'back');
  assert.equal(ask({ all: 10_000, bad: 10_000 }, { all: 10_000, bad: 10_000 }, { ...calm, errorRate: 1 }), 'hold');
  assert.equal(ask({ all: 10_000, bad: 10_000 }, { all: 0, bad: 0 }), 'hold');
});
