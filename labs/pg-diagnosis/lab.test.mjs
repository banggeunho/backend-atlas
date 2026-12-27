// 사용: node --test lab.test.mjs : 원고의 SQL이 18과 19에서 실행되는지, 계획과 크기가 같은지 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { connect, dataBytes, startServer } from '../pg-common/pg.mjs';
import * as s from './scenarios.mjs';

const { sections, practice } = JSON.parse(readFileSync(new URL('../../content/postgresql/12-diagnosis.json', import.meta.url), 'utf8'));
const blocks = sections.flatMap((x) => x.blocks);
const code = (title) => blocks.find((x) => x.code?.title === title).code.source;
const table = (index) => blocks.filter((x) => x.experiment)[index].experiment.output.split('\n').slice(1).map((line) => line.split('\t').slice(1));
const statements = (sql) => sql.replace(/^--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean);
const numbers = (text) => (text.match(/\d[\d,]*/g) ?? []).map((x) => Number(x.replaceAll(',', '')));
const all = (text, pattern) => [...text.matchAll(pattern)].map(([, value]) => Number(value));

const runAll = async (db, sql) => {
  const results = [];
  for (const statement of statements(sql)) results.push(await db.query(statement));
  return results;
};

const IMAGES = [['19', 'postgres:19.0-trixie'], ['18', 'postgres:18.7-trixie']];
const PRINTED = code('8번 판매자의 매출 합계, 실행 계획 전체');
const paragraph = (start) => {
  const found = blocks.filter((x) => x.text?.startsWith(start));
  assert.equal(found.length, 1, `문단을 찾지 못함: ${start}`);
  return numbers(found[0].text);
};
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

