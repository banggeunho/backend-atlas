// 두 표를 다시 계산하고, 원고의 표를 PostgreSQL에서 만들어 본다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { open, tables } from '../contract-common/pg.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { FAMILY, T1, T2 } from './scenes.mjs';

const book = openChapter('api-contract/06-text');
let lab;
let seen;
before(async () => { lab = await open('text'); seen = await tables(lab, 'text'); });
after(() => lab?.stop());

test('표: 견주는 세 방법', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 글자 수', () => {
  assert.deepEqual(book.experimentRows(1), T2());
  assert.deepEqual(seen.lengths.map(String), [1, 2, 3].map((i) => T2()[i][3]));
});
test('원고의 표: 다듬으면 같은 별명은 한 번만 들어간다', () => {
  const [once, twice, empty] = ['됨', '23505', '23514'];
  assert.deepEqual(seen.added, [once, twice, once, twice, once, twice, empty, once, once]);
  assert.equal(seen.split, 0);
  assert.deepEqual(seen.order, ['Z', 'a']);
});
test('그림: “한”의 번호와 바이트', () => {
  const points = (text) => [...text].map((one) => `U+${one.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join(', ');
  const [codes, bytes] = book.figureOf('“한”은 어떻게 적힐까?').rows;
  assert.deepEqual(codes.cells, ['NFC', 'NFD'].map((form) => points('한'.normalize(form))));
  assert.deepEqual(bytes.cells, ['NFC', 'NFD'].map((form) => String(Buffer.byteLength('한'.normalize(form)))));
});
test('원고의 코드: 그림 글자를 반으로 자르지 않는다', async () => {
  const { cut } = await book.evaluate('보이는 글자로 자르기', { Intl }, ['cut']);
  assert.equal(cut(`${FAMILY}${FAMILY}가`, 1), `${FAMILY}…`);
  assert.equal(cut('한글'.normalize('NFD'), 2), '한글'.normalize('NFD'));
  assert.equal(Buffer.from('👍'.slice(0, 1)).toString(), '\uFFFD');
});
