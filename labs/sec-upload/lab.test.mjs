// 표는 진짜 PNG를 만들어 확인하고, 메모리는 run.sh로 잰 값과 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { files, remake, T1 } from './model.mjs';
import { chunk, smallPng, widePng } from './png.mjs';
import { fileBytes, T2 } from './rows.mjs';

const book = openChapter('security/13-upload');
const tools = await book.evaluate('펼치기 전에 가로와 세로 읽기', {}, ['sizeOf', 'fits']);

test('표: 크기를 보는 때와 메모리', async () => {
  assert.deepEqual(book.experimentRows(0), T2());
  assert.equal(Math.round(fileBytes / 1000), 304);
  assert.deepEqual(tools.sizeOf(await widePng(5000, 5000)), { width: 5000, height: 5000 });
});

test('표: 네 파일과 네 가지 확인', () => {
  assert.deepEqual(book.experimentRows(1), T1(tools));
  const mixed = files['사진 뒤에 HTML을 붙임'].body;
  assert.ok(!remake(mixed, tools).includes('<script>'));
  const plain = smallPng(640, 480);
  const placed = Buffer.concat([plain.subarray(0, 33), chunk('tEXt', Buffer.from('GPS\0서울')), plain.subarray(33)]);
  assert.ok(placed.includes('GPS'));
  assert.deepEqual(remake(placed, tools), plain);
  const longer = smallPng(640, 4800);
  longer.writeUInt32BE(480, 20);
  assert.throws(() => remake(longer, tools));
});

test('원고의 코드: 4천만 화소까지만 받는다', () => {
  assert.equal(tools.fits(tools.sizeOf(smallPng(8000, 5000))), true);
  assert.equal(tools.fits({ width: 8001, height: 5000 }), false);
  assert.equal(tools.fits({ width: 0, height: 5000 }), false);
  assert.throws(() => tools.sizeOf(Buffer.from('짧음')), /PNG가 아님/);
});

test('원고의 코드: 올리기 표에는 우리가 지은 이름과 크기의 범위가 있다', async () => {
  const { ticket } = await book.evaluate('격리 저장소에 바로 올릴 표 만들기', {}, ['ticket']);
  const asked = ticket(41, { uuid: () => 'u-1', presign: (one) => one });
  assert.equal(asked.Key, 'raw/41/u-1');
  assert.deepEqual(asked.Conditions[0], ['content-length-range', 1, 10_485_760]);
});
