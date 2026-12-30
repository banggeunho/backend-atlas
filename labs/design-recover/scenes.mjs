// 데이터 센터가 새벽 3시 백업에서 17시간 지난 저녁 8시에 사라졌을 때, 설계마다 잃은 주문과 돌아올 시간을 셈한다. 값은 정한 값이다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/12-recover');
const PER_MINUTE = 7;
const SIZE_GB = 500;
const MB_PER_SECOND = 100;
const say = (minutes) => (minutes < 60 ? `${Math.round(minutes)}분` : `${Math.floor(minutes / 60)}시간 ${Math.round(minutes % 60)}분`);
const load = async () => ({ ...(await book.evaluate('잃는 주문의 수', {}, ['lost'])), ...(await book.evaluate('백업을 되돌리는 시간', {}, ['copyBack'])) });
const steps = (copy) => [
  ['알아챔', 10, 2],
  ['옮기기로 정함', 20, 3],
  ['서버를 만듦', 30, 0],
  ['데이터를 되돌림', copy + 40, 2],
  ['맞는지 확인', 30, 10],
];
const total = (list) => list.reduce((sum, value) => sum + value, 0);
export const T1 = async () => {
  const { lost, copyBack } = await load();
  const copy = copyBack(SIZE_GB, MB_PER_SECOND);
  const slow = steps(copy).map(([, before]) => before);
  const ready = total(steps(copy).map(([, , after]) => after));
  return [
    ['하루 한 번 백업', 17 * 60, total(slow) - 40, '어제로 되돌림'],
    ['백업과 5분마다 로그', 5, total(slow), '지우기 직전으로'],
    ['다른 센터의 복제본', 2 / 60, ready, '복제본도 지워짐'],
    ['복제본이 받은 뒤 답함', 0, ready, '복제본도 지워짐'],
  ].map(([name, minutes, back, wrong]) => [name, `${lost(minutes, PER_MINUTE).toLocaleString('en-US')}건`, say(back), wrong]);
};
export const T2 = async () => {
  const { copyBack } = await load();
  const list = steps(copyBack(SIZE_GB, MB_PER_SECOND));
  return [...list.map(([name, before, after]) => [name, say(before), say(after)]), ['모두', say(total(list.map(([, before]) => before))), say(total(list.map(([, , after]) => after)))]];
};
