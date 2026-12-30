// 정각에 새로고침하는 손님과 되묻는 화면의 모형. 시각의 단위는 초다.
import { seeded } from '../cap-common/random.mjs';
import { makeClock } from '../rel-common/clock.mjs';

const OPEN = 10;
// 시계의 초로 끊지 않고, 어디서 시작하든 가장 많은 1초를 센다.
const peakOf = (times, from = 0) => {
  const sorted = times.filter((at) => at >= from).sort((a, b) => a - b);
  let first = 0;
  return sorted.reduce((most, at, i) => {
    while (sorted[first] <= at - 1) first += 1;
    return Math.max(most, i - first + 1);
  }, 0);
};

// people명이 정각에 화면을 다시 부른다. 서버는 1초에 rate건을 온 차례로 처리한다.
// 3초 안에 답이 없으면 손님이 새로고침해 다시 줄 끝에 선다. 앞의 요청은 서버에 그대로 남는다.
export const openDoor = ({ people = 60_000, rate = 4000, delayOf }) => {
  const clock = makeClock();
  const random = seeded(61);
  const [sent, waits] = [[], []];
  let free = 0;
  const ask = (person) => {
    sent.push(clock.now());
    const end = Math.max(free, clock.now()) + 1 / rate;
    free = end;
    if (end - clock.now() > 3) { clock.after(3, () => ask(person)); return; }
    waits.push(end - person.due);
  };
  for (let i = 0; i < people; i += 1) {
    const clockError = (random() + random() + random() - 1.5) / 3;
    const due = OPEN + clockError + delayOf(random);
    clock.at(due, () => (clock.now() < 180 ? ask({ due }) : undefined));
  }
  // 되묻기가 끝나지 않는 경우가 있어 3분에서 멈춘다.
  clock.run(OPEN + 180);
  return { peak: peakOf(sent), sent: sent.length, seen: waits.filter((wait) => wait <= 3).length / people, answered: waits.length / people };
};

// 화면이 답을 받고 waitOf()초 뒤에 다시 묻는다. 40초부터 10초 동안 서버가 답을 붙들었다가 한꺼번에 준다.
export const poll = ({ screens = 60_000, waitOf, firstOf }) => {
  const clock = makeClock();
  const random = seeded(62);
  const sent = [];
  const ask = () => {
    const now = clock.now();
    if (now >= 170) return;
    sent.push(now);
    const answered = now >= 40 && now < 50 ? 50 : now;
    clock.at(answered + waitOf(random), ask);
  };
  for (let i = 0; i < screens; i += 1) clock.at(firstOf(random), ask);
  clock.run();
  const between = (from, to) => peakOf(sent.filter((at) => at < to), from);
  return { before: between(20, 40), after: between(51, 80), later: between(110, 170) };
};
