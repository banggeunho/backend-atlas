import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { prices, watchForever, watchUntilClose } from './prices.mjs';
import { createRecent, createUnlimited } from './recent.mjs';
import { newObjects, parse, pathTo, retainedSize } from './snapshot.mjs';

const fakeResponse = () => Object.assign(new EventEmitter(), {
  destroyed: false, written: [],
  writeHead() { return this; }, flushHeaders() {}, write(text) { this.written.push(text); },
});

test('상한을 넘으면 가장 오래전에 본 방문자부터 지운다', () => {
  const recent = createRecent(2, 1_000, () => 0);
  recent.add('a', 1); recent.add('b', 2); recent.add('a', 3); recent.add('c', 4);
  assert.deepEqual([recent.find('a'), recent.find('b'), recent.find('c'), recent.size()], [3, undefined, 4, 2]);
});
test('만료된 방문은 찾지 못하고, sweep이 지운다', () => {
  let now = 0;
  const recent = createRecent(10, 100, () => now);
  recent.add('a', 1); now = 60; recent.add('b', 2); now = 100;
  assert.equal(recent.find('a'), undefined);
  assert.equal(recent.size(), 2);
  recent.sweep();
  assert.deepEqual([recent.size(), recent.find('b')], [1, 2]);
});
test('상한이 없으면 방문자 수만큼 남는다', () => {
  const recent = createUnlimited();
  for (let i = 0; i < 50; i += 1) recent.add(`v${i}`, i);
  assert.equal(recent.size(), 50);
});
test('떠나면 리스너가 없어지고, 떠나기 전에는 자기 상품만 받는다', () => {
  const response = fakeResponse();
  watchUntilClose({ id: 1 }, response);
  prices.emit('change', { id: 1, price: 10 }); prices.emit('change', { id: 2, price: 20 });
  assert.deepEqual(response.written, ['data: 10\n\n']);
  response.emit('close');
  assert.equal(prices.listenerCount('change'), 0);
});
test('이미 끊긴 응답에는 등록하지 않는다', () => {
  watchUntilClose({ id: 1 }, Object.assign(fakeResponse(), { destroyed: true }));
  assert.equal(prices.listenerCount('change'), 0);
});
test('고치기 전에는 떠나도 리스너가 남는다', () => {
  const response = fakeResponse();
  watchForever({ id: 1 }, response);
  response.emit('close');
  assert.equal(prices.listenerCount('change'), 1);
  prices.removeAllListeners();
});

// 루트 -> A -> B, 루트 -> C, C -(약함)-> D
const raw = {
  snapshot: { meta: { node_fields: ['type', 'name', 'id', 'self_size', 'edge_count'], node_types: [['synthetic', 'object']],
    edge_fields: ['type', 'name_or_index', 'to_node'], edge_types: [['property', 'weak', 'element']] } },
  strings: ['root', 'A', 'B', 'C', 'a', 'b', 'c'],
  nodes: [0, 0, 1, 0, 2, 1, 1, 3, 10, 1, 1, 2, 5, 100, 0, 1, 3, 7, 5, 0],
  edges: [0, 4, 5, 0, 6, 15, 0, 5, 10],
};
test('붙잡힌 크기는 자신과, 자신을 통해서만 닿는 객체의 합이다', () => {
  const heap = parse(raw);
  assert.equal(retainedSize(heap, 1), 110);
  assert.equal(retainedSize(heap, 3), 5);
  assert.deepEqual(pathTo(heap, 2), ['a: A', 'b: B']);
});
test('앞 스냅샷에 없던 객체만 센다', () => {
  assert.deepEqual(newObjects({ ids: new Set([1, 3]) }, parse(raw)).map(({ name, count }) => [name, count]), [['B', 1], ['C', 1]]);
});
