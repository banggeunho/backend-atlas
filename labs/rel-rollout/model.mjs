// 새 버전에 조금 보내고 되돌릴지 정하는 일을 여러 번 되풀이하는 모형.
import { arrivals, seeded } from '../cap-common/random.mjs';

const OLD = 0.002;
const WORSE = 0.006;
const TRIES = 4_000;

// 드문 실패의 수는 요청 하나하나를 굴리지 않고 평균 간격으로 뽑는다.
const failures = (random, all, rate) => ({ all, bad: arrivals(random, all * rate, 1).length });
const share = (list, answer) => list.filter((one) => one === answer).length / list.length;

// 같은 수를 두 버전에 보낸다. 멀쩡한 버전을 되돌린 비율과 나쁜 버전을 되돌린 비율.
export const bySample = (judge, all) => {
  const random = seeded(21);
  const run = (rate) => Array.from({ length: TRIES }, () => judge(failures(random, all, rate), failures(random, all, OLD)));
  return { wrong: share(run(OLD), 'back'), caught: share(run(WORSE), 'back') };
};

// 새 버전은 멀쩡하다. 오늘은 카드사 때문에 모두의 오류가 늘었고, 막 뜬 서버는 잠깐 더 실패한다.
const TODAY = 0.004;
const WARMING = 0.002;
export const byRival = (judge, all = 10_000) => {
  const random = seeded(22);
  const fresh = () => failures(random, all, TODAY + WARMING);
  const rivals = {
    yesterday: () => failures(random, 1_000_000, OLD),
    others: () => failures(random, 1_000_000, TODAY),
    twin: () => failures(random, all, TODAY + WARMING),
  };
  return Object.fromEntries(Object.entries(rivals).map(([name, rival]) => [name, share(Array.from({ length: 1_000 }, () => judge(fresh(), rival())), 'back')]));
};

// 천 번에 두 번 실패하는 멀쩡한 버전이 천 번 가운데 atLeast번 이상 실패할 비율.
export const luck = (atLeast) => {
  const random = seeded(23);
  return Array.from({ length: 20_000 }, () => failures(random, 1_000, OLD)).filter(({ bad }) => bad >= atLeast).length / 20_000;
};

// 멀쩡한 버전을 looks번에 나눠 볼 때마다 판단한다. 한 번이라도 되돌리면 센다.
export const peeking = (judge, looks, all = 10_000, tries = 40_000) => {
  const random = seeded(24);
  const add = (sum) => {
    const more = failures(random, all / looks, OLD);
    return { all: sum.all + more.all, bad: sum.bad + more.bad };
  };
  const once = () => {
    let [fresh, old] = [{ all: 0, bad: 0 }, { all: 0, bad: 0 }];
    return Array.from({ length: looks }, () => {
      [fresh, old] = [add(fresh), add(old)];
      return judge(fresh, old);
    }).includes('back');
  };
  return Array.from({ length: tries }, once).filter(Boolean).length / tries;
};
