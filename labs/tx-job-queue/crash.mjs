// 주문과 작업을 저장하다가 정한 자리에서 스스로 SIGKILL로 끝난다. 사용: crash.mjs <방법> <멈출 자리> <주문 번호>
// queue 데이터베이스는 주문 DB와 따로 커밋되는 작업 큐를 대신한다.
import { session } from '../tx-common/session.mjs';
import { problemCode, statements } from './book.mjs';

const [method, stopAt, id] = process.argv.slice(2);
const shop = await session('주문 서버');
const queue = await session('작업 큐', { database: 'queue' });
const reach = (place) => { if (place === stopAt) process.kill(process.pid, 'SIGKILL'); };

const ORDER = `INSERT INTO orders VALUES ($1::bigint, 42, now(), now(), 1, 30000, 'paid', 'ORD-' || ($1::bigint)::text)`;
const order = { id };
const mailQueue = { add: (_, { orderId }) => queue.rows('INSERT INTO task VALUES ($1)', [orderId]) };
const transaction = async (work) => {
  await shop.rows('BEGIN');
  await work({ insert: (_, saved) => shop.rows(ORDER, [saved.id]) });
  reach('커밋 전');
  await shop.rows('COMMIT');
  reach('커밋 뒤');
};

const METHODS = {
  after: () => problemCode()({ transaction }, mailQueue, order),
  before: () => transaction(async (manager) => {
    await manager.insert(null, order);
    await mailQueue.add('order-mail', { orderId: id });
  }),
  together: async () => {
    const [begin, saveOrder, saveJob, commit] = statements('주문과 작업을 함께 저장하기').map((sql) => sql.replaceAll('900001', id));
    for (const sql of [begin, saveOrder, saveJob]) await shop.rows(sql);
    reach('커밋 전');
    await shop.rows(commit);
    reach('커밋 뒤');
  },
};
await METHODS[method]();
process.exit(0);
