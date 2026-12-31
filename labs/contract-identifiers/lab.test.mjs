// 두 표를 다시 얻고, 원고의 두 코드가 번호를 지키고 틀린 종류를 막는지 본다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { open, tables } from '../contract-common/pg.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('api-contract/05-identifiers');
let lab;
let seen;
before(async () => { lab = await open('id'); seen = await tables(lab, 'identifiers'); });
after(() => lab?.stop());

test('표: 바뀐 번호', () => assert.deepEqual(book.experimentRows(0), seen.T1));
test('표: 인덱스의 크기', () => {
  // UUIDv4는 뽑을 때마다 페이지가 나뉘는 때가 달라 1MiB쯤 오간다.
  const told = book.experimentRows(1);
  assert.deepEqual(told.slice(0, 2), seen.T2.slice(0, 2));
  const [v7, v4, wrote] = [seen.T2[1], seen.T2[2], told[2]].map(([, size]) => parseFloat(size));
  assert.ok(v4 > v7 * 1.2 && Math.abs(v4 - wrote) <= 1.2, `${v4} ${wrote}`);
});
test('본문: 드라이버는 bigint를 글자로 주고, UUIDv7에서 만든 시각을 읽을 수 있다', () => assert.deepEqual([seen.read, seen.made], [['9007199254740993', 7], true]));
test('그림: 9천조 근처의 숫자', () => {
  for (const { label, cells } of book.figureOf('9천조 근처에서 무슨 일이 생기나?').rows) assert.equal(String(JSON.parse(label)), cells[0].text);
});

test('원고의 코드: 고른 칸의 큰 숫자를 글자 그대로 받는다', async () => {
  const { readJson } = await book.evaluate('큰 번호를 숫자로 주는 API 읽기', { JSON }, ['readJson']);
  assert.deepEqual(readJson('{"id":9007199254740993,"n":3,"in":[{"id":12345678901234567890}],"x":{"id":null}}', ['id']), { id: '9007199254740993', n: 3, in: [{ id: '12345678901234567890' }], x: { id: null } });
});

test('원고의 코드: 다른 종류와 모르는 모양을 막는다', async () => {
  const { show, read } = await book.evaluate('종류를 붙이고 확인하기', { Error, RegExp }, ['show', 'read']);
  const id = '018f4c2e-7b1a-7c3d-9e4f-0123456789ab';
  assert.equal(read('order', show('order', id)), id);
  for (const bad of [show('item', id), id, '1042', 'order_', 'order_1042', `order_${id}x`, null]) assert.throws(() => read('order', bad), /order 번호가 아님/);
});
