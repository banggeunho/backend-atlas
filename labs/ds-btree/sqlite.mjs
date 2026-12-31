// SQLite 테이블(rowid)과 인덱스의 트리 깊이와 페이지 수를 dbstat으로 잰다.
import { DatabaseSync } from 'node:sqlite';

const CREATE = `
  CREATE TABLE product (id INTEGER PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL, price INTEGER NOT NULL);
  CREATE INDEX product_code ON product (code);`;
const STAT = `
  SELECT name, pagetype, count(*) AS pages, sum(ncell) AS cells,
         max(length(path) - length(replace(path, '/', ''))) AS depth,
         min(length(path) - length(replace(path, '/', ''))) AS shallow
  FROM dbstat WHERE name IN ('product', 'product_code') GROUP BY name, pagetype ORDER BY name, pagetype`;

const fill = (db, rows) => {
  const insert = db.prepare('INSERT INTO product VALUES (?, ?, ?, ?)');
  db.exec('BEGIN');
  for (let id = 1; id <= rows; id += 1) insert.run(id, `P${String(id).padStart(11, '0')}`, 'x'.repeat(100), 10_000 + (id % 9_000));
  db.exec('COMMIT');
};

export const measure = (rows, path = ':memory:') => {
  const db = new DatabaseSync(path);
  db.exec(CREATE);
  fill(db, rows);
  const found = db.prepare(STAT).all().map((r) => ({ ...r }));
  const pageSize = db.prepare('PRAGMA page_size').get().page_size;
  const version = db.prepare('SELECT sqlite_version() AS v').get().v;
  db.close();
  return { rows, pageSize, version, found };
};

if (process.argv[1] === import.meta.filename) {
  for (const rows of [10_000, 100_000, 1_000_000]) {
    const { found, ...rest } = measure(rows, `/tmp/product-${rows}.db`);
    console.log(JSON.stringify(rest));
    found.forEach((f) => console.log('  ', JSON.stringify(f)));
  }
}
