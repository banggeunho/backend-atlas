// lab.test.mjs가 컨테이너 안에서 실행하는 장면. SQL은 원고에서 읽는다.
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';
import { pg, report, session } from '../tx-common/session.mjs';

const book = openChapter('security/09-ownership');
const policy = book.codeOf('판매자의 줄만 보이게 하는 정책');
const { asSeller } = await evaluate(book.codeOf('요청마다 판매자를 정하고 돌려주기'), {}, ['asSeller']);
const root = await session('root');
await root.rows(`
  DROP TABLE IF EXISTS orders;
  DROP ROLE IF EXISTS app, owner;
  CREATE ROLE app LOGIN PASSWORD 'lab';
  CREATE ROLE owner LOGIN PASSWORD 'lab';
  CREATE TABLE orders (id int PRIMARY KEY, seller_id int NOT NULL, total int NOT NULL);
  INSERT INTO orders SELECT n, 1 + n % 300, n FROM generate_series(1, 90000) n;
  CREATE INDEX ON orders (seller_id);
  ALTER TABLE orders OWNER TO owner;
  GRANT SELECT, INSERT, UPDATE ON orders TO app;
  ANALYZE orders;`);
const login = (user) => session(user, { user, password: 'lab' });
const seen = async (db, sql, params) => {
  const got = await db.run(sql, params);
  return got.ok ? Number(got.rows[0].n) : '오류';
};
const ALL = 'SELECT count(*) AS n FROM orders';
const pick = (seller) => `SELECT set_config('app.seller', '${seller}', false)`;

const SCENES = {
  async rules() {
    const app = await login('app');
    const before = [await seen(app, `${ALL} WHERE seller_id = 7`), await seen(app, ALL)];
    const [enable, force, create] = policy.split('\n\n');
    await root.rows(enable);
    await root.rows(create);
    const unset = await seen(app, ALL);
    await app.rows(pick(7));
    const mine = await seen(app, ALL);
    const owner = await login('owner');
    await owner.rows(pick(7));
    const asOwner = await seen(owner, ALL);
    await root.rows(force);
    const forced = await seen(owner, ALL);
    const plan = JSON.stringify((await app.rows(`EXPLAIN (FORMAT json) ${ALL}`))[0]);
    const moved = await app.run('UPDATE orders SET seller_id = 8 WHERE id = 6');
    return { before, unset, mine, asOwner, forced, superuser: await seen(root, ALL), active: (await app.rows("SELECT row_security_active('orders') AS on"))[0].on, indexed: /Index (Only )?Scan|Bitmap Index/.test(plan), moved: moved.code };
  },
  // 연결 하나를 돌려 쓰는 풀. 앞 요청은 판매자 7, 뒤 요청은 판매자를 정하지 않는다.
  async pool() {
    await root.rows(policy);
    const pool = new pg.Pool({ user: 'app', password: 'lab', max: 1 });
    // 줄 수와 함께 누구의 줄인지, 오류라면 어떤 오류인지 본다
    const WHOSE = 'SELECT count(*) AS n, array_agg(DISTINCT seller_id) AS sellers FROM orders';
    const loose = async () => {
      const got = await pool.query(WHOSE).catch((error) => ({ code: error.code }));
      return got.code ?? { n: Number(got.rows[0].n), sellers: got.rows[0].sellers };
    };
    const count = async (db) => Number((await db.query(ALL)).rows[0].n);
    const local = [await asSeller(pool, 7, count), await loose()];
    await asSeller(pool, 7, async () => { throw new Error('도중에 멈춤'); }).catch(() => {});
    const broken = await loose();
    await pool.query(pick(7));
    const kept = await loose();
    // 연결에 7이 남은 채 트랜잭션에서 8을 정하면 끝난 뒤 7로 돌아간다
    await asSeller(pool, 8, count);
    const back = await loose();
    await pool.end();
    return { local, broken, kept, back };
  },
};
report(await SCENES[process.argv[2]]());
process.exit(0);
