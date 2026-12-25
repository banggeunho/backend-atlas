import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reduce, start } from '../src/client/player-state.mjs';

const lengths = { race: 3, fixed: 2 };

test('끝까지 재생하면 마지막 단계에서 멈춘다', () => {
  let state = reduce(start(lengths), 'play');
  for (let i = 0; i < 5; i += 1) state = reduce(state, 'tick');
  assert.deepEqual([state.step, state.playing], [3, false]);
});

test('끝에서 다시 재생하면 처음부터 시작한다', () => {
  const ended = { ...start(lengths), step: 3 };
  assert.deepEqual([reduce(ended, 'play').step, reduce(ended, 'play').playing], [1, true]);
});

test('상황을 바꾸면 그 상황의 첫 단계부터 재생한다', () => {
  const state = reduce({ ...start(lengths), step: 3 }, 'select', 'fixed');
  assert.deepEqual([state.scenario, state.step, state.playing], ['fixed', 1, true]);
});

test('이전과 다음은 범위를 벗어나지 않고 재생을 멈춘다', () => {
  assert.equal(reduce(start(lengths), 'prev').step, 1);
  assert.equal(reduce({ ...start(lengths), step: 3, playing: true }, 'next').step, 3);
  assert.equal(reduce({ ...start(lengths), playing: true }, 'next').playing, false);
});
