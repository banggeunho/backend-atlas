// 1분 동안 멈췄다 돌아온 서버가 언제 정상이 되는지 보는 모형. 시각의 단위는 초다.
import { arrivals, seeded } from '../cap-common/random.mjs';
import { makeClock } from '../rel-common/clock.mjs';

export const RATE = 80;
const WORK = 0.01;
const WAIT = 3;
export const UP = 120;
const [DOWN, END] = [60, 900];

const oldest = (line) => line.shift();
// tries: 처음까지 손님이 보내는 횟수, retryUntil: 이 시각부터는 다시 보내지 않음, take: 줄에서 꺼내는 법, admit: 입구에서 받을지, clear: 돌아올 때 줄을 비울지
export const recover = ({ tries = 3, retryUntil = END, take = oldest, admit = () => true, clear = false } = {}) => {
  const clock = makeClock();
  const line = [];
  const people = [];
  let busy = false;
  let wasted = 0;
  const isDown = () => clock.now() >= DOWN && clock.now() < UP;
  const next = () => {
    const job = busy || isDown() ? undefined : take(line, clock.now());
    if (!job) return;
    busy = true;
    clock.after(WORK, () => {
      busy = false;
      const late = clock.now() - job.at > WAIT;
      wasted += late;
      if (!late) job.person.done = true;
      next();
    });
  };
  const send = (person, left) => {
    if (admit(clock.now(), person)) line.push({ person, at: clock.now(), drop: () => {} });
    next();
    clock.after(WAIT, () => { if (!person.done && left > 1 && clock.now() < retryUntil) send(person, left - 1); });
  };
  arrivals(seeded(61), RATE, END).forEach((at) => clock.at(at, () => {
    const person = { at, done: false };
    people.push(person);
    send(person, tries);
  }));
  clock.at(UP, () => { if (clear) line.length = 0; next(); });
  clock.run(END);
  const WINDOW = 10;
  const rate = (from) => {
    const some = people.filter(({ at }) => at >= from && at < from + WINDOW);
    return some.filter(({ done }) => done).length / some.length;
  };
  const windows = Array.from({ length: (END - 20 - UP) / WINDOW }, (_, i) => rate(UP + i * WINDOW));
  const bad = windows.findLastIndex((one) => one < 0.99);
  return { minutesBack: bad === windows.length - 1 ? null : (bad + 1) * WINDOW, lost: people.filter(({ at, done }) => at >= UP && at < END - 20 && !done).length, wasted };
};

// 한 시간 멈춘 큐를 비우는 데 걸리는 시간(분). 1초마다 들어온 것과 치운 것을 센다.
export const drain = (perSecond, stoppedFor = 3600) => {
  let [waiting, seconds] = [RATE * stoppedFor, 0];
  while (waiting > 0) {
    waiting += RATE - perSecond;
    seconds += 1;
  }
  return Math.round(seconds / 60);
};

// 입구를 열어 둔 몫. 돌아온 뒤 4분은 열에 하나만 받는다.
const lucky = (person, tenths) => Math.floor(person.at * 1000) % 10 < tenths;
const during = (now) => now >= UP && now < UP + 240;
export const openAtOnce = (now, person) => !during(now) || lucky(person, 1);
export const openSlowly = (now, person) => {
  if (now < UP) return true;
  const step = Math.floor((now - UP - 240) / 30);
  return lucky(person, during(now) ? 1 : [4, 7][step] ?? 10);
};

// 줄을 먼저 비우지 않고 돌아오자마자 30초마다 넓힌다.
export const openTooSoon = (now, person) => now < UP || lucky(person, [1, 4, 7][Math.floor((now - UP) / 30)] ?? 10);
