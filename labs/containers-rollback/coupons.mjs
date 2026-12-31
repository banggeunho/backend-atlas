import { DatabaseSync } from 'node:sqlite';

const BASE = `
  CREATE TABLE orders (id INTEGER PRIMARY KEY, amount INTEGER NOT NULL, coupon_id TEXT);
  INSERT INTO orders VALUES (1, 27000, 'WELCOME');`;
const ADD_TABLE = `
  CREATE TABLE order_coupons (order_id INTEGER NOT NULL, coupon_id TEXT NOT NULL);
  INSERT INTO order_coupons SELECT id, coupon_id FROM orders;`;
const DROP_COLUMN = 'ALTER TABLE orders DROP COLUMN coupon_id;';

export const MIGRATIONS = { none: '', add: ADD_TABLE, move: ADD_TABLE + DROP_COLUMN };

export const openShop = (migration) => {
  const db = new DatabaseSync(':memory:');
  db.exec(BASE + MIGRATIONS[migration]);
  return db;
};

export const oldCode = {
  order: (db, id, [first]) => db.prepare('INSERT INTO orders (id, amount, coupon_id) VALUES (?, 24000, ?)').run(id, first),
  couponsOf: (db, id) => [db.prepare('SELECT coupon_id FROM orders WHERE id = ?').get(id).coupon_id],
};

const insertCoupons = (db, id, coupons) => {
  const insert = db.prepare('INSERT INTO order_coupons VALUES (?, ?)');
  coupons.forEach((coupon) => insert.run(id, coupon));
};

const hasColumn = (db) => db.prepare('PRAGMA table_info(orders)').all().some((c) => c.name === 'coupon_id');

export const tableCouponsOf = (db, id) =>
  db.prepare('SELECT coupon_id FROM order_coupons WHERE order_id = ?').all(id).map((r) => r.coupon_id);

// 컬럼을 남긴 배포에서는 옛 버전도 읽을 수 있게 첫 쿠폰을 옛 컬럼에도 적는다.
export const newCode = {
  order: (db, id, coupons) => {
    if (hasColumn(db)) oldCode.order(db, id, coupons);
    else db.prepare('INSERT INTO orders (id, amount) VALUES (?, 24000)').run(id);
    insertCoupons(db, id, coupons);
  },
  couponsOf: (db, id) => {
    const coupons = tableCouponsOf(db, id);
    return coupons.length || !hasColumn(db) ? coupons : oldCode.couponsOf(db, id).filter(Boolean);
  },
};

// 옛 버전이 모두 빠진 뒤에 실행한다. 다시 실행해도 같은 쿠폰을 두 번 옮기지 않는다.
export const moveMissingCoupons = (db) => db.exec(`
  INSERT INTO order_coupons
  SELECT id, coupon_id FROM orders
  WHERE coupon_id IS NOT NULL AND id NOT IN (SELECT order_id FROM order_coupons);`);

// 옛 컬럼에 함께 적지 않으면 되돌린 코드가 쿠폰을 하나도 보지 못한다.
export const readWithoutDualWrite = () => {
  const db = openShop('add');
  db.exec('INSERT INTO orders (id, amount) VALUES (2, 24000)');
  insertCoupons(db, 2, ['WELCOME', 'SPRING']);
  return oldCode.couponsOf(db, 2);
};

const attempt = (work) => {
  try {
    return { ok: true, value: work() };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

// 새 버전이 쿠폰 두 장짜리 주문을 받은 뒤 코드만 옛 버전으로 되돌린다.
export const rollBackCode = (migration) => {
  const db = openShop(migration);
  newCode.order(db, 2, ['WELCOME', 'SPRING']);
  return {
    newOrder: attempt(() => { oldCode.order(db, 3, ['WELCOME']); return 'ok'; }),
    readTwoCoupons: attempt(() => oldCode.couponsOf(db, 2)),
    stored: newCode.couponsOf(db, 2),
  };
};

// 새 테이블을 만든 뒤에 옛 버전이 저장한 주문을 새 버전이 읽는다.
export const readOldOrder = () => {
  const db = openShop('add');
  oldCode.order(db, 2, ['WELCOME']);
  return { tableOnly: tableCouponsOf(db, 2), withColumn: newCode.couponsOf(db, 2) };
};
