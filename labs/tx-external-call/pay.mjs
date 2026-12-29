// 주문 하나를 받다가 정한 자리에서 스스로 SIGKILL로 끝난다. 사용: pay.mjs <멈출 자리> <주문 번호> <키>
// provider 데이터베이스는 주문 DB와 따로 커밋되는 결제사를 대신한다.
import { session } from '../tx-common/session.mjs';
import { oneByOne, openShop } from './shop.mjs';

const [stopAt, id, key] = process.argv.slice(2);
const [conn, provider] = [await session('주문 서버'), await session('결제사', { database: 'provider' })];
const reach = (place) => { if (place === stopAt) process.kill(process.pid, 'SIGKILL'); };
const payments = { charge: async (order) => {
  await provider.rows('INSERT INTO charge VALUES ($1)', [order]);
  reach('부른 뒤');
  return '승인';
} };
await openShop({ transaction: oneByOne(conn), payments, reach }).order({ id: Number(id), key });
process.exit(0);
