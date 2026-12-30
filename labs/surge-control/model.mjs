// 확정이 느려지는 동안 문을 얼마나 열어 둘지 바꾼다. 1초마다 한 칸씩 나아간다.
export const LEVELS = [0, 40, 200, 390];
const [FAST, SLOW, SLOW_FROM, SLOW_TO, END] = [400, 50, 60, 240, 1200];

// decide(level, { t, wait, calm })는 5초마다 다음 단계를 정한다. calm은 문을 바꾼 뒤 기다림이 1초 아래로 이어진 시간이다.
export const day = (decide, { every = 5 } = {}) => {
  let [level, queue, calm, done, longest, changes, shut, over] = [3, 0, 0, 0, 0, 0, 0, 0];
  for (let t = 0; t < END; t += 1) {
    const speed = t >= SLOW_FROM && t < SLOW_TO ? SLOW : FAST;
    queue += LEVELS[level];
    const finished = Math.min(queue, speed);
    queue -= finished;
    done += finished;
    const wait = queue / speed;
    calm = wait < 1 ? calm + 1 : 0;
    longest = Math.max(longest, wait);
    shut += Number(level === 0);
    over += Number(wait > 10);
    if (t % every) continue;
    const next = decide(level, { t, wait, calm, age: 0 });
    if (next === level) continue;
    changes += 1;
    calm = 0;
    level = next;
  }
  return { longest, over, changes, shut, done, queue };
};
