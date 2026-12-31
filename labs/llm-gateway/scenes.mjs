import { arrivals, percentile, seeded } from '../cap-common/random.mjs';

export const RATE = 3000; // 초마다 채워지는 토큰(분당 18만)
export const ROOM = 18000; // 쌓아 둘 수 있는 토큰

function requests() {
  const random = seeded(21);
  const people = arrivals(random, 1, 1200).map((at) => ({ who: '손님', at, need: 1000 + Math.floor(random() * 2000) }));
  const batch = Array.from({ length: 400 }, () => ({ who: '요약', at: 60, need: 4000 }));
  return [...people, ...batch].sort((a, b) => a.at - b.at);
}

// 통을 1/10초마다 채우며 next가 고른 요청을 내보낸다.
function run(next) {
  const all = requests().map((one) => ({ ...one, tries: 0, ready: one.at }));
  let left = ROOM;
  let refused = 0;
  const waiting = [];
  let i = 0;
  for (let now = 0; now < 7200 && (i < all.length || waiting.length); now = Math.round((now + 0.1) * 10) / 10) {
    left = Math.min(ROOM, left + RATE / 10);
    while (i < all.length && all[i].at <= now) waiting.push(all[i++]);
    refused += next({ now, waiting, send: (one) => { if (one.need > left) return false; left -= one.need; one.sent = now; waiting.splice(waiting.indexOf(one), 1); return true; } });
  }
  return { all, refused };
}

const retry = () => {
  const backoff = seeded(4);
  return ({ now, waiting, send }) => {
    let refused = 0;
    for (const one of waiting.filter((each) => each.ready <= now)) {
      if (send(one)) continue;
      refused += 1;
      one.tries += 1;
      one.ready = now + backoff() * Math.min(60, 2 ** one.tries);
    }
    return refused;
  };
};
const WAYS = {
  '바로 보내고 429면 다시': retry,
  '온 차례대로 한 줄': () => ({ waiting, send }) => { while (waiting.length && send(waiting[0])); return 0; },
  '손님 먼저': () => ({ waiting, send }) => {
    const first = () => waiting.find((one) => one.who === '손님') ?? waiting[0];
    while (waiting.length && send(first()));
    return 0;
  },
};

const clock = (seconds) => (seconds < 60 ? `${seconds.toFixed(1)}초` : `${Math.floor(seconds / 60)}분 ${Math.round(seconds % 60)}초`);

export function measure(name) {
  const { all, refused } = run(WAYS[name]());
  const waits = all.filter((one) => one.who === '손님').map((one) => one.sent - one.at);
  const done = Math.max(...all.filter((one) => one.who === '요약').map((one) => one.sent)) - 60;
  return { half: percentile(waits, 50), slow: percentile(waits, 95), refused, done };
}

// 표 1. 한도를 나눠 쓰는 방법과 손님이 기다린 시간.
export function T1() {
  return Object.keys(WAYS).map((name) => { const { half, slow, refused, done } = measure(name); return [name, clock(half), clock(slow), `${refused.toLocaleString('en-US')}번`, clock(done)]; });
}
