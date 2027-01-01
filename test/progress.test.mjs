import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProgress } from '../src/client/progress.mjs';

const memory = (first = null) => {
  let value = first;
  return { getItem: () => value, setItem: (_, next) => { value = next; } };
};

test('읽은 장을 적고 지우며, 책마다 몇 장을 읽었는지 센다', () => {
  const progress = createProgress(memory());
  progress.setRead('kafka/01-order', true);
  progress.setRead('kafka/02-lag', true);
  progress.setRead('redis/01-cache', true);
  progress.setRead('kafka/02-lag', false);
  assert.deepEqual([progress.isRead('kafka/01-order'), progress.isRead('kafka/02-lag'), progress.readIn('kafka')], [true, false, 1]);
});

test('영상은 보던 곳을 기억하고, 거의 끝까지 보면 본 것으로 적고 처음으로 돌린다', () => {
  const progress = createProgress(memory());
  progress.saveTime('a', 5, 200);
  assert.equal(progress.resumeAt('a'), 0);
  progress.saveTime('a', 90.7, 200);
  assert.deepEqual([progress.resumeAt('a'), progress.isWatched('a')], [90, false]);
  progress.saveTime('a', 199, 200);
  assert.deepEqual([progress.resumeAt('a'), progress.isWatched('a')], [0, true]);
});

test('깨진 기록이나 막힌 저장소에서도 멈추지 않는다', () => {
  assert.equal(createProgress(memory('{')).last(), null);
  const blocked = createProgress({ getItem: () => { throw new Error('막힘'); }, setItem: () => { throw new Error('막힘'); } });
  blocked.setRead('kafka/01-order', true);
  assert.equal(blocked.isRead('kafka/01-order'), false);
});
