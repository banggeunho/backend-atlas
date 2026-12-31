// 두 표를 다시 재고, 원고의 길을 갈래마다 지나가 예산과 답을 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { parts, T1, T2 } from './scenes.mjs';

const book = openChapter('llm/14-design-practice');
const { reply } = await book.evaluate('문의 하나가 지나는 길', {}, ['reply']);
const { modeOf } = await book.evaluate('종류마다 맡기는 정도', {}, ['modeOf']);
const kim = { id: 'kim' };
const ask = '신발 며칠 안에 반품해야 하나요';

test('표: 셈', () => assert.deepEqual(book.experimentRows(0), T2()));
test('표: 고장 여섯 가지', async () => assert.deepEqual(book.experimentRows(1), await T1()));

test('원고의 코드: 갈래마다 쓴 돈만 남는다', async () => {
  const spent = async (change) => {
    const p = { ...parts(), ...change };
    const { by } = await reply(kim, ask, p);
    return [by, p.day.sum()];
  };
  const down = async () => { throw new Error('멈춤'); };
  assert.deepEqual(await spent({}), ['모델', 100]);
  assert.deepEqual(await spent({ mode: () => '접수만' }), ['접수', 0]);
  assert.deepEqual(await spent({ find: async () => [] }), ['접수', 0]);
  assert.deepEqual(await spent({ find: down }), ['접수', 0]);
  assert.deepEqual(await spent({ write: down }), ['접수', 200]);
  assert.deepEqual(await spent({ grounded: () => false }), ['접수', 100]);
});

test('원고의 코드: 접수만 받는 날에도 배송 문의는 규칙이 답한다', async () => {
  const got = await reply(kim, '주문 20261230-1001 배송 언제 와요', { ...parts({ mode: () => '접수만' }), route: () => ({ to: '배송 조회', id: 'o1' }) });
  assert.equal(got.by, '규칙');
});

test('원고의 코드: 모르는 종류와 낮은 점수는 초안만, 멈추면 접수만', () => {
  const set = { stopAll: false, byKind: { 규정: '바로 답함', 불만: '초안만' }, score: { 규정: 0.96 }, need: { 규정: 0.95 } };
  const well = { modelDown: false };
  assert.equal(modeOf('규정', set, well), '바로 답함');
  assert.equal(modeOf('규정', { ...set, score: { 규정: 0.9 } }, well), '초안만');
  assert.equal(modeOf('규정', { ...set, score: {} }, well), '초안만');
  assert.equal(modeOf('교환', set, well), '초안만');
  assert.equal(modeOf('불만', set, well), '초안만');
  assert.equal(modeOf('규정', set, { modelDown: true }), '접수만');
  assert.equal(modeOf('규정', { ...set, stopAll: true }, well), '접수만');
});

test('원고의 코드: 초안만 허락한 문의와, 기다리는 사이 멈춘 문의는 접수한다', async () => {
  assert.equal((await reply(kim, ask, parts({ mode: () => '초안만' }))).by, '접수');
  let mode = '바로 답함';
  const { write } = parts();
  const p = parts({ mode: () => mode, write: async (...sent) => { mode = '접수만'; return write(...sent); } });
  assert.equal((await reply(kim, ask, p)).by, '접수');
  assert.equal(p.day.sum(), 100);
});

test('원고의 코드: 접수가 실패하면 다시 부르지 않고 알린다', async () => {
  let calls = 0;
  const receive = async () => { calls += 1; throw new Error('저장하지 못함'); };
  await assert.rejects(reply(kim, ask, { ...parts(), find: async () => [], receive }), /저장하지 못함/);
  assert.equal(calls, 1);
});

test('원고의 코드: 대답이 없는 모델은 시간을 정해 끊어야 접수로 간다', async () => {
  const write = () => new Promise((_, fail) => { setTimeout(() => fail(new Error('시간이 지남')), 20); });
  const p = parts({ write });
  assert.equal((await reply(kim, ask, p)).by, '접수');
  assert.equal(p.day.sum(), 200);
});

test('남의 주문 번호로는 배송 상태를 볼 수 없다', async () => {
  const p = { ...parts({ ownerOf: () => 'lee' }), route: () => ({ to: '배송 조회', id: 'o9' }) };
  assert.equal((await reply(kim, 'o9 어디쯤 왔나요', p)).text, '주문을 찾지 못했습니다.');
});

test('원고의 코드: 필요한 점수를 적지 않은 종류는 바로 답하지 않는다', () => {
  const set = { stopAll: false, byKind: { 규정: '바로 답함' }, score: { 규정: 0.99 }, need: {} };
  assert.equal(modeOf('규정', set, { modelDown: false }), '초안만');
});
