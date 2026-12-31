// 장면 하나를 실행하고 결과를 JSON 한 줄로 적는다. 사용: node scenes.mjs <장면> [decorator|schema]
import { EntitySchema, openDataSource, typeorm } from '../tx-common/orm.mjs';
import { outcome, report, session, waitUntil } from '../tx-common/session.mjs';
import * as book from './book.mjs';

const [, , sceneName, mapping = 'decorator'] = process.argv;
const schemaEntity = () => {
  class Product {}
  const entity = new EntitySchema({ name: 'Product', target: Product, tableName: 'product', columns: {
    id: { type: 'bigint', primary: true }, name: { type: 'text' }, price: { type: 'int' }, version: { type: 'int', version: true } } });
  return { Product, entity };
};
const decoratorEntity = () => {
  const Product = book.decoratedEntity(typeorm);
  return { Product, entity: Product };
};
const { Product, entity } = { schema: schemaEntity, decorator: decoratorEntity }[mapping]();
class Stock {}
const stockEntity = new EntitySchema({ name: 'Stock', target: Stock, tableName: 'stock', columns: {
  productId: { name: 'product_id', type: 'bigint', primary: true }, quantity: { type: 'int' }, version: { type: 'int', version: true } } });

class Option {}
const optionEntity = new EntitySchema({ name: 'Option', target: Option, tableName: 'product_option', columns: {
  id: { type: 'bigint', primary: true }, productId: { name: 'product_id', type: 'bigint' }, label: { type: 'text' } } });

const options = { entities: [entity, stockEntity, optionEntity], poolSize: 5, extra: { lock_timeout: 5000 } };
const watch = await session('watch');
const { db, sent } = await openDataSource(options);
const products = db.getRepository(Product);

const row = () => watch.one('SELECT name, price, version FROM product WHERE id = 1');
const reset = async () => {
  await watch.rows('TRUNCATE product, stock, cart_item, product_option');
  await watch.rows(`INSERT INTO product (id, created_at, seller_id, brand_id, category_id, price, name) VALUES (1, now(), 1, 1, 1, 10000, '옛 이름')`);
  await watch.rows(`INSERT INTO product_option VALUES (1, 1, '빨강')`);
  await watch.rows('INSERT INTO stock (product_id, updated_at, warehouse_id, quantity) VALUES (1, now(), 1, 1)');
};
// 같은 서버의 다른 DB에서 같은 이름의 테이블에 숫자로 버전을 쓴다.
const savedInOtherDatabase = async (find) => {
  await watch.rows('CREATE DATABASE other_shop');
  const other = await session('other', { database: 'other_shop' });
  await other.rows('CREATE TABLE product (id int, version int)');
  await other.rows('UPDATE "product" SET "version" = $1 WHERE id = 1', [5]);
  await other.end();
  const found = await find();
  await watch.rows('DROP DATABASE other_shop');
  return found;
};
const failure = (promise) => promise.then(() => null, (e) => ({ type: e.constructor.name, code: e.code ?? null, message: e.message }));

