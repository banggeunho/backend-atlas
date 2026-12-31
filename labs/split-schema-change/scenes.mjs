// 두 가지 코드가 함께 도는 동안의 저장과 읽기, 테이블을 바꾸는 문장의 비용을 본다. 컨테이너 안에서 쓴다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { pg, report, session } from '../tx-common/session.mjs';
import { TABLES, versionsOf } from './versions.mjs';

const [scene] = process.argv.slice(2);
const db = await session('app');
const book = openChapter('data-split/07-schema-change');
const { saveBoth } = await book.evaluate('두 컬럼에 함께 쓰기', {}, ['saveBoth']);
const versions = versionsOf({ saveBoth });
const attempt = async (work) => { try { return await work(); } catch (error) { if (!error.code) throw error; return error.code; } };

// 한쪽이 새로 저장한 것, 고친 것을 다른 쪽이 읽는다.
const together = async (table, left, right) => {
  const seen = [];
  for (const [writer, reader] of [[left, right], [right, left]]) {
    await db.rows('DROP TABLE IF EXISTS item');
    await db.rows(TABLES[table]);
    // 이미 있던 상품은 두 컬럼이 모두 채워져 있다.
    const columns = (await db.rows(`SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'item' AND column_name <> 'id'`)).map(({ name }) => name);
    await db.rows(`INSERT INTO item (id, ${columns.join()}) VALUES (1, ${columns.map((name) => (name === 'weight_kg' ? 2 : 2000)).join()})`);
    const saved = await attempt(async () => { await versions[writer].save(db.client, 1, 3000); await versions[writer].save(db.client, 2, 5000); return 'ok'; });
    const read = saved === 'ok' ? await attempt(async () => [await versions[reader].read(db.client, 1), await versions[reader].read(db.client, 2)]) : null;
    seen.push({ writer, reader, saved, read });
  }
  return seen;
};

const scenes = {
  pairs: async () => ({
    '1+4': await together('renamed', 1, 4), '1+2': await together('widened', 1, 2), '2+3': await together('widened', 2, 3),
    '3+4': await together('loosened', 3, 4), '1+3': await together('widened', 1, 3), '2+4': await together('loosened', 2, 4),
  }),
  // 테이블 파일을 새로 쓰는지
  rewrites: async () => {
    const seen = {};
    const changes = {
      longer: ['name varchar(50)', 'TYPE varchar(100)'], toText: ['name varchar(50)', 'TYPE text'], shorter: ['name varchar(100)', 'TYPE varchar(50)'],
      wider: ['name int', 'TYPE bigint'], digits: ['name numeric(10, 2)', 'TYPE numeric(12, 2)'],
    };
    for (const [key, [column, change]] of Object.entries(changes)) {
      await db.rows('DROP TABLE IF EXISTS t'); await db.rows(`CREATE TABLE t (id int, ${column})`); await db.rows('INSERT INTO t SELECT 1, NULL FROM generate_series(1, 1000)');
      const file = async () => (await db.one(`SELECT pg_relation_filenode('t') AS n`)).n;
      const before = await file();
      await db.rows(`ALTER TABLE t ALTER COLUMN name ${change}`);
      seen[key] = (await file()) !== before;
    }
    return seen;
  },
  // 비어 있지 않음을 나눠서 확인한다
  notNull: async () => {
    await db.rows('DROP TABLE IF EXISTS item'); await db.rows(TABLES.widened);
    await db.rows('INSERT INTO item SELECT i, 1, 1000 FROM generate_series(1, 50000) i');
    const [add, validate] = book.codeOf('비어 있지 않음을 나눠서 걸기').split(';').map((x) => x.trim()).filter(Boolean);
    const run = async (sql) => {
      await db.rows('BEGIN');
      await db.rows(sql);
      const locks = (await db.rows(`SELECT mode FROM pg_locks WHERE pid = pg_backend_pid() AND relation = 'item'::regclass`)).map(({ mode }) => mode);
      await db.rows('COMMIT');
      return locks;
    };
    const seen = { add: await run(add) };
    seen.nullInsert = (await db.run('INSERT INTO item VALUES (0, 1, NULL)')).code;
    seen.validate = await run(validate);
    seen.notNull = (await db.one(`SELECT attnotnull AS yes FROM pg_attribute WHERE attrelid = 'item'::regclass AND attname = 'weight_g'`)).yes;
    return seen;
  },
  // 준비된 문장이 SELECT *면 컬럼을 더한 뒤 한 번 실패한다
  star: async () => {
    const seen = {};
    for (const [name, columns] of [['star', '*'], ['named', 'id, weight_kg']]) {
      await db.rows('DROP TABLE IF EXISTS item'); await db.rows(TABLES.first); await db.rows('INSERT INTO item VALUES (1, 2)');
      const client = new pg.Client(); await client.connect();
      const read = () => client.query({ name: 'find', text: `SELECT ${columns} FROM item WHERE id = $1`, values: [1] });
      await read();
      await db.rows('ALTER TABLE item ADD COLUMN weight_g int');
      seen[name] = await attempt(async () => { await read(); return 'ok'; });
      await client.end();
    }
    return seen;
  },
};
report(await scenes[scene]());
await db.end();
