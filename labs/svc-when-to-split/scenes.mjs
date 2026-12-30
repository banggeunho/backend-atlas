// 여러 팀이 배포 하나를 함께 쓸 때 변경이 기다리는 시간을 셈한다. 가상의 시계로 도는 모형이다.
import { arrivals, mean, seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('service-evolution/01-when-to-split');
export const { waits } = await book.evaluate('배포를 기다린 시간', {}, ['waits']).catch(() => ({}));

export const MODEL = { day: 480, days: 200, perTeam: 2, deploy: 30, badRate: 0.05, undo: 60 };
const { day, days, perTeam, deploy, badRate, undo } = MODEL;

export const changesOf = (teams, seed = 7) => {
  const random = seeded(seed);
  return Array.from({ length: teams }, (_, team) => arrivals(random, perTeam / day, day * days).map((merged) => ({ team, merged, bad: random() < badRate })))
    .flat().sort((a, b) => a.merged - b.merged);
};
// 한 번에 max개까지 모아 배포한다. 나쁜 변경이 섞이면 되돌리고, 그것을 뺀 나머지를 다시 배포한다.
export function release(changes, max) {
  const done = []; let free = 0; let i = 0;
  while (i < changes.length) {
    const start = Math.max(free, changes[i].merged);
    const batch = [];
    while (i < changes.length && batch.length < max && changes[i].merged <= start) { batch.push(changes[i]); i += 1; }
    const bad = batch.some((change) => change.bad);
    const good = batch.filter((change) => !change.bad);
    free = start + deploy + (bad ? undo + (good.length > 0 ? deploy : 0) : 0);
    done.push(...good.map((change) => ({ ...change, deployed: free })));
  }
  return done;
}
const show = (list) => {
  const minutes = mean(list.map((change) => change.deployed - change.merged));
  return minutes >= day ? '계속 밀림' : `${Math.round(minutes)}분`;
};
export const own = (changes) => Object.values(Object.groupBy(changes, (change) => change.team)).flatMap((list) => release(list, 1));
export const T1 = () => [1, 3, 6, 10].map((teams) => {
  const changes = changesOf(teams);
  return [`${teams}팀`, show(release(changes, 1)), show(release(changes, Infinity)), show(own(changes))];
});
