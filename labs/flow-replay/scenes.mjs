// 보관한 구매 기록을 처음부터 다시 처리할 때 화면·탈퇴한 손님·알림이 어떻게 되는지 견준다. 기록은 정한 씨앗으로 만든다.
import { n, seeded } from '../flow-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('data-flow/10-replay');
const [CUSTOMERS, EVENTS, ERASED] = [300, 6_000, 12];
const makeEvents = () => {
  const random = seeded(9);
  return Array.from({ length: EVENTS }, (_, id) => ({ id, customer: Math.floor(random() * CUSTOMERS), amount: 1 + Math.floor(random() * 90) }));
};
const erasedList = new Set(Array.from({ length: ERASED }, (_, index) => index * 25));
const total = (rows) => [...rows.values()].reduce((sum, value) => sum + value, 0);
const percent = (part, whole) => `${Math.round((part / whole) * 100)}%`;

export const T1 = async () => {
  const { replay } = await book.evaluate('기록을 처음부터 다시 처리하기', {}, ['replay']);
  const events = makeEvents();
  const serving = replay(events, { erased: erasedList, send: () => {} });
  const ways = [
    ['쓰던 표를 비우고 그 자리에', { inPlace: true, erased: new Set(), mail: true }],
    ['옆에 만든 뒤 바꿈', { inPlace: false, erased: new Set(), mail: true }],
    ['옆에 만들고 지운 목록 적용, 보내지 않음', { inPlace: false, erased: erasedList, mail: false }],
  ];
  return ways.map(([way, { inPlace, erased, mail }]) => {
    let sent = 0;
    const send = () => { if (mail) sent += 1; };
    const half = replay(events.slice(0, EVENTS / 2), { erased, send: () => {} });
    const done = replay(events, { erased, send });
    const back = [...done.keys()].filter((customer) => erasedList.has(customer)).length;
    return [way, percent(total(inPlace ? half : serving), total(serving)), `${back}명`, `${n(sent)}통`];
  });
};
export const T2 = async () => {
  const { catchUp } = await book.evaluate('따라잡는 데 걸리는 날', {}, ['catchUp']);
  return [2, 5, 20, 100].map((speed) => [`${speed}배`, `${n(Math.round(catchUp(90, speed) * 10) / 10)}일`]);
};
