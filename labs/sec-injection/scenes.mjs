// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 쿼리를 만드는 코드는 원고에서 읽는다.
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('security/10-injection');
const { listSql } = await evaluate(book.codeOf('정렬할 열은 목록에서 고르기'), {}, ['listSql']);
const { likeOf } = await evaluate(book.codeOf('검색어의 특수한 글자를 보통 글자로'), {}, ['likeOf']);
const db = await session('db');
await db.rows(`
  DROP TABLE IF EXISTS product;
  CREATE TABLE product (id int PRIMARY KEY, seller_id int NOT NULL, name text NOT NULL, price int NOT NULL, cost int NOT NULL);
  INSERT INTO product VALUES
    (1, 7, '흰 셔츠', 30000, 9000), (2, 7, 'O''Neil 셔츠', 50000, 8000), (3, 7, '면 100% 셔츠', 20000, 15000),
    (4, 8, '남의 바지', 40000, 11000), (5, 8, '남의 셔츠', 10000, 2000);`);
const outcome = async (sql, params) => {
  const got = await db.run(sql, params);
  return got.ok ? got.rows.map((row) => row.id) : '오류';
};
const inputs = ['흰 셔츠', "O'Neil 셔츠", "' OR '1'='1"];

const SCENES = {
  async value() {
    const rows = [];
    for (const name of inputs) {
      rows.push([
        await outcome(`SELECT id FROM product WHERE seller_id = 7 AND name = '${name}'`),
        await outcome('SELECT id FROM product WHERE seller_id = 7 AND name = $1', [name]),
      ]);
    }
    return rows;
  },
  // 열의 이름을 세 가지로 넣는다. cost는 화면에 보여 주지 않는 원가다.
  async sort() {
    const base = 'SELECT id FROM product WHERE seller_id = 7';
    const rows = [];
    for (const sort of ['price', 'cost']) {
      rows.push([
        await outcome(`${base} ORDER BY ${sort}`),
        await outcome(`${base} ORDER BY $1::text`, [sort]),
        await outcome(listSql({ sort, dir: 'asc' }), [7]),
      ]);
    }
    const list = await outcome(`${base} AND id = ANY($1::int[]) ORDER BY id`, [[1, 3, 5]]);
    return { rows, list, odd: await outcome(listSql({ sort: 'constructor', dir: '; DROP TABLE product' }), [7]) };
  },
  async like() {
    const find = (text) => outcome('SELECT id FROM product WHERE seller_id = 7 AND name LIKE $1 ORDER BY id', [text]);
    return { raw: await find('%100%%'), all: await find('%%%'), safe: await find(likeOf('100%')), none: await find(likeOf('%%')) };
  },
};
report(await SCENES[process.argv[2]]());
process.exit(0);
