// 요구 하나를 숫자 넷으로 바꿔 초당 요청과 디스크를 어림한다. 몰리는 배수와 한 건의 크기는 정한 값이다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/00-overview');
const size = (bytes) => { const units = ['B', 'KB', 'MB', 'GB', 'TB']; let [value, unit] = [bytes, 0]; while (value >= 1_000 && unit < 4) { value /= 1_000; unit += 1; } return `${value < 10 ? Math.round(value * 10) / 10 : Math.round(value)}${units[unit]}`; };
const rate = (value) => (value < 10 ? `${Math.round(value * 100) / 100}건` : `${Math.round(value).toLocaleString('en-US')}건`);
export const T1 = async () => {
  const { estimate } = await book.evaluate('요구를 숫자로 바꾸기', {}, ['estimate']);
  return [['하루 1천 건', 1e3], ['하루 10만 건', 1e5], ['하루 1,000만 건', 1e7]].map(([name, perDay]) => {
    const { average, most, disk } = estimate({ perDay, peak: 10, bytes: 1_000, days: 3 * 365 });
    return [name, rate(average), rate(most), size(disk)];
  });
};
