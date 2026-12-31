// 장애마다 효과가 있는 조치가 하나 있고, 때로는 더 나쁘게 만드는 조치가 하나 있는 모형.
import { percentile, seeded } from '../cap-common/random.mjs';

// 앞의 둘은 최근에 바꾼 것을 되돌리는 일이다. 장애의 70%를 이 둘이 고친다.
const ACTIONS = ['배포 되돌리기', '설정 되돌리기', '재시작', '캐시 비우기', '서버 늘리기', '시간 제한 늘리기'];
const CHANCE = [0.45, 0.25, 0.075, 0.075, 0.075, 0.075];
const HARMFUL = 0.4;
const WATCH = 3;

const pickCure = (random) => {
  let at = random();
  return ACTIONS.find((_, i) => (at -= CHANCE[i]) < 0) ?? ACTIONS[0];
};
const shuffle = (random, list) => list.map((one) => [random(), one]).sort(([a], [b]) => a - b).map(([, one]) => one);
const makeIncident = (random) => {
  const cure = pickCure(random);
  const others = ['재시작', '캐시 비우기', '서버 늘리기', '시간 제한 늘리기'].filter((name) => name !== cure);
  return { cure, harm: random() < HARMFUL ? shuffle(random, others)[0] : null };
};

const oneByOne = async (tryOne, { cure, harm }, order) => {
  const on = new Set();
  let minutes = 0;
  const better = async () => { minutes += WATCH; return on.has(cure) && !on.has(harm); };
  for (const name of order) {
    const step = { name, read: async () => '원래', apply: async () => on.add(name), undo: async () => on.delete(name) };
    if (await tryOne(step, better, () => {})) break;
  }
  return { minutes, known: true, left: on.size - 1 };
};

const ways = {
  // 모두 한꺼번에 해 보고, 낫지 않으면 모두 거두고 하나씩 다시 한다.
  together: async (tryOne, incident, random) => {
    if (!incident.harm) return { minutes: WATCH, known: false, left: ACTIONS.length - 1 };
    const again = await oneByOne(tryOne, incident, shuffle(random, ACTIONS));
    return { ...again, minutes: again.minutes + WATCH * 2 };
  },
  anyOrder: (tryOne, incident, random) => oneByOne(tryOne, incident, shuffle(random, ACTIONS)),
  changesFirst: (tryOne, incident) => oneByOne(tryOne, incident, ACTIONS),
};

export const respond = async (tryOne, name, times = 10_000) => {
  const random = seeded(41);
  const seen = [];
  for (let i = 0; i < times; i += 1) seen.push(await ways[name](tryOne, makeIncident(random), random));
  const minutes = seen.map((one) => one.minutes);
  const share = (test) => seen.filter(test).length / times;
  return { half: percentile(minutes, 50), most: percentile(minutes, 90), known: share(({ known }) => known), clean: share(({ left }) => left === 0) };
};