for (const [version, image] of IMAGES) {
  describe(`PostgreSQL ${version}`, () => {
    let server;
    let db;
    before(async () => {
      server = await startServer({ name: 'node-pg-diagnosis', image, settings: s.SETTINGS, lifetime: 200 });
      db = await connect(server);
      await db.query('CREATE EXTENSION pg_stat_statements');
      await s.moveSeller(server, db);
      console.log('데이터 폴더(MB)', Math.round(dataBytes(server) / 1e6));
    });
    after(() => server?.stop());

    test('계획의 단계마다 접근 횟수와 되풀이한 횟수', { skip: version === '18' && '18은 테이블 페이지도 되풀이해 센다' }, async () => {
      const plan = await s.fullPlan(db, s.REVENUE);
      const buffers = all(plan, /shared hit=(\d+)/g);
      assert.deepEqual(buffers, all(PRINTED, /shared hit=(\d+)/g));
      assert.equal(buffers[2] + buffers[3], buffers[1]);
      assert.doesNotMatch(plan, /read=|temp|Removed by Filter/);
      assert.deepEqual(all(plan, /loops=(\d+)/g), all(PRINTED, /loops=(\d+)/g));
      assert.deepEqual(all(plan, /Heap Fetches: (\d+)/g), all(PRINTED, /Heap Fetches: (\d+)/g));
      assert.deepEqual(all(plan, /actual rows=(\d+)/g), all(PRINTED, /actual rows=(\d+)/g));
      const estimates = [all(plan, /\(cost=\S+ rows=(\d+)/g), all(PRINTED, /^\s*\(rows=(\d+)\)/gm)];
      // 표본에서 어림한 수라 실행할 때마다 조금 다르다.
      estimates[0].slice(1).forEach((rows, i) => assert.ok(Math.abs(rows / estimates[1][i] - 1) < 0.2, `${rows} / ${estimates[1][i]}`));
      assert.equal(Math.round(buffers[3] / 90_000), 3);
      await db.query('SET max_parallel_workers_per_gather = 2');
      assert.deepEqual(all(await s.fullPlan(db, s.REVENUE), /shared hit=(\d+)/g), buffers, '병렬 쿼리를 켜도 옮긴 직후의 계획은 같다');
      await db.query('RESET max_parallel_workers_per_gather');
      await db.query('ANALYZE orders');
      await db.query('ANALYZE order_item');
      const fixed = await s.fullPlan(db, s.REVENUE);
      const [hit, read = 0] = numbers(fixed.match(/Buffers: shared (.*)/)[1]);
      assert.ok(blocks.some((x) => x.text?.includes(`**${(hit + read).toLocaleString('en-US')}번**`)), `${hit + read}번이 원고에 없음`);
      await db.query('SET max_parallel_workers_per_gather = 2');
      const parallel = await s.fullPlan(db, s.REVENUE);
      await db.query('RESET max_parallel_workers_per_gather');
      const total = [...parallel.match(/Buffers: shared (.*)/)[1].matchAll(/(?:hit|read)=(\d+)/g)].reduce((sum, [, n]) => sum + Number(n), 0);
      assert.match(parallel, /Workers Launched: 2/);
      assert.ok(blocks.some((x) => x.text?.includes(`나눠 읽어 ${total.toLocaleString('en-US')}번`)), `병렬 ${total}번이 원고에 없음`);
    });

    test('원고의 SQL이 실행되고 뜻대로 나온다', async () => {
      await db.query('CREATE UNIQUE INDEX orders_no ON orders (order_no)');
      await db.query('VACUUM ANALYZE orders');
      const [first] = await db.query("SELECT order_no FROM orders WHERE id = 500000");
      const lookup = `EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM orders WHERE order_no = '${first[0]}'`;
      await db.query(lookup);
      const [hit, read = 0] = numbers((await db.query(lookup)).join('\n').match(/Buffers: shared (.*)/)[1]);
      assert.equal(hit + read, 4);

      const delta = statements(code('1분 동안 늘어난 것만 보기'));
      await db.query(delta[0]);
      for (let i = 0; i < 3; i += 1) await db.query('SELECT count(*) FROM orders WHERE seller_id = 3');
      const grown = await db.query(delta[1]);
      assert.ok(grown.some(([query, calls]) => query.startsWith('SELECT count(*) FROM orders') && calls === '3'));

      await runAll(db, code('실행 중인 연결이 기다리는 것 세기'));
      const [, , tables, others] = await runAll(db, code('디스크를 쓰는 자리 나누기'));
      assert.equal(tables[0][0], 'orders');
      assert.deepEqual(others.map(([place]) => place), ['WAL', '임시 파일']);

      await db.query('CREATE TABLE stock (product_id bigint PRIMARY KEY, quantity integer)');
      await db.query('INSERT INTO stock VALUES (42, 10)');
      await runAll(db, code('시험 DB에서 고치는 문장의 계획 보기'));
      assert.equal(await db.value('SELECT quantity FROM stock WHERE product_id = 42'), '10');
      await db.query('SELECT stats_reset, dealloc FROM pg_stat_statements_info');
      await db.query('SELECT stats_since FROM pg_stat_statements LIMIT 1');
    });

    test('임시 파일은 모든 테이블스페이스에서 한 번씩만 센다', async () => {
      const temporary = async () => Number((await runAll(db, code('디스크를 쓰는 자리 나누기')))[3][1][1]);
      const inside = async (space) => Number(await db.value(`SELECT coalesce(sum(size), 0) FROM pg_tablespace t, pg_ls_tmpdir(t.oid) WHERE spcname = '${space}'`));
      assert.equal(await temporary(), 0);
      await db.query('SET allow_in_place_tablespaces = on');
      await db.query("CREATE TABLESPACE spare LOCATION ''");
      const sorters = [await connect(server), await connect(server)];
      for (const [i, space] of ['spare', 'pg_default'].entries()) {
        await sorters[i].query("SET work_mem = '64kB'");
        await sorters[i].query(`SET temp_tablespaces = '${space}'`);
        await sorters[i].query('BEGIN');
        await sorters[i].query(`DECLARE sorted CURSOR FOR SELECT i FROM generate_series(1, ${(i + 1) * 100_000}) AS i ORDER BY -i`);
        await sorters[i].query('FETCH 1 FROM sorted');
      }
      const [spare, usual] = [await inside('spare'), await inside('pg_default')];
      assert.ok(spare > 0 && usual > spare, `${spare} / ${usual}`);
      assert.equal(await temporary(), spare + usual);
      assert.equal(Number(await db.value('SELECT sum(size) FROM pg_ls_tmpdir()')), usual);
      for (const sorter of sorters) {
        await sorter.query('ROLLBACK');
        sorter.close();
      }
      assert.equal(await temporary(), 0);
      await db.query('DROP TABLESPACE spare');
      await db.query('RESET lock_timeout');
    });

    test('막는 연결로 락을 쥔 연결도 먼저 줄을 선 연결도 나오고, 막히지 않은 연결은 빈 배열이다', async () => {
      const [holder, first, second, bystander] = [await connect(server), await connect(server), await connect(server), await connect(server)];
      const [holding, ahead, waiting, idle] = await Promise.all([holder, first, second, bystander].map((x) => x.value('SELECT pg_backend_pid()')));
      const blocking = async (pid) => (await db.value(`SELECT pg_blocking_pids(${pid})`)).match(/\d+/g) ?? [];
      await bystander.query('BEGIN');
      await bystander.query('SELECT count(*) FROM order_item WHERE order_id = 1');
      await holder.query('BEGIN');
      await holder.query('LOCK TABLE stock IN ACCESS SHARE MODE');
      await first.query('BEGIN');
      const queued = first.run('LOCK TABLE stock IN ACCESS EXCLUSIVE MODE');
      await wait(300);
      const reading = second.run('SELECT count(*) FROM stock');
      await wait(300);
      assert.deepEqual(await blocking(ahead), [holding]);
      assert.deepEqual(await blocking(waiting), [ahead]);
      assert.deepEqual(await blocking(idle), []);
      await holder.query('ROLLBACK');
      await queued;
      await first.query('ROLLBACK');
      await reading;
      for (const connection of [holder, first, second, bystander]) connection.close();
    });

    test('권한이 없는 역할에는 실행 중인 남의 연결이 0줄이다', async () => {
      const other = await connect(server);
      const sleeping = other.run('SELECT pg_sleep(1)');
      await db.query('CREATE ROLE viewer');
      const waits = code('실행 중인 연결이 기다리는 것 세기').replace(/;$/, '');
      assert.deepEqual(await db.query(waits), [['Timeout', 'PgSleep', '1']]);
      await db.query('SET ROLE viewer');
      assert.deepEqual(await db.query(waits), []);
      await db.query('RESET ROLE');
      await sleeping;
      other.close();
    });

    test('차이 쿼리는 권한이 없거나 초기화돼도 누적 값을 늘어난 값처럼 보여 주지 않는다', async () => {
      const reader = await connect(server);
      await reader.query('CREATE ROLE reader');
      await db.query('SELECT pg_stat_statements_reset()');
      const counted = 'SELECT count(*) FROM orders WHERE seller_id = 4';
      for (let i = 0; i < 5; i += 1) await db.query(counted);
      const [remember, difference] = statements(code('1분 동안 늘어난 것만 보기'));
      const callsOf = async (connection) => (await connection.query(difference)).filter(([query]) => query.startsWith('SELECT count(*) FROM orders')).map(([, calls]) => Number(calls));

      await reader.query('SET ROLE reader');
      await reader.query(remember);
      assert.deepEqual(await callsOf(reader), []);
      await reader.query('DROP TABLE before');
      await reader.query('RESET ROLE');

      await reader.query(remember);
      await db.query('SELECT pg_stat_statements_reset()');
      for (let i = 0; i < 2; i += 1) await db.query(counted);
      assert.deepEqual(await callsOf(reader), [2]);
      reader.close();
    });

    test('ROLLBACK을 미루면 락이 남고, 셋째 제한 시간이 연결을 끊는다', async () => {
      const holder = await connect(server);
      const lines = statements(code('시험 DB에서 고치는 문장의 계획 보기')).slice(0, -1);
      for (const line of lines) await holder.query(line.replace("'5s'", "'2s'").replace("'30s'", "'1s'"));
      await wait(1200);
      await db.query("SET lock_timeout = '100ms'");
      await assert.rejects(db.query('UPDATE stock SET quantity = 9 WHERE product_id = 42'), /lock timeout/);
      await wait(1500);
      await db.query('UPDATE stock SET quantity = 10 WHERE product_id = 42');
      await db.query('RESET lock_timeout');
    });

    test('테이블이 모두 막히면 디스크 쿼리는 2초 뒤에 그만둔다', async () => {
      const blocker = await connect(server);
      await blocker.query('BEGIN');
      await blocker.query('LOCK TABLE stock IN ACCESS EXCLUSIVE MODE');
      await assert.rejects(runAll(db, code('디스크를 쓰는 자리 나누기')), /lock timeout/);
      await blocker.query('ROLLBACK');
      await db.query('RESET lock_timeout');
      blocker.close();
    });

    test('되돌린 UPDATE도 죽은 행과 늘어난 파일을 남긴다', async () => {
      const { before: pages, after: grown, dead, changed } = await s.deadAfterRollback(db);
      assert.deepEqual(table(1).map((row) => row.map((cell) => numbers(cell)[0])), [[0, changed], [0, dead], [pages, grown]]);
    });
  });
}

for (const [version, image] of IMAGES) {
  // 앞에서 만든 WAL 파일이 남아 있으면 크기가 달라지므로 새 서버에서 본다.
  test(`멈춘 슬롯을 지우면 WAL이 한도까지 줄어든다 (${version})`, async () => {
    const server = await startServer({ name: 'node-pg-diagnosis', image, settings: s.SETTINGS, lifetime: 60 });
    try {
      const db = await connect(server);
      const { kept, rows } = await s.idleSlot(db);
      assert.equal(rows[0][1], 'f');
      assert.ok(Number(rows[0][3]) > 450e6);
      const left = await s.dropSlot(db);
      const MIB = 2 ** 20;
      assert.deepEqual([kept, left].map((bytes) => [`${bytes / MIB}MB`, `${bytes / MIB / 16}개`]), table(0));
      db.close();
    } finally {
      server.stop();
    }
  });
}

test('본문이 되풀이한 계획의 숫자', () => {
  const [total, , orders, items] = all(PRINTED, /shared hit=(\d+)/g);
  const [estimate] = all(PRINTED, /\(rows=(\d+)\)/g).slice(1);
  const [fetches] = all(PRINTED, /Heap Fetches: (\d+)/g);
  assert.deepEqual(paragraph('가장 깊이'), [8, fetches, orders, 9, estimate]);
  assert.deepEqual(paragraph('둘째 단계는'), [90_000, 9, 2, 18, items, 9, 3]);
  assert.deepEqual(paragraph('윗단계의'), [orders, items, total]);
  assert.deepEqual(paragraph('첫 질문에서').slice(0, 2), [estimate, 9]);
  const [, bytes] = numbers(blocks.filter((x) => x.experiment)[0].experiment.setup);
  assert.equal(bytes, Number(s.SETTINGS.max_wal_size.replace('MB', '')));
});

test('막대의 계산과 표시한 글자', () => {
  const { rows } = blocks.find((x) => x.figure?.diagram.type === 'bars').figure.diagram;
  assert.deepEqual(rows.map((row) => row.value), [4 * 1_000_000, 4 * 100_000, all(PRINTED, /shared hit=(\d+)/g)[0], 24 * 2000]);
  assert.deepEqual(rows.map((row) => row.display), ['400만 번', '40만 번', '약 27만 번', '4만 8천 번']);
  assert.equal(Math.round(1_000_000 / 60 / 1000), 17);
  assert.equal(practice.cases.length, 4);
});
