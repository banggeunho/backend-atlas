// 원고의 암호화 코드로 표를 다시 만든다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { events, guess, key, rows, waysOf } from './model.mjs';

const book = openChapter('security/02-encryption');
const { lock } = await book.evaluate('어느 줄의 값인지 묶어서 암호화하기', { createCipheriv, randomBytes }, ['lock']);
const { open } = await book.evaluate('확인이 끝난 뒤에만 값을 돌려주기', { createDecipheriv }, ['open']);

test('표: 저장된 암호문에 생긴 일', () => {
  const ways = Object.values(waysOf({ lock, open }));
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), events.map((event) => ways.map(event)));
});

test('그림: 전화번호 하나는 이름표까지 45바이트', () => {
  const saved = lock(key, rows[0].phone, 'phone:41');
  assert.equal(saved.length + 4, 45);
  assert.notDeepEqual(saved, lock(key, rows[0].phone, 'phone:41'));
  const sizes = book.figureOf('암호화하면 몇 바이트를 저장할까?').rows.map((row) => parseInt(row.cells[0], 10));
  assert.equal(sizes.reduce((sum, size) => sum + size), 45);
});

test('그림: 같은 논스를 쓰면 남의 번호가 계산된다', () => {
  const same = Buffer.alloc(12);
  const [mine, other] = rows.map((row) => row.phone);
  const { figure } = book.chapter.sections.flatMap((one) => one.blocks).find((one) => one.card?.term.startsWith('같은 논스')).card;
  const cells = figure.diagram.rows.map((row) => row.cells[1].text ?? row.cells[1]);
  assert.deepEqual(cells, [other, other]);
  assert.equal(guess(mine, other, () => same), other);
  assert.notEqual(guess(mine, other, () => randomBytes(12)), other);
});
