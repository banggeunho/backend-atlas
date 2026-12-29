// 묶음 열 개짜리 정산. 네 번째 묶음에서 정한 방법으로 끝난다. 끝난 묶음은 업무 DB에 남는다.
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { session } from '../tx-common/session.mjs';

const [way] = process.argv.slice(2);
const DIES_AT = 4;
const MIB = 1024 * 1024;
const book = openChapter('batch/05-resume');
const db = await session('settle');
const inTransaction = async (work) => {
  await db.client.query('BEGIN');
  await work(db.client);
  await db.client.query('COMMIT');
};
const { finish } = await book.evaluate('중간 합계와 끝난 표시를 함께 저장하기', { inTransaction }, ['finish']);

const held = [];
const dies = {
  limit: () => { for (;;) held.push(Buffer.alloc(256 * MIB, 1)); },
  heap: () => { for (;;) held.push(Array.from({ length: 10_000 }, (_, i) => ({ i }))); },
  killed: () => { console.log('waiting'); return sleep(60_000); },
  finished: () => {},
};

await db.rows(book.codeOf('죽은 실행이 하던 묶음을 되돌리기'), [1]);
const left = await db.rows("SELECT chunk_no FROM chunks WHERE run_no = 1 AND status = 'ready' ORDER BY 1");
for (const { chunk_no: no } of left) {
  await db.rows("UPDATE chunks SET status = 'running' WHERE run_no = 1 AND chunk_no = $1", [no]);
  if (no === DIES_AT) await dies[way]();
  await finish(1, no, new Map([['가', 100]]));
}
console.log(JSON.stringify(left.length));
process.exit(0);
