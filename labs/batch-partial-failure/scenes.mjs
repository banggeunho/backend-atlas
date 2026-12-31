// 틀린 상품을 떼어 내는 방법과 멈추는 단위, 겹친 재시도의 호출 수를 견준다.
import { createServer } from 'node:http';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('batch/06-partial-failure');
const { saveAll } = await book.evaluate('묶음을 반으로 나눠 틀린 것 찾기', {}, ['saveAll']);
const { shouldStop } = await book.evaluate('멈출 때를 정하기', {}, ['shouldStop']);
const { classify } = await book.evaluate('오류를 셋으로 가르기', {}, ['classify']);
const FAIL = book.codeOf('틀린 상품을 실패 표에 적기');

const db = await session('batch');
let sent = 0;
const send = (sql, params) => { sent += 1; return db.rows(sql, params); };
const reset = () => db.rows(`DROP TABLE IF EXISTS products, failed_items;
  CREATE TABLE products (supplier text, sku int, price int NOT NULL CHECK (price > 0), PRIMARY KEY (supplier, sku));
  CREATE TABLE failed_items (supplier text, sku int, payload jsonb, reason text, run_no int, attempts int DEFAULT 1, first_failed_at timestamptz DEFAULT now(), last_failed_at timestamptz DEFAULT now(), PRIMARY KEY (supplier, sku))`);
const itemsOf = (count, isBad, supplier = '가') => Array.from({ length: count }, (_, i) => ({ supplier, sku: i + 1, price: isBad(i) ? null : 1000 }));
const insert = (items) => send('INSERT INTO products SELECT * FROM unnest($1::text[], $2::int[], $3::int[])',
  [items.map((i) => i.supplier), items.map((i) => i.sku), items.map((i) => i.price)]);
const saved = async (supplier = '가') => (await db.one('SELECT count(*)::int AS n FROM products WHERE supplier = $1', [supplier])).n;
const isValid = (item) => item.price > 0;

const methods = {
  whole: (items) => insert(items).catch(() => {}),
  validate: (items) => insert(items.filter(isValid)),
  halves: (items) => saveAll(items, insert),
  async savepoint(items) {
    await send('BEGIN');
    for (const item of items) {
      await send('SAVEPOINT one');
      await insert([item]).then(() => send('RELEASE SAVEPOINT one'), () => send('ROLLBACK TO SAVEPOINT one'));
    }
    await send('COMMIT');
  },
};

const scenes = {
  async methods() {
    const rows = [];
    for (const method of Object.values(methods)) {
      const cells = [];
      for (const isBad of [(i) => i === 36, (i) => i % 5 !== 0]) {
        await reset();
        sent = 0;
        await method(itemsOf(100, isBad));
        cells.push([await saved(), sent]);
      }
      rows.push(cells);
    }
    return rows;
  },
  // 공급사 셋에서 300개씩, 100개 묶음으로 받는다. 나의 형식이 바뀌어 모두 틀린다.
  async suppliers() {
    const run = async (unit) => {
      await reset();
      const result = {};
      let halted = false;
      for (const supplier of ['가', '나', '다']) {
        const items = itemsOf(300, () => supplier === '나', supplier);
        const seen = { chunk: 0, tried: 0, failed: 0 };
        let stopped = halted;
        while (!stopped && seen.tried < items.length) {
          const chunk = items.slice(seen.tried, seen.tried + 100);
          const good = chunk.filter(isValid);
          if (good.length) await insert(good);
          seen.chunk += 1; seen.tried += chunk.length; seen.failed += chunk.length - good.length;
          seen.last = seen.tried === items.length;
          stopped = unit !== 'none' && shouldStop(seen);
        }
        halted ||= stopped && unit === 'run';
        result[supplier] = { saved: await saved(supplier), failed: stopped, chunks: seen.chunk };
      }
      return result;
    };
    return { none: await run('none'), run: await run('run'), supplier: await run('supplier') };
  },
  async retries() {
    let calls = 0;
    const server = createServer((_, response) => { calls += 1; response.writeHead(503).end(); });
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    const request = async () => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/products`);
      if (!response.ok) throw Object.assign(new Error('실패'), { status: response.status });
    };
    const threeTimes = (work) => async () => {
      for (let i = 1; ; i += 1) {
        try { return await work(); } catch (error) { if (i === 3 || classify(error) !== 'retry') throw error; }
      }
    };
    const count = async (layers) => {
      calls = 0;
      let work = request;
      for (let i = 0; i < layers; i += 1) work = threeTimes(work);
      await work().catch(() => {});
      return calls;
    };
    return [await count(1), await count(2), await count(3)];
  },
  // 겹치는 키는 나누지 않고 넘긴다. 1,000건이 안 되는 공급사도 다 받은 뒤에는 비율로 멈춘다.
  async limits() {
    await reset();
    await insert(itemsOf(1, () => false));
    const duplicate = await saveAll(itemsOf(3, () => false), insert).then(() => 'saved', (error) => error.code);
    const seen = { chunk: 3, tried: 300, failed: 100 };
    return { duplicate, middle: shouldStop(seen), last: shouldStop({ ...seen, last: true }), few: shouldStop({ chunk: 1, tried: 500, failed: 5, last: true }), oneOf50: shouldStop({ chunk: 1, tried: 50, failed: 1, last: true }) };
  },
  async classes() {
    const named = (name) => Object.assign(new Error('x'), { name });
    const errors = [{ status: 429 }, { status: 503 }, { status: 501 }, { code: '40P01' }, named('InvalidItem'), { status: 401 }, named('TypeError')];
    return errors.map((error) => classify(error));
  },
  // 묶음이 되돌아가면 실패 기록도 되돌아가고, 다시 하면 시도 횟수가 는다.
  async failures() {
    await reset();
    const record = (run) => db.rows(FAIL, ['가', 1, { price: null }, '가격 없음', run]);
    const rows = () => db.rows('SELECT run_no, attempts FROM failed_items');
    await db.rows('BEGIN'); await insert(itemsOf(2, () => false).slice(1)); await record(1); await db.rows('ROLLBACK');
    const rolledBack = (await rows()).length + await saved();
    await record(1); await record(2);
    return { rolledBack, rows: await rows() };
  },
  async copy() {
    await db.rows('DROP TABLE IF EXISTS loaded; CREATE TABLE loaded (sku int, price int NOT NULL)');
    const load = async (lines, limit) => {
      await db.rows('TRUNCATE loaded');
      const result = await db.run(`COPY loaded FROM PROGRAM 'printf "${lines.join('\\n')}\\n"' (FORMAT csv, ON_ERROR ignore, REJECT_LIMIT ${limit})`);
      return result.ok ? (await db.one('SELECT count(*)::int AS n FROM loaded')).n : result.code;
    };
    return { type: await load(['1,10', '2,abc', '3,30'], 1), notNull: await load(['1,10', '2,', '3,30'], 1), over: await load(['1,x', '2,abc', '3,30'], 1) };
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
