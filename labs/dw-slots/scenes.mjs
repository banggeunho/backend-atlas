// 일감과 슬롯만 있는 작은 모형. 1초마다 빈 슬롯에 일감을 나눠 준다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/08-slots');

// jobs: [{ units }]. 일감 하나가 슬롯 하나를 1초 쓴다. fair면 도는 쿼리끼리 고르게, 아니면 먼저 온 차례대로
export const play = (jobs, slots, fair = true) => {
  const left = jobs.map((job) => job.units);
  const ended = new Array(jobs.length).fill(null);
  for (let now = 0; ended.includes(null); now += 1) {
    let free = slots;
    for (;;) {
      const active = left.flatMap((units, i) => (units > 0 ? [i] : []));
      if (free === 0 || active.length === 0) break;
      const share = fair ? Math.max(1, Math.floor(free / active.length)) : free;
      for (const i of active) {
        const take = Math.min(left[i], share, free);
        left[i] -= take;
        free -= take;
      }
    }
    left.forEach((units, i) => { if (units === 0 && ended[i] === null) ended[i] = now + 1; });
  }
  return ended;
};
const sec = (value) => `${value}초`;

export const T1 = async () => [100, 500, 2000, 4000].map((slots) => {
  const last = (count) => sec(Math.max(...play(Array.from({ length: count }, () => ({ units: 2000 })), slots)));
  return [`${slots}개`, last(1), last(10)];
});

export const T2 = async () => {
  const small = { units: 500 };
  const big = { units: 100_000 };
  const row = (label, ended, index) => [label, sec(ended[index]), index === 0 ? '없음' : sec(ended[0])];
  return [
    row('작은 것만', play([small], 500), 0),
    row('큰 것이 끝나야 시작', play([big, small], 500, false), 1),
    row('고르게 나눔', play([big, small], 500), 1),
  ];
};

export const why = async () => (await book.evaluate('기록 한 줄로 까닭 가르기', {}, ['whyOf'])).whyOf;
