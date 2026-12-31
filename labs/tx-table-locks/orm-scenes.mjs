// TypeORM으로 마이그레이션을 실행한다. orm.test.mjs가 Node.js 컨테이너 안에서 부른다.
import { openDataSource } from '../tx-common/orm.mjs';
import { outcome, report, session } from '../tx-common/session.mjs';
import { AddGiftMessage1766900000000 as AddGiftMessage, migrate } from './orm-code.mjs';

const INDEX = 'CREATE INDEX CONCURRENTLY orders_seller ON orders (seller_id)';
const COLUMN = "SELECT count(*)::int AS n FROM pg_attribute WHERE attrelid = 'orders'::regclass AND attname = 'gift_message' AND NOT attisdropped";

const indexFile = (own) => class AddIndex1766900000001 {
  name = 'AddIndex1766900000001';
  constructor() { if (own !== undefined) this.transaction = own; }
  async up(runner) { await runner.query(INDEX); }
  async down() {}
};
const seen = {};
class ShowTimeout1766900000002 {
  name = 'ShowTimeout1766900000002';
  transaction = false;
  async up(runner) {
    await runner.query("SET LOCAL lock_timeout = '2s'");
    [seen.outside] = await runner.query('SHOW lock_timeout');
  }
  async down() {}
}

const open = (mode, migrations) => openDataSource({ entities: [], migrations, migrationsTransactionMode: mode, poolSize: 2 });
const applied = async (watch) => {
  const { has } = await watch.one("SELECT to_regclass('migrations') IS NOT NULL AS has");
  return has ? (await watch.rows('SELECT name FROM migrations ORDER BY id')).map((r) => r.name) : [];
};
const clean = async (watch) => {
  await watch.rows('DROP TABLE IF EXISTS migrations');
  await watch.rows('DROP INDEX IF EXISTS orders_seller');
  await watch.rows('ALTER TABLE orders DROP COLUMN IF EXISTS gift_message');
};

const combine = async (watch, mode, own) => {
  await clean(watch);
  const { db } = await open(mode, [AddGiftMessage, indexFile(own)]);
  let error = null;
  try { await db.runMigrations(); } catch (e) { error = e.code ?? e.name; }
  const index = await watch.rows("SELECT indisvalid AS valid FROM pg_index WHERE indexrelid = to_regclass('orders_seller')");
  const result = { mode, own: own ?? null, error, applied: await applied(watch), valid: index[0]?.valid ?? null };
  await db.destroy();
  return result;
};

const modes = {
  async combos() {
    const watch = await session('watch');
    const results = [];
    for (const mode of ['all', 'each']) for (const own of [undefined, false]) results.push(await combine(watch, mode, own));
    return results;
  },
  // 통계 조회가 열려 있는 동안 두 번 포기하고, 커밋한 뒤 세 번째에 끝난다.
  async retry(mode) {
    const [report1, reader, watch] = [await session('report'), await session('reader'), await session('watch')];
    await clean(watch);
    await report1.rows('BEGIN');
    await report1.rows('SELECT count(*) FROM orders');
    const { db, sent } = await open(mode, [AddGiftMessage]);
    const [naps, reads, during] = [[], [], []];
    const sleep = async (ms) => {
      naps.push(ms);
      reads.push((await reader.run('SELECT total_amount FROM orders WHERE id = 10')).ok);
      during.push([(await watch.one(COLUMN)).n, (await applied(watch)).length]);
      if (naps.length === 2) await report1.rows('COMMIT');
    };
    const tries = await migrate(db, sleep);
    const failed = sent.filter((line) => line.failed).map((line) => line.failed);
    const [{ lock_timeout: left }] = await db.query('SHOW lock_timeout');
    const again = await migrate(db, sleep);
    const result = { tries, naps, reads, during, failed, left, again, column: (await watch.one(COLUMN)).n, applied: await applied(watch) };
    await db.undoLastMigration();
    return { ...result, afterDown: (await watch.one(COLUMN)).n };
  },
  async outside() {
    const watch = await session('watch');
    await clean(watch);
    const { db } = await open('each', [ShowTimeout1766900000002]);
    await db.runMigrations();
    return seen.outside;
  },
  async otherError() {
    const watch = await session('watch');
    await clean(watch);
    await watch.rows('ALTER TABLE orders ADD COLUMN gift_message text');
    const { db } = await open('each', [AddGiftMessage]);
    let naps = 0;
    const { code } = await outcome(migrate(db, async () => { naps += 1; }));
    return { code, naps };
  },
};
report(await modes[process.argv[2]](...process.argv.slice(3)));
process.exit(0);
