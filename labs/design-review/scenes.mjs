// 알림을 넘기는 네 후보를 요구로 거르고 한 달에 드는 돈으로 고른다. 후보의 값은 모두 정한 값이다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/13-review');
const OPTIONS = [
  { name: '주문 DB의 표', perSecond: 300, late: 2, keeps: true, fee: 0, hours: 2 },
  { name: 'Redis 목록', perSecond: 5_000, late: 0.1, keeps: false, fee: 15, hours: 5 },
  { name: '맡기는 대기열', perSecond: 3_000, late: 1, keeps: true, fee: 5, hours: 3 },
  { name: 'Kafka', perSecond: 100_000, late: 0.1, keeps: true, fee: 90, hours: 20 },
];
const load = async () => ({ ...(await book.evaluate('요구를 지키는 후보만 남기기', {}, ['fits'])), ...(await book.evaluate('한 달에 드는 돈', {}, ['monthly'])) });
export const T1 = async () => {
  const { fits, monthly } = await load();
  return [50, 500, 5_000].map((perSecond) => {
    const left = OPTIONS.filter((option) => fits(option, { perSecond, late: 5, keeps: true }));
    const best = left.toSorted((a, b) => monthly(a) - monthly(b))[0];
    return [`초당 ${perSecond.toLocaleString('en-US')}건`, left.map(({ name }) => name).join(', '), best.name];
  });
};
export const T2 = async () => {
  const { monthly } = await load();
  return OPTIONS.map((option) => [option.name, `${option.fee}만 원`, `${option.hours}시간`, `${monthly(option)}만 원`]);
};
