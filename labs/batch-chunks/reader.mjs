// 주문을 한 방법으로 읽어 판매자별로 더한다.
import { spawnSync } from 'node:child_process';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

// 컨테이너의 한도까지 쓰면 죽기 전에 한참 느려지기만 한다. 힙 한도를 낮춰 같은 자리에서 끝나게 한다.
const LIMIT = '--max-old-space-size=64';
if (!process.execArgv.includes(LIMIT)) {
  const { status, signal } = spawnSync(process.execPath, [LIMIT, ...process.argv.slice(1)], { stdio: 'inherit' });
  process.exit(signal === 'SIGABRT' ? 134 : status);
}

const NEXT = openChapter('batch/04-chunks').codeOf('마지막 번호 뒤를 이어 읽기');
const DAY = ['2026-12-28T00:00:00+09:00', '2026-12-29T00:00:00+09:00'];
const ALL = 'SELECT id, seller_id, amount FROM orders WHERE paid_at >= $1 AND paid_at < $2';
const db = await session('reader');
const watch = await session('watch');
const totals = new Map();
const add = (rows) => rows.forEach(({ seller_id: seller, amount }) => totals.set(seller, (totals.get(seller) ?? 0) + amount));

// 읽는 도중에 다른 표의 행을 지우고 VACUUM이 치웠는지 본다.
let cleaned = null;
const checkCleaning = async () => {
  if (cleaned !== null) return;
  await watch.rows('DELETE FROM notes');
  let said = '';
  watch.client.on('notice', ({ message }) => { said += message; });
  await watch.rows('VACUUM (VERBOSE) notes');
  cleaned = Number(/(\d+) are dead but not yet removable/.exec(said)[1]) === 0;
};

const methods = {
  async all() { add(await db.rows(ALL, DAY)); },
  async cursor() {
    await db.rows('BEGIN');
    await db.rows(`DECLARE c CURSOR FOR ${ALL}`, DAY);
    for (;;) {
      const rows = await db.rows('FETCH 1000 FROM c');
      if (rows.length === 0) break;
      add(rows);
      await checkCleaning();
    }
    await db.rows('COMMIT');
  },
  async key() {
    let last = 0;
    for (;;) {
      const rows = await db.rows(NEXT, [...DAY, last]);
      if (rows.length === 0) break;
      add(rows);
      last = rows.at(-1).id;
      await checkCleaning();
    }
  },
};
await methods[process.argv[2]]();
report({ cleaned, sum: [...totals.values()].reduce((a, b) => a + b, 0) });
process.exit(0);
