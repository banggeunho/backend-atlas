// 쇼핑몰의 1년치 변경 240건(지어낸 기록)을 두고, 원고의 두 셈으로 자르는 선을 견준다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('service-evolution/03-cut-line');
const of = (title, names) => book.evaluate(title, {}, names).catch(() => ({}));
export const { closeness } = await of('두 곳이 함께 바뀐 정도', ['closeness']);
export const { crossing } = await of('선을 넘는 변경의 몫', ['crossing']);

const ALL = ['화면', '처리', '저장'];
const BACK = ['처리', '저장'];
const HISTORY = [
  [22, ['장바구니'], ['화면']], [10, ['장바구니'], ALL], [4, ['장바구니', '쿠폰'], ALL],
  [18, ['주문', '결제', '쿠폰'], ALL], [26, ['주문', '결제'], BACK], [20, ['주문', '쿠폰'], ALL],
  [14, ['주문'], ['화면']], [12, ['결제'], ['처리']], [16, ['재고'], BACK], [22, ['재고', '배송'], ALL],
  [14, ['배송'], ALL], [8, ['주문', '재고'], ['처리']], [24, ['정산'], ALL], [4, ['정산', '결제'], ['저장']],
  [18, ['알림'], ['처리']], [4, ['알림', '배송'], ['처리']], [4, ['알림', '주문'], ['처리']],
];
const placesOf = (areas, layers) => areas.flatMap((area) => layers.map((layer) => ({ area, layer })));
export const CHANGES = HISTORY.flatMap(([count, areas, layers]) => Array(count).fill(placesOf(areas, layers)));
// 한꺼번에 저장되어야 하는 일
export const JOBS = [['주문', '쿠폰', '재고'], ['주문', '결제'], ['주문', '결제', '쿠폰', '재고'], ['재고', '배송'], ['정산'], ['알림'], ['장바구니']]
  .map((areas) => placesOf(areas, ['저장']));
export const AREAS = ['장바구니', '주문', '결제', '쿠폰', '재고', '배송', '정산', '알림'];

const DUTY = { 장바구니: '사기', 주문: '사기', 결제: '사기', 쿠폰: '사기', 재고: '보내기', 배송: '보내기', 정산: '정산', 알림: '알림' };
const apart = (name) => ({ area }) => (area === name ? name : '나머지');
export const CUTS = [
  ['층마다', ({ layer }) => layer], ['테이블마다', ({ area }) => area], ['결제만 따로', apart('결제')],
  ['정산만 따로', apart('정산')], ['하는 일로 넷', ({ area }) => DUTY[area]],
];
const percent = (part) => `${Math.round(part * 100)}%`;
const servicesOf = (cut) => new Set(AREAS.flatMap((area) => placesOf([area], ALL)).map(cut));
const busiest = (cut) => Math.max(...[...servicesOf(cut)].map((name) => CHANGES.filter((places) => places.some((place) => cut(place) === name)).length)) / CHANGES.length;

export const pairs = () => AREAS.flatMap((a, i) => AREAS.slice(i + 1).map((b) => [a, b, closeness(CHANGES, a, b)])).sort((x, y) => y[2] - x[2]);
export const T1 = () => pairs().slice(0, 6).map(([a, b, close]) => [`${a} · ${b}`, `${CHANGES.filter((places) => [a, b].every((name) => places.some(({ area }) => area === name))).length}건`, percent(close)]);
export const T2 = () => CUTS.map(([name, cut]) => [name, `${servicesOf(cut).size}개`, percent(crossing(CHANGES, cut)), `${JOBS.length}개 가운데 ${Math.round(crossing(JOBS, cut) * JOBS.length)}개`, percent(busiest(cut))]);
