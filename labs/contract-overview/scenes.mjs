// 주문 하나를 원고의 두 코드로 보내고, 협력사가 읽은 값을 견준다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('api-contract/00-overview');
const { plain } = await book.evaluate('처음 코드', {}, ['plain']).catch(() => ({}));
const { agreed } = await book.evaluate('약속대로 보내기', {}, ['agreed']).catch(() => ({}));
export { agreed, plain };

export const ORDER = {
  id: 9007199254740993n, amount: 1999, currency: 'USD', at: new Date('2026-12-30T15:30:00Z'),
  name: '가방'.normalize('NFD'), memo: null,
};
const seoulDay = (at) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' }).format(at);
const tail = (id) => `끝이 ${String(id).slice(-3)}`;
const found = (name) => (['가방', '신발'].includes(name) ? '찾음' : '못 찾음');
const memo = (value) => (value === undefined || value === null ? '없음' : `“${value}”`);

export function readPlain(text) {
  const o = JSON.parse(text);
  return [tail(o.id), `${Math.trunc(o.total * 100)}센트`, seoulDay(new Date(`${o.day}T00:00:00Z`)), found(o.name), memo(o.memo)];
}
export function readAgreed(text) {
  const o = JSON.parse(text);
  return [tail(o.id), `${o.paid.amount}센트`, seoulDay(new Date(o.orderedAt)), found(o.name), memo(o.memo)];
}
export const T1 = () => {
  const [a, b] = [readPlain(plain(ORDER)), readAgreed(agreed(ORDER))];
  const sent = [['주문 번호', '끝이 993'], ['19.99달러', '1999센트'], ['서울의 날짜', '12월 31일'], ['이름으로 찾기', '찾음'], ['메모', '없음']];
  return sent.map(([name, right], i) => [name, right, a[i], b[i]]);
};
