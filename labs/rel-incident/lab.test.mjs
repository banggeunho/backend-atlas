// 원고의 절차로 장애 만 번을 겪어 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { respond } from './model.mjs';

const book = openChapter('reliability/10-incident');
const { tryOne } = await book.evaluate('조치 하나를 적고 해 보기', {}, ['tryOne']);

test('표: 조치하는 방법과 나은 시간', async () => {
  const seen = [];
  for (const way of ['together', 'anyOrder', 'changesFirst']) seen.push(await respond(tryOne, way));
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen.map(({ half, most, known }) => [`${half}분`, `${most}분`, `${Math.round(known * 100)}%`]));
  assert.deepEqual(seen.slice(1).map(({ clean }) => clean), [1, 1], '하나씩 하면 효과 없는 조치가 남지 않는다');
});

// 값과 번호를 가진 설정 하나. 번호가 내가 바꾼 것과 같을 때만 되돌린다.
const makeStep = (name, state) => ({
  name,
  read: async () => state.value,
  apply: async () => { state.value = '30초'; state.no += 1; return state.no; },
  undo: async (before, mine) => {
    if (state.no !== mine) return false;
    state.value = before;
    return true;
  },
});

test('원고의 코드: 효과가 없으면 되돌리고 적는다', async () => {
  const [lines, state] = [[], { value: '5초', no: 1 }];
  const note = async (line) => lines.push(line);
  assert.equal(await tryOne(makeStep('제한', state), async () => false, note), false);
  assert.equal(state.value, '5초');
  assert.equal(await tryOne(makeStep('제한', state), async () => true, note), true);
  assert.deepEqual(lines, ['시작: 제한, 전: 5초', '되돌림: 제한', '시작: 제한, 전: 5초', '나아짐: 제한']);
});

test('원고의 코드: 그사이 누가 바꿨거나 오류가 나면 확인하라고 남긴다', async () => {
  const [lines, state] = [[], { value: '5초', no: 1 }];
  const note = async (line) => lines.push(line);
  const meddled = async () => { state.value = '10초'; state.no += 1; return false; };
  assert.equal(await tryOne(makeStep('제한', state), meddled, note), false);
  assert.equal(state.value, '10초');
  await assert.rejects(tryOne(makeStep('제한', state), async () => { throw new Error('지표 끊김'); }, note));
  assert.deepEqual([lines[1], lines[3]], ['확인 필요: 제한', '확인 필요: 제한']);
});