// 별칭과 따옴표를 걷고 매개변수를 채워 원고에 적은 SQL과 견준다.
const literal = (value) => value === null ? 'NULL' : (typeof value === 'number' || /^\d+$/.test(value) ? String(value) : `'${value}'`);
const plain = ({ text, params }) => text.replace(/ AS "Product_\w+"/g, '').replace(/FROM "product" "Product"/, 'FROM product')
  .replace(/"Product"\./g, '').replace(/"/g, '').replace(/\$(\d+)/g, (_, n) => literal(params[n - 1]));
const recorded = async (work) => {
  sent.length = 0;
  const value = await work();
  return { value, sql: sent.map(plain) };
};

// 화면은 받은 값을 JSON으로 들고 있다가 그대로 돌려보낸다.
const overHttp = (value) => JSON.parse(JSON.stringify(value));
const form = new (book.formService())(products);
const openScreen = async () => overHttp(await form.open('1'));
const firstSaves = async (screen) => form.submit({ ...screen, price: 12_000 });
const locked = new (book.lockedService({ Product }))(db);
// 원고의 코드에 옵션 저장을 더한 것과, 상품을 save(now)로 저장해 버전이 오르지 않는 틀린 모양.
const withOption = (source) => book.replaceOnce(source, '// 옵션도 여기에서 m으로 저장한다', `await m.update(Option, { id: '1' }, { label: form.option });`);
const bySave = (source) => book.replaceOnce(source, /await m\.update\(Product,\s*\{ id \}, (\{ name, price \})\);/, 'await m.save(Object.assign(now, $1));');
const optionServices = {
  update: new (book.lockedService({ Product, Option }, withOption))(db),
  save: new (book.lockedService({ Product, Option }, (source) => bySave(withOption(source))))(db),
};
const rename = new (book.renameService())(products);
const discount = (seen) => products.update({ id: '1', version: seen.version }, { price: 9_000 });

const WAYS = {
  whole: (screen) => form.submit({ ...screen, name: '새 이름' }),
  untouched: (screen) => form.submit(screen),
  partial: () => products.save({ id: '1', name: '새 이름' }),
  partialWithVersion: ({ version }) => products.save({ id: '1', name: '새 이름', version }),
  update: ({ version }) => rename.rename('1', version, '새 이름'),
  locked: (screen) => locked.submit({ ...screen, name: '새 이름' }),
};

// save()가 지금의 행을 다시 읽고 트랜잭션을 열기 직전에 멈춘다.
const holdBeforeUpdate = () => {
  const held = [];
  const subscriber = { beforeTransactionStart: () => new Promise((resolve) => held.push(resolve)) };
  db.subscribers.push(subscriber);
  return {
    async start(save) {
      const n = held.length;
      const saving = save();
      await waitUntil(() => held.length === n + 1, '다시 읽고 멈춤');
      return async () => { held[n](); await saving; };
    },
    stop: () => db.subscribers.splice(db.subscribers.indexOf(subscriber), 1),
  };
};
const overlap = async (secondChange, order) => {
  await reset();
  const [a, b] = [await openScreen(), await openScreen()];
  const hold = holdBeforeUpdate();
  const { sql } = await recorded(async () => {
    const first = await hold.start(() => form.submit({ ...a, price: 12_000 }));
    const second = await hold.start(() => form.submit({ ...b, ...secondChange }));
    for (const write of order === 'firstLast' ? [second, first] : [first, second]) await write();
  });
  hold.stop();
  return { row: await row(), sql };
};

const together = async (saves) => {
  await reset();
  const [a, b] = [await openScreen(), await openScreen()];
  const holder = await session('holder');
  await holder.rows('BEGIN');
  await holder.rows('SELECT 1 FROM product WHERE id = 1 FOR UPDATE');
  const saving = saves(a, b).map(failure);
  await waitUntil(async () => (await watch.one(
    `SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock'`)).n === 2, '둘 다 기다림');
  await holder.rows('COMMIT');
  const errors = (await Promise.all(saving)).map((e) => e?.message ?? null);
  await holder.end();
  return { errors, row: await row() };
};

const lockOptions = [
  { mode: 'pessimistic_read' }, { mode: 'for_key_share' }, { mode: 'pessimistic_write' }, { mode: 'for_no_key_update' },
  { mode: 'pessimistic_write', onLocked: 'nowait' }, { mode: 'pessimistic_write', onLocked: 'skip_locked' }];
const readLocked = (lock) => db.transaction((m) => m.findOne(Product, { where: { id: '1' }, lock }));

const scenes = {
  // 둘째의 저장 방법마다: 보낸 SQL, 남은 행, 버전 1을 들고 있던 셋째의 결과
  async ways() {
    const results = {};
    for (const [name, save] of Object.entries(WAYS)) {
      await reset();
      const [a, b, c] = [await openScreen(), await openScreen(), await openScreen()];
      await firstSaves(a);
      const before = await row();
      const { value: error, sql } = await recorded(() => failure(save(b)));
      const after = await row();
      const { value: third, sql: thirdSql } = await recorded(() => discount(c));
      results[name] = { before, sql, error, after, third: third.affected, thirdSql, last: await row() };
    }
    return results;
  },
  // 겹치지 않은 저장
  async alone() {
    await reset();
    const screen = await openScreen();
    const changed = await recorded(() => form.submit({ ...screen, price: 12_000 }));
    const same = await recorded(async () => form.submit(await openScreen()));
    const only = await row();
    await reset();
    const renamed = await recorded(async () => form.submit({ ...(await openScreen()), name: '새 이름' }));
    return { changed: changed.sql, same: same.sql, row: only, renamed: renamed.sql };
  },
  async fresh() {
    await reset();
    await firstSaves(await openScreen());
    const results = {};
    for (const way of ['update', 'locked']) {
      const screen = await openScreen();
      results[way] = { ...(await recorded(() => failure(WAYS[way](screen)))), row: await row() };
    }
    await watch.rows('DELETE FROM product_option');
    await watch.rows('DELETE FROM product');
    results.deleted = await failure(WAYS.update({ version: 3 }));
    return results;
  },
  async overlap() {
    const other = { name: '새 이름' }, same = { price: 11_000 };
    return {
      other: await overlap(other, 'secondLast'), otherReversed: await overlap(other, 'firstLast'),
      same: await overlap(same, 'secondLast'), sameReversed: await overlap(same, 'firstLast'),
    };
  },
  async optimistic() {
    await reset();
    const seen = await openScreen();
    const lock = { mode: 'optimistic', version: seen.version };
    let sql;
    await db.transaction(async (m) => {
      const mine = await m.findOneOrFail(Product, { where: { id: '1' }, lock });
      await firstSaves(await openScreen());
      mine.name = '새 이름';
      ({ sql } = await recorded(() => m.save(mine)));
    });
    const after = await row();
    await reset();
    await firstSaves(await openScreen());
    const stale = await recorded(() => failure(products.findOne({ where: { id: '1' }, lock })));
    return { sql, after, stale };
  },
  // 두 화면이 상품은 그대로 두고 같은 옵션만 고친다.
  async optionOnly() {
    const results = {};
    for (const [name, service] of Object.entries(optionServices)) {
      await reset();
      const [a, b] = [await openScreen(), await openScreen()];
      const first = await failure(service.submit({ ...a, option: '첫째 옵션' }));
      const second = await failure(service.submit({ ...b, option: '둘째 옵션' }));
      results[name] = { first, second: second?.message ?? null, row: await row(), option: (await watch.one('SELECT label FROM product_option')).label };
    }
    return results;
  },
  // 버전을 올리지 않는 SQL이 가격을 고친 뒤, 옛 화면이 두 방법으로 저장한다.
  async rawSql() {
    const results = {};
    for (const [set, raw] of [['그대로', ''], ['올림', ', version = version + 1']]) {
      for (const way of ['update', 'locked']) {
        await reset();
        const screen = await openScreen();
        await watch.rows(`UPDATE product SET price = 12000${raw} WHERE id = 1`);
        const error = await failure(WAYS[way](screen));
        results[`${set} ${way}`] = { error: error?.message ?? null, row: await row() };
      }
    }
    return results;
  },
  // 화면을 연 조회가 다른 트랜잭션이면 REPEATABLE READ도 옛 객체를 막지 못한다.
  async repeatable() {
    await reset();
    const [a, b] = [await openScreen(), await openScreen()];
    await firstSaves(a);
    const error = await failure(db.transaction('REPEATABLE READ', (m) => m.save(Product, { ...b, name: '새 이름' })));
    return { error, row: await row() };
  },
  // 두 저장이 같은 행에서 함께 기다리게 한 뒤 푼다. 뒤의 것은 새 버전을 만난다.
  async lockedTogether() {
    return together((a, b) => [locked.submit({ ...a, price: 12_000 }), locked.submit({ ...b, name: '새 이름' })]);
  },
  async updatedTogether() {
    return together((a, b) => [rename.rename('1', a.version, '첫째 이름'), rename.rename('1', b.version, '둘째 이름')]);
  },
  async nullValue() {
    await reset();
    const { value, sql } = await recorded(() => failure(products.save({ id: '1', name: null })));
    return { error: value, sql };
  },
  // 식별자가 없는 새 행에 update()를 부른다.
  async updateWithoutId() {
    await reset();
    return { error: await failure(products.update({ id: undefined }, { name: '새 이름' })), row: await row() };
  },
  // 기다린 뒤 앞의 저장이 커밋되면 REPEATABLE READ는 40001로 끝난다.
  async waitedRepeatable() {
    const results = {};
    for (const way of ['update', 'locked']) {
      await reset();
      await watch.rows('BEGIN');
      await watch.rows('UPDATE product SET price = 12000, version = version + 1 WHERE id = 1');
      const pending = failure(db.transaction('REPEATABLE READ', async (m) => {
        await m.query('SELECT 1 FROM stock');
        if (way === 'update') return m.update(Product, { id: '1', version: 1 }, { name: '새 이름' });
        return m.findOneOrFail(Product, { where: { id: '1' }, lock: { mode: 'for_no_key_update' } });
      }));
      await waitUntil(async () => (await watch.one('SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted')).n > 0, '뒤의 저장이 기다림');
      await watch.rows('COMMIT');
      results[way] = (await pending)?.code ?? null;
    }
    return results;
  },
  // 다른 테이블의 저장은 진단에 섞이지 않고, 숫자를 직접 적은 SQL은 나온다.
  async diagnosisMixed() {
    const find = async () => (await watch.rows(book.codeOf('버전을 숫자로 쓴 저장 찾기'))).length;
    await reset();
    await watch.rows('SELECT pg_stat_statements_reset()');
    await db.query('UPDATE "stock" SET "version" = $1 WHERE product_id = 1', [5]);
    const otherTable = await find();
    const otherDatabase = await savedInOtherDatabase(find);
    await db.query('UPDATE "product" SET "version" = 5 WHERE "id" = 1');
    return { otherTable, otherDatabase, handWritten: await find() };
  },
  async lockModes() {
    await reset();
    const results = {};
    for (const lock of lockOptions) {
      const { sql } = await recorded(() => readLocked(lock));
      results[[lock.mode, lock.onLocked].filter(Boolean).join(' ')] = sql[1].split('LIMIT 1 ')[1];
    }
    const outside = await failure(products.findOne({ where: { id: '1' }, lock: { mode: 'pessimistic_write' } }));
    return { results, outside };
  },
  // 잠근 상품을 외래 키로 가리키는 행을 넣을 수 있는지
  async foreignKey() {
    await reset();
    const insertWhile = (mode) => db.transaction(async (m) => {
      await m.findOneOrFail(Product, { where: { id: '1' }, lock: { mode } });
      await watch.rows('SET lock_timeout = 300');
      return outcome(watch.client.query('INSERT INTO cart_item VALUES (1)'));
    });
    return { write: await insertWhile('pessimistic_write'), noKey: await insertWhile('for_no_key_update') };
  },
  async stock() {
    await reset();
    const take = book.takeOne({ Stock });
    const attempt = () => recorded(() => failure(take(db.manager, '1')));
    const [enough, soldOut] = [await attempt(), await attempt()];
    return { enough, soldOut, stock: await watch.one('SELECT quantity, version FROM stock') };
  },
  async isolation() {
    await reset();
    const show = async (m) => (await m.query('SHOW transaction_isolation'))[0].transaction_isolation;
    const seen = {};
    const inner = await recorded(() => book.nested()(db, async (m) => { seen.inner = await show(m); }));
    const outer = await recorded(() => db.transaction('REPEATABLE READ', async (m) => { seen.outer = await show(m); }));
    return { seen, inner: inner.sql, outer: outer.sql };
  },
  // 콜백 안에서 dataSource로 연 트랜잭션은 바깥이 롤백해도 남는다.
  async separate() {
    await reset();
    const pid = async (m) => (await m.query('SELECT pg_backend_pid() AS pid'))[0].pid;
    let same, level;
    await failure(db.transaction(async (outer) => {
      await db.transaction('REPEATABLE READ', async (m) => {
        level = (await m.query('SHOW transaction_isolation'))[0].transaction_isolation;
        same = (await pid(outer)) === (await pid(m));
        await m.update(Product, { id: '1' }, { price: 9_000 });
      });
      throw new Error('바깥의 실패');
    }));
    return { same, level, row: await row() };
  },
  async savepoint() {
    await reset();
    const { sql } = await recorded(() => db.transaction(async (outer) => {
      await outer.update(Product, { id: '1' }, { price: 9_000 });
      await failure(outer.transaction(async (inner) => {
        await inner.update(Product, { id: '1' }, { name: '새 이름' });
        await inner.query('SELECT 1 / 0');
      }));
    }));
    return { sql, row: await row() };
  },
  async defaultIsolation() {
    await reset();
    const other = await openDataSource({ ...options, isolationLevel: 'REPEATABLE READ' });
    await other.db.getRepository(Product).save({ id: '1', price: 12_000 });
    const sql = other.sent.map(plain);
    await other.db.destroy();
    return { sql };
  },
  // 롤백한 뒤에도 객체에는 저장하려던 값과 올라간 버전이 남는다.
  async memory() {
    await reset();
    const mine = await products.findOneByOrFail({ id: '1' });
    mine.price = 9_000;
    await failure(db.transaction(async (m) => { await m.save(mine); throw new Error('다른 저장의 실패'); }));
    const [object, afterRollback] = [overHttp(mine), await row()];
    await products.update({ id: '1' }, { name: '남이 고친 이름' });
    const beforeRetry = await row();
    const { sql } = await recorded(() => db.transaction((m) => m.save(mine)));
    return { object, afterRollback, beforeRetry, sql, last: await row() };
  },
  // 정상인 저장만 있을 때는 비어 있고, 옛 객체를 저장하면 그 문장만 나온다.
  async diagnosis() {
    const find = async () => (await watch.rows(book.codeOf('버전을 숫자로 쓴 저장 찾기'))).map(({ calls, query }) => ({ calls: Number(calls), query }));
    await reset();
    await watch.rows('SELECT pg_stat_statements_reset()');
    await firstSaves(await openScreen());
    await WAYS.partial();
    await failure(WAYS.update({ version: 1 }));
    await WAYS.locked(await openScreen());
    const healthy = await find();
    const stale = await openScreen();
    await form.submit({ ...stale, price: 13_000 });
    await WAYS.whole(stale);
    const staleFound = await find();
    // 롤백한 뒤 아무도 고치지 않은 행에 같은 객체를 다시 저장해도 나온다.
    await reset();
    await watch.rows('SELECT pg_stat_statements_reset()');
    const mine = await products.findOneByOrFail({ id: '1' });
    mine.price = 9_000;
    await failure(db.transaction(async (m) => { await m.save(mine); throw new Error('다른 저장의 실패'); }));
    await db.transaction((m) => m.save(mine));
    return { healthy, stale: staleFound, retried: await find() };
  },
};

report(await scenes[sceneName]());
process.exit(0);
