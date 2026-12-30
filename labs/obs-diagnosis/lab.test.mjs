// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { KINDS, makeCase, mostCommon, score } from './incidents.mjs';

const book = openChapter('observability/12-diagnosis');
const { suspects } = await book.evaluate('느린 쪽에만 많은 값 찾기', {}, ['suspects']);
const first = (count) => (slow, normal) => suspects(slow.slice(0, count), normal, Object.keys(KINDS))[0];

test('표: 보통 요청과 견줘야 까닭이 있는 값을 맞힌다', () => {
  const rows = [mostCommon, first(6), first(30), first()].map((pick) => `200번 가운데 ${score(pick)}번`);
  assert.deepEqual(book.experimentRows(0).map(([, count]) => count), rows);
});

test('표: 신고 여섯 건의 장애에서는 쿠폰 서버 3번만 다르다', () => {
  const { slow, normal } = makeCase();
  const share = (list, key, value) => `${Math.round((list.filter((one) => one[key] === value).length / list.length) * 100)}%`;
  const diagram = book.chapter.sections.flatMap(({ blocks }) => blocks).map(({ figure }) => figure).find((one) => one?.answers.startsWith(`느린 ${slow.length}건과 보통 ${normal.length}건`)).diagram;
  const keys = [['app', '4.2'], ['order', 'o3'], ['size', 'large'], ['coupon', 'c3']];
  assert.deepEqual(diagram.rows.map(({ cells }) => cells.map((cell) => cell.text ?? cell)), keys.map(([key, value]) => [share(slow, key, value), share(normal, key, value)]));
  const top = first()(slow, normal);
  assert.deepEqual([top.key, top.value], ['coupon', 'c3']);
});
