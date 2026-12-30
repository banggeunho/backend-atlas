// 가격을 한꺼번에 고치고 되돌린다. 컨테이너 안에서 쓴다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const [scene] = process.argv.slice(2);
const db = await session('fixer');
const book = openChapter('reliability/09-bulk-fix');
const [MAKE, CHECK, WRITE, UNDO] = ['고칠 목록 만들기', '목록을 숫자로 확인하기', '목록대로 한 묶음 쓰기', '우리가 바꾼 것만 되돌리기'].map((title) => book.codeOf(title));

// 상품 2만 가지 가운데 짝수 번호 만 가지가 가을 할인 대상이다.
const fill = async () => {
  await db.rows('DROP TABLE IF EXISTS product, price_fix, saved');
  await db.rows('CREATE TABLE product (id int PRIMARY KEY, sale text, price int NOT NULL, version int NOT NULL DEFAULT 1)');
  // 누가 고치든 변경 번호가 오른다.
  await db.rows('CREATE OR REPLACE FUNCTION bump() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.version := OLD.version + 1; RETURN NEW; END $$');
  await db.rows('CREATE TRIGGER product_version BEFORE UPDATE ON product FOR EACH ROW EXECUTE FUNCTION bump()');
  await db.rows(`INSERT INTO product (id, sale, price) SELECT i, CASE WHEN i % 2 = 0 THEN 'autumn' END, 5000 + (i * 7919 % 900) * 100 FROM generate_series(1, 20000) i`);
  await db.rows('ANALYZE product');
};
const count = async (sql) => (await db.one(`SELECT count(*)::int AS n FROM product ${sql}`)).n;
// 사고가 난 뒤 담당자가 300가지를 손으로 고치고 새 상품 50가지를 넣는다.
const meanwhile = async () => {
  await db.rows('UPDATE product SET price = 77 + id WHERE id <= 600 AND id % 2 = 0');
  await db.rows(`INSERT INTO product (id, sale, price) SELECT i, NULL, 9900 FROM generate_series(20001, 20050) i`);
};
const drain = async (sql, state, batches = 0) => {
  const { n } = await db.one('SELECT count(*)::int AS n FROM price_fix WHERE state = $1', [state]);
  if (n === 0) return batches;
  await db.rows(sql);
  return drain(sql, state, batches + 1);
};
const writeAll = () => drain(WRITE, 'todo');
const undoAll = () => drain(UNDO, 'applied');
const states = async () => Object.fromEntries((await db.rows('SELECT state, count(*)::int AS n FROM price_fix GROUP BY state')).map(({ state, n }) => [state, n]));
const BROKEN = MAKE.replace('price::bigint * 90 / 100', 'price::bigint * (90 / 100)');

const scenes = {
  undo: async () => {
    const ways = {
      divide: 'UPDATE product SET price = price * 100 / 90 WHERE sale = \'autumn\' AND price = 0',
      backup: 'DELETE FROM product; INSERT INTO product SELECT * FROM saved',
      list: 'UPDATE product p SET price = f.before FROM price_fix f WHERE p.id = f.id',
      ours: null,
    };
    const seen = {};
    for (const [name, sql] of Object.entries(ways)) {
      await fill();
      await db.rows('CREATE TABLE saved AS TABLE product');
      await db.rows(BROKEN);
      await writeAll();
      await meanwhile();
      if (sql) await db.client.query(sql);
      if (!sql) await undoAll();
      seen[name] = {
        zero: await count('WHERE price = 0'),
        edits: 300 - await count('WHERE id <= 600 AND id % 2 = 0 AND price = 77 + id'),
        fresh: 50 - await count('WHERE id > 20000'),
        // 담당자가 손대지 않은 상품 가운데 옛 가격과 다른 것
        wrong: await count('p JOIN saved s USING (id) WHERE NOT (id <= 600 AND id % 2 = 0) AND p.price <> s.price'),
      };
    }
    return seen;
  },
  guards: async () => {
    const lists = { right: MAKE, all: MAKE.replace(/\n WHERE sale = 'autumn'/, ''), zero: BROKEN, late: MAKE };
    const seen = {};
    for (const [name, make] of Object.entries(lists)) {
      await fill();
      await db.rows(make);
      const checked = await db.one(CHECK);
      if (name === 'late') await meanwhile();
      const batches = await writeAll();
      seen[name] = { ...checked, batches, skipped: (await db.one('SELECT count(*)::int AS n FROM price_fix WHERE state = \'skipped\'')).n };
    }
    return seen;
  },
  // 우리가 쓴 뒤 담당자가 바꿨다가 같은 값으로 다시 정한 상품은 되돌리지 않는다. 한 번 더 돌려도 그대로다.
  again: async () => {
    await fill();
    await db.rows(MAKE);
    await db.rows("UPDATE product SET sale = NULL WHERE id = 4");
    await writeAll();
    const { price } = await db.one('SELECT price FROM product WHERE id = 2');
    await db.rows('UPDATE product SET price = 8000 WHERE id = 2');
    await db.rows('UPDATE product SET price = $1 WHERE id = 2', [price]);
    const [written, twice] = [await states(), await writeAll()];
    await undoAll();
    return { written, twice, undone: await states(), kept: (await db.one('SELECT price FROM product WHERE id = 2')).price === price };
  },
};
report(await scenes[scene]());
await db.end();
