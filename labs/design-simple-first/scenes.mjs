// 서버 한 대에 앱과 DB를 두고 하루 요청을 늘리며 무엇이 먼저 차는지 계산한다. 요청 하나가 쓰는 양과 한도는 모두 정한 값이다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/01-simple-first');
const USE = { '앱의 CPU': 0.010, 'DB 연결': 0.040, 'DB의 디스크 읽기': 8, '이미지 전송(MB)': 0.6 };
const LIMIT = { '앱의 CPU': 2, 'DB 연결': 20, 'DB의 디스크 읽기': 3_000, '이미지 전송(MB)': 60 };
const PEAK = 5;
const perSecond = (perDay) => (perDay / 86_400) * PEAK;
const load = async () => (await book.evaluate('먼저 차는 것 찾기', {}, ['firstFull'])).firstFull;
const percent = (value) => `${Math.round(value * 100)}%`;

export const T1 = async () => {
  const firstFull = await load();
  return [['10만 번', 1e5], ['100만 번', 1e6], ['300만 번', 3e6], ['1,000만 번', 1e7]].map(([name, perDay]) => {
    const { name: found, used } = firstFull(USE, LIMIT, perSecond(perDay));
    return [name, `${Math.round(perSecond(perDay))}번`, found, percent(used)];
  });
};
const FIXES = [
  ['처음 그대로', {}],
  ['이미지를 CDN으로 옮김', { use: { '이미지 전송(MB)': 0.03 } }],
  ['앱 서버를 네 대로', { limit: { '앱의 CPU': 8 } }],
  ['상품 조회를 캐시로', { use: { 'DB 연결': 0.012, 'DB의 디스크 읽기': 1.6 } }],
];
/** 앞에서 고친 것은 남겨 두고 하나씩 더한다 */
export const T2 = async () => {
  const firstFull = await load();
  let [use, limit] = [USE, LIMIT];
  return FIXES.map(([name, fix]) => {
    use = { ...use, ...fix.use };
    limit = { ...limit, ...fix.limit };
    const { name: found, used } = firstFull(use, limit, 1);
    const perDay = (0.7 / used / PEAK) * 86_400;
    return [name, `${Math.round(perDay / 1e4).toLocaleString('en-US')}만 번`, found];
  });
};
