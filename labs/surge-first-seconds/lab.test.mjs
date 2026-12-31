// 원고의 코드를 모형의 화면에 넣고 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { openDoor, poll } from './model.mjs';

const book = openChapter('traffic/01-first-seconds');
const { openDelay, pollDelay } = await book.evaluate('화면마다 다른 때를 고르기', {}, ['openDelay', 'pollDelay']);
const count = (n) => `${n.toLocaleString('en')}건`;

test('표: 나눈 시간과 화면을 본 손님', () => {
  const seen = [0, 5, 10, 15, 20].map((seconds) => {
    const plan = { openAt: 0, spreadMs: seconds * 1000 };
    return openDoor({ delayOf: (random) => openDelay(plan, 0, random) / 1000 });
  });
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen.map(({ peak, sent, seen: rate }) => [count(peak), count(sent), `${(rate * 100).toFixed(1)}%`]));
});

test('표: 멈춤이 되묻는 화면을 한데 모은다', () => {
  const [together, apart] = [() => 0, (random) => random() * 10];
  const ways = [
    { firstOf: together, waitOf: () => 10 },
    { firstOf: apart, waitOf: () => 10 },
    { firstOf: apart, waitOf: (random) => pollDelay(10_000, random) / 1000 },
  ];
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)), ways.map(poll).map(({ before, after, later }) => [before, after, later].map(count)));
});

test('원고의 코드: 열기 전에는 남은 시간을 더하고, 지났으면 나눌 시간만 쓴다', () => {
  const plan = { openAt: 10_000, spreadMs: 20_000 };
  assert.equal(openDelay(plan, 4000, () => 0.5), 16_000);
  assert.equal(openDelay(plan, 60_000, () => 0.5), 10_000);
  assert.deepEqual([0, 0.999].map((luck) => Math.round(pollDelay(10_000, () => luck))), [5000, 14_990]);
});
