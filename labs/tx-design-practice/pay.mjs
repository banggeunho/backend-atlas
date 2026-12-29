// 주문 하나를 받다가 정한 자리에서 스스로 SIGKILL로 끝난다. 사용: pay.mjs <멈출 자리> <요청 JSON> <틀린 설계>
import { session } from '../tx-common/session.mjs';
import { openPool, openShop } from './shop.mjs';

const [stopAt, request, flaw] = process.argv.slice(2);
const provider = await session('결제사', { database: 'provider' });
const reach = (place) => { if (place === stopAt) process.kill(process.pid, 'SIGKILL'); };
const payments = { charge: async (id) => {
  await provider.rows('INSERT INTO charge VALUES ($1)', [id]);
  reach('부른 뒤');
  return '승인';
} };
await openShop({ ...openPool(1), payments, reach, flaw }).order(JSON.parse(request));
process.exit(0);
