// PostgreSQL에서 두 표를 다시 얻는다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { open, tables } from '../svc-common/pg.mjs';

const book = openChapter('service-evolution/04-data-ownership');
let lab; let got;
before(async () => { lab = await open('ownership'); got = await tables(lab, 'data-ownership'); });
after(() => lab?.stop());
test('표: 주문의 테이블을 바꿨을 때 정산', () => assert.deepEqual(book.experimentRows(0), got.T1));
test('표: 정산이 할 수 있는 일', () => assert.deepEqual(book.experimentRows(1), got.T2));
test('문을 고쳐도 권한은 남는다', () => assert.equal(got.kept, '됨'));
test('나눠서 내주는 문은 나머지를 버리고, 소수로 바꾸는 것은 거절된다', () => assert.deepEqual([got.cut, got.exact], [12, '42P16']));
test('REPEATABLE READ로 읽던 마감은 옛 줄을 새 뷰로 읽어 100분의 1을 본다', () => assert.equal(got.mixed, 600));
