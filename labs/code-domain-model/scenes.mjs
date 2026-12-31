// 처음의 조건문과 전이 표에 모든 상태와 일을 넣어 보고, 네 가지 실수를 TypeScript 컴파일러에 보인다.
import { compile, filesOf } from '../code-common/ts.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/06-domain-model');
const source = (title) => filesOf(book.codeOf(title));
const load = async () => {
  const built = compile(source('갈 수 있는 길을 적은 표'));
  if (built.errors.length) throw new Error(built.errors.join('\n'));
  const module = await built.load('moves.js');
  built.clean();
  return module;
};
export const { MOVES, move } = await load().catch(() => ({}));

// 처음 코드: 고칠 때마다 막을 것을 하나씩 더한 조건문
const FIRST = {
  pay: (s) => s !== 'paid' && 'paid',
  ship: (s) => s !== 'shipping' && s !== 'delivered' && 'shipping',
  arrive: (s) => s === 'shipping' && 'delivered',
  cancel: (s) => s !== 'shipping' && 'canceled',
};
export function pairs() {
  const all = [];
  for (const from of Object.keys(MOVES)) for (const act of Object.keys(FIRST)) all.push({ from, act, right: MOVES[from][act] ?? false, first: FIRST[act](from) });
  return all;
}
const NAMES = { waiting: '결제 전', paid: '결제됨', shipping: '배송 중', delivered: '받음', canceled: '취소됨' };
export const T1 = () => Object.keys(MOVES).map((from) => {
  const mine = pairs().filter((one) => one.from === from);
  const told = (key) => mine.filter((one) => one[key]).map(({ act }) => ({ pay: '결제', ship: '배송', arrive: '도착', cancel: '취소' })[act]).join(', ') || '없음';
  return [NAMES[from], told('right'), told('first')];
});

const SLIPS = [
  ['상태 이름의 오타', (s) => `${s}\nexport const a: Order = { status: 'payed', paidAt: new Date() } as const;`],
  ['결제 전 주문의 결제 시각을 읽음', (s) => `${s}\nexport const b = (o: Order) => o.paidAt;`],
  ['새 상태를 화면에서 빠뜨림', (s) => s.replace("  | { status: 'canceled' }", "  | { status: 'canceled' }\n  | { status: 'held' }")],
  ['취소한 주문을 배송으로 바꿈', (s) => `${s}\nexport let c: Order = { status: 'canceled' };\nc = { status: 'shipping', paidAt: new Date(), trackingNo: '1' };`],
];
export const T2 = () => SLIPS.map(([label, change]) => {
  const built = compile({ 'order.ts': change(source('상태마다 다른 칸')['order.ts']) });
  built.clean();
  return [label, built.errors.length ? '찾음' : '못 찾음'];
});
export const plainErrors = () => { const built = compile(source('상태마다 다른 칸')); built.clean(); return built.errors; };
