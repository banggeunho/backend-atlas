// 책이 말로 설명한 대조 순서. 정렬된 두 목록을 나란히 읽으며 줄마다 판정을 남긴다.
// 컨테이너에서는 `node reconcile.mjs ads.ids ours.ids`로 책의 명령(uniq, comm)과 견준다.
import { readFileSync, writeFileSync } from 'node:fs';

const verdictOf = (ad, our, last) => {
  if (ad !== undefined && ad === last) return 'duplicate';
  if (ad === our) return 'same';
  if (ad === undefined || (our !== undefined && our < ad)) return 'onlyOurs';
  return 'missing';
};
const ADVANCE = { duplicate: [1, 0], same: [1, 1], onlyOurs: [0, 1], missing: [1, 0] };

export const reconcile = (ads, ours) => {
  const steps = [];
  let [i, j] = [0, 0];
  while (i < ads.length || j < ours.length) {
    const [ad, our] = [ads[i], ours[j]];
    const last = ads[i - 1];
    const verdict = verdictOf(ad, our, last);
    steps.push({ ad, our, last, verdict });
    i += ADVANCE[verdict][0];
    j += ADVANCE[verdict][1];
  }
  return steps;
};

// 같은 번호가 세 번 나와도 한 번만 적는다(uniq -d와 같다).
export const pick = (steps, verdict) => [...new Set(steps.filter((s) => s.verdict === verdict).map((s) => s.ad))];

if (process.argv[1] === import.meta.filename) {
  const [ads, ours] = process.argv.slice(2, 4).map((name) => readFileSync(name, 'utf8').split('\n').filter(Boolean));
  const steps = reconcile(ads, ours);
  const save = (name, list) => writeFileSync(name, list.map((l) => `${l}\n`).join(''));
  save('dup.book', pick(steps, 'duplicate'));
  save('missing.book', pick(steps, 'missing'));
}
