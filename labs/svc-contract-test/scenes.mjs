// 주문의 응답을 여러 가지로 바꾸고, 어느 테스트가 알려 주는지 본다.
import { isDeepStrictEqual } from 'node:util';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('service-evolution/09-contract-test');
export const { needs, broken } = await book.evaluate('받는 쪽이 쓰는 칸을 적고 견주기', {}, ['needs', 'broken']).catch(() => ({}));
export const { unchecked } = await book.evaluate('배포해도 되는지 묻기', {}, ['unchecked']).catch(() => ({}));

export const NOW = { id: 'ord_7', amount: 33000, status: 'paid', buyer: { name: '김하나' }, memo: '문 앞' };
export const CHANGES = {
  '아무도 안 쓰는 memo를 지움': ({ memo, ...rest }) => rest,
  '칸을 하나 더함': (o) => ({ ...o, coupon: null }),
  'amount를 price로 바꿈': ({ amount, ...rest }) => ({ ...rest, price: amount }),
  'amount를 문자열로 바꿈': (o) => ({ ...o, amount: String(o.amount) }),
  '탈퇴한 손님은 buyer가 null': (o) => ({ ...o, buyer: null }),
  '상태에 새 값을 더함': (o) => ({ ...o, status: 'part_paid' }),
  'amount에서 세금을 뺌': (o) => ({ ...o, amount: 30000 }),
};
// 받는 쪽의 진짜 코드
const LABEL = { paid: '결제됨', sent: '보냄' };
export const CONSUMERS = {
  '정산': (o) => 1000 + o.amount,
  '알림': (o) => `${o.buyer.name}님, 고맙습니다`,
  '화면': (o) => LABEL[o.status].padEnd(4),
};
const tryRun = (work) => { try { return work(); } catch { return '오류'; } };
export const hurt = (response) => Object.entries(CONSUMERS).filter(([, read]) => !isDeepStrictEqual(tryRun(() => read(response)), read(NOW))).map(([name]) => name);
export const T1 = () => Object.entries(CHANGES).map(([name, change]) => {
  const response = change(NOW);
  const broke = hurt(response);
  const told = Object.keys(needs).filter((who) => broken(needs[who], response).length);
  return [name, broke.length ? `${broke.join(', ')} 깨짐` : '괜찮음', isDeepStrictEqual(response, NOW) ? '통과' : '실패', hurt(NOW).length ? '실패' : '통과', told.length ? `실패: ${told.join(', ')}` : '통과'];
});

// 운영에 떠 있는 받는 쪽의 버전이 바뀌면 같은 물음에 답이 달라진다
const CHECKED = new Set([['주문 5', '정산 8'], ['주문 5', '알림 3'], ['주문 6', '정산 9'], ['주문 6', '알림 3']].flatMap(([a, b]) => [`${a} + ${b}`, `${b} + ${a}`]));
export const ASKS = [
  ['주문 6을 배포', '주문 6', ['정산 8', '알림 3']],
  ['주문 5가 떠 있는데 정산 9를 배포', '정산 9', ['주문 5']],
  ['운영이 이미 정산 9일 때 주문 6을 배포', '주문 6', ['정산 9', '알림 3']],
  ['정산 8과 9가 섞여 도는 동안', '주문 6', ['정산 8', '정산 9', '알림 3']],
  ['주문을 5로 되돌림', '주문 5', ['정산 9', '알림 3']],
];
export const T2 = () => ASKS.map(([name, mine, running]) => { const left = unchecked(mine, running, CHECKED); return [name, running.join(', '), left.length ? `안 됨: ${left.join(', ')}` : '됨']; });
