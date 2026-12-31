// 원고의 코드를 모형에 끼워 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { send } from './model.mjs';

const book = openChapter('traffic/12-notification');
const { nextSpeed } = await book.evaluate('10초마다 보내는 빠르기 정하기', {}, ['nextSpeed']);
const comma = (n) => n.toLocaleString('en');
const paced = () => {
  let speed = 1000;
  return (t, room) => {
    if (t && t % 10 === 0) speed = nextSpeed(speed, room);
    return speed;
  };
};

test('표: 보내는 빠르기와 들어온 요청', () => {
  const waits = ({ longest }) => (longest ? `${Math.round(longest)}초` : '없음');
  const rows = [() => () => 200_000, () => () => 10_000, () => () => 3000, paced].map((make) => {
    const [usual, popular] = [send(make()), send(make(), 0.2)];
    return [`${usual.endedAt}초`, `${comma(usual.most)}번`, waits(usual), `${popular.endedAt}초`, waits(popular)];
  });
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), rows);
});

test('원고의 코드: 여유가 적으면 절반으로, 많으면 조금 더, 끝이 있다', () => {
  assert.deepEqual([799, 800, 1600].map((room) => nextSpeed(1000, room)), [500, 1000, 1250]);
  assert.deepEqual([nextSpeed(150, 0), nextSpeed(9000, 4000), nextSpeed(3000, -1), nextSpeed(0, 1000), nextSpeed(0, 2000)], [100, 10_000, 0, 0, 100]);
});

test('원고의 코드: 이미 보냈거나 늦었거나 받지 않는 사람은 건너뛴다', async () => {
  const { choose } = await book.evaluate('이 사람에게 지금 보낼지 정하기', {}, ['choose']);
  const one = { kind: 'ad', agreed: true, until: 1000, minGap: 100 };
  const cases = [one, { ...one, sentAt: 5 }, { ...one, until: 500 }, { ...one, agreed: false }, { ...one, lastAdAt: 450 }, { ...one, startedAt: 400 }, { ...one, kind: 'payment', startedAt: 400, agreed: false }];
  assert.deepEqual(cases.map((each) => choose(each, 500)), ['send', 'skip', 'skip', 'skip', 'later', 'skip', 'send']);
});
