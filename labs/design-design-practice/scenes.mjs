// 한국에서 쓰던 설계를 그대로 일본과 미국에 열 때 깨지는 여섯 곳을, 이 장과 앞 장의 코드로 셈한다. 양은 정한 값이다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/14-design-practice');
const shared = openChapter('system-design/11-shared');
const SEOUL = 'Asia/Seoul';
const LA = 'America/Los_Angeles';
const HOUR = 3_600_000;
const load = async () => ({
  ...(await book.evaluate('그 나라의 날짜와 시각', {}, ['local'])),
  ...(await book.evaluate('통화의 가장 작은 단위로 적기', {}, ['toUnits'])),
  ...(await book.evaluate('멀리 다녀오는 시간', {}, ['travel'])),
  ...(await shared.evaluate('쥐고 있는 연결의 수', {}, ['held'])),
});
const comma = (value) => Math.round(value).toLocaleString('en-US');

export const T1 = async () => {
  const { local, toUnits, travel, held } = await load();
  const later = 40;
  const before = 3 * (held(200, 0.05) + held(600, 0.02)) + later;
  const after = 3 * held(200, 0.05) + 3 * held(600 * 0.2, 0.02) + later;
  const evening = new Date('2027-01-15T20:00:00+09:00');
  const cents = toUnits(12.99, 'USD') * 1_000;
  const rounded = Math.round(12.99) * 1_000;
  const dayStart = new Date('2027-01-15T00:00:00-08:00').getTime();
  const hours = Array.from({ length: 24 }, (_, hour) => new Date(dayStart + hour * HOUR));
  const wrongDay = hours.filter((at) => local(at, SEOUL).slice(0, 10) !== '2027-01-15').length;
  const ownDay = hours.filter((at) => local(at, LA).slice(0, 10) !== '2027-01-15').length;
  return [
    ['주문이 세 배', `연결 ${Math.round(before)}개`, `연결 ${Math.round(after)}개`],
    ['12.99달러 1,000건', `${comma(Math.abs(rounded - cents / 100))}달러 틀림`, '0달러 틀림'],
    ['편의점 결제', `재고 ${comma(600 * 3)}개 묶임`, `재고 ${comma(600)}개 묶임`],
    ['저녁 8시 쿠폰', `LA는 ${local(evening, LA).slice(11)}`, `LA는 ${local(new Date('2027-01-15T20:00:00-08:00'), LA).slice(11)}`],
    ['LA의 하루 매출', `${wrongDay}시간이 다른 날로`, `${ownDay}시간이 다른 날로`],
    ['LA에서 여는 화면', `길에서만 ${comma(travel(9_600, 12))}ms`, `길에서만 ${comma(travel(9_600, 2))}ms`],
  ];
};
export const T2 = async () => {
  const { local } = await load();
  const at = (iso) => new Date(iso);
  return [['도쿄', 'Asia/Tokyo', '1월', '2027-01-15'], ['LA', LA, '1월', '2027-01-15'], ['LA', LA, '7월', '2027-07-15'], ['뉴욕', 'America/New_York', '7월', '2027-07-15']]
    .map(([city, zone, month, day]) => [`${city}, ${month}`, local(at(`${day}T20:00:00+09:00`), zone).slice(11), local(at(`${day}T08:00:00+09:00`), zone).slice(0, 10) === day ? '같은 날' : '하루 전']);
};
