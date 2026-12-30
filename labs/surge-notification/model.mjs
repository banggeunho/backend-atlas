// 회원에게 알림을 보내면 연 손님이 앱으로 들어온다. 보내는 빠르기를 바꾼다. 시각의 단위는 초다.
import { exponential, seeded } from '../cap-common/random.mjs';

const [MEMBERS, CALLS] = [2_000_000, 5];
const [SERVER, OTHERS] = [4_000, 1_000]; // 1초에 끝내는 요청, 알림과 관계없는 요청
const END = 7200;
// 알림을 받고 앱을 열기까지. 절반은 바로, 절반은 몇 분에 걸쳐 연다.
const openAfter = (random) => (random() < 0.5 ? exponential(random, 20) : exponential(random, 600));

// speedAt(t, room)은 그 1초에 보낼 수. room은 바로 앞 10초 동안 서버에 남은 여유의 평균이다.
// opens는 알림을 받고 앱을 여는 비율이다.
export const send = (speedAt, opens = 0.08) => {
  const random = seeded(121);
  const opened = new Int32Array(END);
  const load = [];
  let [sent, waiting, busyFor, longest, endedAt] = [0, 0, 0, 0, 0];
  for (let t = 0; t < END; t += 1) {
    const recent = load.slice(-10);
    const room = SERVER - (recent.length ? recent.reduce((sum, n) => sum + n, 0) / recent.length : OTHERS);
    const count = Math.max(0, Math.min(MEMBERS - sent, Math.round(speedAt(t, room))));
    for (let i = 0; i < count; i += 1) {
      if (random() >= opens) continue;
      const at = Math.floor(t + random() + openAfter(random));
      if (at < END) opened[at] += 1;
    }
    sent += count;
    if (count) endedAt = t + 1;
    const asked = OTHERS + opened[t] * CALLS;
    load.push(asked);
    waiting = Math.max(0, waiting + asked - SERVER);
    busyFor += Number(waiting > 0);
    longest = Math.max(longest, waiting / SERVER);
  }
  return { most: Math.max(...load), longest, busyFor, endedAt };
};
