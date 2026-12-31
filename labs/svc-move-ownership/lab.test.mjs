// PostgreSQL에서 두 표를 다시 얻는다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { open, tables } from '../svc-common/pg.mjs';

const book = openChapter('service-evolution/11-move-ownership');
let lab; let got;
before(async () => { lab = await open('move'); got = await tables(lab, 'move-ownership'); });
after(() => lab?.stop());
test('표: 옮기는 동안 어긋난 가게', () => assert.deepEqual(book.experimentRows(0), got.T1));
test('표: 주인을 넘기는 순간', () => assert.deepEqual(book.experimentRows(1), got.T2));
test('쓰던 중인 것을 기다린 뒤 닫고, 그 뒤의 쓰기는 거절한다', () => assert.deepEqual([got.waited, got.after], [true, '42501']));
test('넘기기 전의 정산 앱은 쓰지 못한다', () => assert.equal(got.early, '42501'));
test('줄에 적은 주인이 바뀌면 기다리던 옛 쓰기는 0줄을 바꾼다', () => assert.deepEqual([got.heldBack, got.changed], [true, 0]));
