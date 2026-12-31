// 편의점 결제 주문에 입금·기한 지남·취소가 여러 차례로 도착할 때 주문이 어디에서 끝나는지 견준다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/02-late-payment');
const ORDERS = [
  ['기한 안에 입금', ['paid']],
  ['기한이 지나고 입금 없음', ['expired']],
  ['기한이 지난 뒤 입금 알림', ['expired', 'paid']],
  ['취소한 뒤 입금 알림', ['canceled', 'paid']],
  ['같은 입금 알림이 두 번', ['paid', 'paid']],
  ['입금 뒤 기한 작업이 늦게 돎', ['paid', 'expired']],
];
const NAMES = { waiting: '입금 기다림', ready: '배송 준비', closed: '닫힘', refund: '돌려줄 돈 있음' };
const walk = (next, events) => { let state = 'waiting'; for (const event of events) state = next(state, event); return NAMES[state]; };
/** 처음 설계: 알림이 오면 지금 상태를 보지 않고 그대로 바꾼다 */
const first = (state, event) => ({ paid: 'ready', expired: 'closed', canceled: 'closed' })[event];
export const T1 = async () => {
  const { next } = await book.evaluate('지금 상태를 보고 다음 상태 정하기', {}, ['next']);
  return ORDERS.map(([name, events]) => [name, walk(first, events), walk(next, events)]);
};
