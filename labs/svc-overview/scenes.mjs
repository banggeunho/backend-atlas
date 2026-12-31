// 요구 여섯 가지가 자르는 방법마다 서비스 몇 개를 건드리고, 따로 낼 수 있는지 센다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('service-evolution/00-overview');
const of = (title, names) => book.evaluate(title, {}, names).catch(() => ({}));
export const { couponNew, orderOld } = await of('쿠폰을 먼저 배포한 10분', ['couponNew', 'orderOld']);
export const { couponBoth } = await of('옛 칸을 두고 새 칸을 더하기', ['couponBoth']);

// adds: 옛 코드가 모르고 지나가도 되는 바뀜인가
export const DEMANDS = [
  ['알림 문구를 바꿈', ['알림'], true],
  ['정산을 주마다 함', ['정산'], true],
  ['주문에 선물 메모를 더함', ['주문', '배송'], true],
  ['쿠폰을 두 장까지 씀', ['쿠폰', '주문', '결제'], false],
  ['품절이면 바로 취소함', ['재고', '주문', '결제', '알림'], true],
  ['달러로도 받음', ['주문', '결제', '쿠폰', '정산'], false],
];
const DUTY = { 장바구니: '사기', 주문: '사기', 결제: '사기', 쿠폰: '사기', 재고: '보내기', 배송: '보내기', 정산: '정산', 알림: '알림' };
export const CUTS = { one: () => '큰 서버', tables: (area) => area, duties: (area) => DUTY[area] };
export const touched = (areas, cut) => new Set(areas.map(cut)).size;
const cell = (count, adds) => (count === 1 ? '1개' : `${count}개, ${adds ? '차례로' : '맞춰서'}`);
export const T1 = () => DEMANDS.map(([name, areas, adds]) => [name, ...Object.values(CUTS).map((cut) => cell(touched(areas, cut), adds))]);
