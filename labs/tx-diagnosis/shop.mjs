// 주문 서버 한 대. 요청의 번호를 DB 세션에 붙이고, 요청이 지나간 자리를 앱의 기록에 남긴다.
// bare면 이름도 번호도 없고, 응답할 때 적는 웹 서버 로그(access)만 있다.
import { openDataSource } from '../tx-common/orm.mjs';
import { tagCode } from './book.mjs';

const TAKE = 'UPDATE stock SET quantity = quantity - 1 WHERE product_id = $1';
const READ = 'SELECT total_amount FROM orders WHERE id = 10';

export const openShop = async ({ poolSize = 5, bare = false } = {}) => {
  const { db, pool } = await openDataSource({ entities: [], poolSize, username: 'shop_app', ...(!bare && { applicationName: 'order-1' }) });
  const tag = bare ? async () => {} : tagCode();
  const last = new Map();
  const errors = [];
  const access = [];
  let count = 0;

  // work는 { id, log }를 받는다. 응답까지 적으므로 끝난 요청과 진행 중인 요청이 갈린다.
  const request = (work, path = '/orders') => {
    count += 1;
    const id = `r${count}`;
    const log = (stage) => last.set(id, stage);
    const from = Date.now();
    const done = () => { log('응답'); access.push({ path, from, to: Date.now() }); };
    log('시작');
    return work({ id, log }).then(done, (error) => { errors.push(error.code ?? error.message); done(); });
  };
  const inTransaction = (id, work) => db.transaction(async (manager) => { await tag(manager, id); await work(manager); });
  const take = (manager, product) => manager.query(TAKE, [product]);

  const orders = {
    // 11장: 받은 manager 대신 주입받은 객체로 조회해 연결을 하나 더 빌린다.
    nested: (product) => request(({ id }) => inTransaction(id, async (manager) => { await take(manager, product); await db.query(READ); })),
    nestedFixed: (product) => request(({ id }) => inTransaction(id, async (manager) => { await take(manager, product); await manager.query(READ); })),
    // 13장: 트랜잭션을 연 채 결제사를 기다린다.
    payInside: (product, pay) => request(({ id, log }) => inTransaction(id, async (manager) => {
      await take(manager, product); log('결제사 호출'); await pay(); log('결제사 응답');
    })),
    payOutside: (product, pay) => request(async ({ id, log }) => {
      await inTransaction(id, (manager) => take(manager, product)); log('결제사 호출'); await pay(); log('결제사 응답');
    }),
    // 9장: 재고부터 줄이고 나머지를 저장한다. work가 락을 쥔 동안의 일이다.
    plain: (product, work = async () => {}) => request(({ id }) => inTransaction(id, async (manager) => { await take(manager, product); await work(id, manager); })),
    // 11장: 앱에서 오류가 났는데 롤백도 반환도 하지 않는다. rollback이면 롤백만 한다.
    leak: (product, { rollback = false } = {}) => request(async ({ id }) => {
      const runner = db.createQueryRunner();
      await runner.startTransaction();
      await tag(runner.manager, id);
      await take(runner.manager, product);
      if (rollback) await runner.rollbackTransaction();
      throw new Error('쿠폰 오류');
    }),
    // 11장: SQL 오류를 잡고 롤백하지 않는다.
    leakAborted: (product) => request(async ({ id }) => {
      const runner = db.createQueryRunner();
      await runner.startTransaction();
      await tag(runner.manager, id);
      await take(runner.manager, product);
      await runner.query('SELECT 1 / 0');
    }),
    closed: (product) => request(async ({ id }) => {
      const runner = db.createQueryRunner();
      try {
        await runner.startTransaction();
        await tag(runner.manager, id);
        await take(runner.manager, product);
        throw new Error('쿠폰 오류');
      } finally { await runner.rollbackTransaction(); await runner.release(); }
    }),
    read: () => request(() => db.query(READ), '/order-list'),
    // 다른 화면의 요청. 연결을 쓰지 않고 정한 만큼 걸린다.
    browse: (work) => request(work, '/products'),
  };
  return { db, pool, bare, last, errors, access, orders };
};
