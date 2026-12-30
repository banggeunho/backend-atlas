// 하루의 아무 때나 가격을 1,000번 고치고, 세 갈래에서 새 값이 보이기까지 걸린 시간을 센다. 캐시의 기한과 배치의 시각은 정한 값이다.
import { seeded } from '../flow-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('data-flow/00-overview');
const DAY = 86_400;
const label = (seconds) => (seconds < 60 ? `${Math.round(seconds)}초` : seconds < 3600 ? `${Math.round(seconds / 60)}분` : `${Math.round(seconds / 3600)}시간`);
export const waits = async () => {
  const { shownAt } = await book.evaluate('새 값이 보이는 때', {}, ['shownAt']);
  const random = seeded(4);
  const times = Array.from({ length: 1_000 }, () => random() * DAY);
  const ways = { '상품 화면 (캐시, 10분마다 버림)': { every: 600 }, '검색 (변경 로그)': { delay: 2 }, '판매자 통계 (매일 새벽 2시)': { every: DAY, first: 2 * 3600 } };
  return Object.entries(ways).map(([name, way]) => [name, times.map((at) => shownAt(at, way) - at).sort((a, b) => a - b)]);
};
export const T1 = async () => (await waits()).map(([name, list]) => [name, label(list[Math.floor(list.length / 2)]), label(list.at(-1))]);
