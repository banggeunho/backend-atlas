// 석 달 전에 받은 앱의 코드에 바뀐 답을 보내, 그대로인지 멈추는지 틀린 값을 보이는지 센다.
const STATUS = { paid: '결제됨', shipped: '배송 중' };
// 옛 앱. 약속대로 짰지만 바뀔 것을 생각하지 않았다.
export const oldApp = (order) => `${order.id} ${STATUS[order.status].padEnd(1)} ${(order.total + 3000).toLocaleString('en-US')}원 ${order.memo.trim()}`;
const BASE = { id: 'o1', status: 'paid', total: 10000, memo: '문 앞' };
const RIGHT = oldApp(BASE);

const CHANGES = [
  ['새 칸을 더함', { ...BASE, gift: true }],
  ['칸의 이름을 바꿈', (({ total, ...rest }) => ({ ...rest, amount: total }))(BASE)],
  ['숫자를 글자로 바꿈', { ...BASE, total: '10000' }],
  ['비어 있을 수 있게 함', { ...BASE, memo: null }],
  ['상태에 새 값을 더함', { ...BASE, status: 'held' }],
];
const run = (order) => {
  try {
    const seen = oldApp(order);
    return seen === RIGHT ? ['그대로', seen] : ['틀린 값', seen];
  } catch { return ['멈춤', '없음']; }
};
export const T1 = () => CHANGES.map(([label, order]) => {
  const [answer, seen] = run(order);
  return [label, answer, seen.match(/\S+원/)?.[0] ?? seen];
});
