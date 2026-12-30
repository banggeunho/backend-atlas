// 같은 알림을 무엇으로 가려낼지에 따라 두 번 간 것과 빠진 것을 PostgreSQL의 유일 조건으로 세고, 급한 알림이 기다리는 시간을 셈한다.
import { withSource } from '../flow-common/pg.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/07-notify');
/** 보내 달라는 요청. want는 손님이 받아야 하는 서로 다른 소식 */
const REQUESTS = [
  { id: 1, customer: 7, topic: 'coupon-may', text: '쿠폰 도착', want: 'may' },
  { id: 1, customer: 7, topic: 'coupon-may', text: '쿠폰 도착', want: 'may' },
  { id: 2, customer: 7, topic: 'coupon-may', text: '단골 쿠폰 도착', want: 'may' },
  { id: 3, customer: 7, topic: 'ship-31', text: '배송을 시작했어요', want: 'ship-31' },
  { id: 4, customer: 7, topic: 'ship-32', text: '배송을 시작했어요', want: 'ship-32' },
];
const KEYS = {
  '가려내지 않음': (_, index) => `n-${index}`,
  '요청 번호': ({ id }) => `r-${id}`,
  '손님과 글': ({ customer, text }) => `${customer}-${text}`,
  '손님과 일': ({ customer, topic }) => `${customer}-${topic}`,
};
export const T1 = () => withSource(async (db) => {
  const wanted = new Set(REQUESTS.map(({ want }) => want)).size;
  return Object.entries(KEYS).map(([name, keyOf]) => {
    db.run(`DROP TABLE IF EXISTS sent; ${book.codeOf('보낸 알림을 적는 표')}`);
    const claim = book.codeOf('보내기 전에 자리 잡기');
    const got = REQUESTS.filter((one, index) => db.rows(claim.replace('$1', `'${keyOf(one, index)}'`)).length > 0);
    const kinds = new Set(got.map(({ want }) => want)).size;
    return [name, `${got.length}통`, `${got.length - kinds}통`, `${wanted - kinds}통`];
  });
});
const label = (seconds) => (seconds < 60 ? `${Math.round(seconds)}초` : `${Math.round(seconds / 60)}분`);
export const T2 = async () => {
  const { waitOf } = await book.evaluate('앞에 쌓인 것이 빠지는 시간', {}, ['waitOf']);
  const [EVENT, RATE, URGENT] = [1_000_000, 500, 50];
  return [
    ['한 줄로 차례대로', label(waitOf(EVENT, RATE)), label(waitOf(EVENT, RATE))],
    ['급한 줄에 1초 50건을 떼어 둠', label(waitOf(0, URGENT)), label(waitOf(EVENT, RATE - URGENT))],
  ];
};
