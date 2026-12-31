// 바뀐 주문이 두 번 오고 순서가 바뀔 때 조회용 테이블에 남는 상태. 컨테이너 안에서 쓴다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const db = await session('mover');
await db.rows('CREATE TABLE seller_order (order_no text PRIMARY KEY, seller_id int NOT NULL, status text NOT NULL, ordered_at timestamptz NOT NULL, version int NOT NULL)');
const careful = openChapter('data-split/05-cross-shard').codeOf('바뀐 주문을 조회용 테이블에 적기');
const naive = careful.slice(0, careful.indexOf('\n  WHERE'));
const arrived = [['결제됨', 1], ['취소됨', 3], ['발송 준비', 2], ['발송 준비', 2]];
const seen = [];
for (const sql of [naive, careful]) {
  await db.rows('TRUNCATE seller_order');
  const left = [];
  for (const [status, version] of arrived) {
    await db.rows(sql, ['A-1', 7, status, '2026-12-30T00:00:00Z', version]);
    left.push((await db.one('SELECT status FROM seller_order')).status);
  }
  seen.push(left);
}
report(seen);
await db.end();
