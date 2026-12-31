// 정산을 떼어 내는 두 계획에 같은 실수를 하나씩 심고, 피해를 본 가게와 걸린 날을 센다.
import { pickOne, seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('service-evolution/14-design-practice');
const of = (title, names) => book.evaluate(title, {}, names).catch(() => ({}));
export const { PLAN } = await of('걸음마다 넘어갈 조건을 적은 계획', ['PLAN']);
export const { decide } = await of('오늘 나아갈지 정하기', ['decide']);

export const MISTAKES = {
  none: '실수 없음', direct: '정산 테이블을 바로 읽는 화면이 있음', gap: '이벤트가 하루 하나씩 빠짐', rule: '월말에만 쓰는 규칙을 모름',
  slow: '새 정산이 부하에서 느림', writer: '옛 DB에 쓰는 주간 배치', back: '거꾸로 적기가 멈춰 있음',
};
const SHOPS = 100;
// 손님이 말해 줘서 알 때까지. 멈춤은 하루, 틀린 금액은 한 주
const NOTICE = { direct: 1, slow: 1, back: 1, gap: 7, rule: 1, writer: 7 };
const FIX = 3;
// 월말이 견주기 두 주에 들지 않게, 달의 11일째에 시작한다
const START = 10;
const [DOOR, FOLLOW, COMPARE, READ, WRITE, DELETE] = [0, 1, 2, 3, 4, 5];
const shareOf = (step, day) => (step < READ ? 0 : step > READ ? 100 : [1, 10, 100][Math.min(2, Math.floor(day / 7))]);

// 이날 이 걸음에서 피해를 보는 가게
const harmedToday = ({ mistake, fixed, step, day, date, random }) => {
  if (fixed) return [];
  const moved = shareOf(step, day);
  const monthEnd = date % 30 === 29;
  if (mistake === 'direct' && step === DELETE) return Array.from({ length: SHOPS }, (_, i) => i);
  if (mistake === 'gap') return [pickOne(random, SHOPS)].filter((shop) => shop < moved);
  if (mistake === 'rule' && monthEnd) return [3, 23, 43, 63, 83].filter((shop) => shop < moved);
  if (mistake === 'slow' && moved >= 10) return Array.from({ length: moved }, (_, i) => i);
  if (mistake === 'writer' && step >= WRITE && date % 7 === 0) return [pickOne(random, SHOPS), pickOne(random, SHOPS), pickOne(random, SHOPS)];
  // 쓰기를 넘긴 지 열흘째에 다른 일로 큰 서버로 되돌린다. 그동안 쓴 가게의 것이 없다
  if (mistake === 'back' && step === WRITE && day === 10) return Array.from({ length: 20 }, (_, i) => i * 5);
  return [];
};
const signs = ({ mistake, fixed, step, day, date, seen, harmed }) => {
  const on = (name) => mistake === name && !fixed;
  if (on('writer') && step >= FOLLOW && date % 7 === 0) seen.writers += 1;
  if (date % 30 === 29 && (step === COMPARE || step === WRITE)) { seen.monthEnds += 1; if (on('rule')) seen.unknown += 5; }
  return { day, harmed: harmed.length, direct: on('direct') ? 1 : 0, gaps: on('gap') && step >= FOLLOW ? day : 0, writers: seen.writers,
    unknown: seen.unknown, monthEnds: seen.monthEnds, lostInDrill: on('back') ? 20 : 0 };
};

const DATES = [7, 14, 14, 21, 14];
export const run = (mistake, gated) => {
  const random = seeded(14);
  const hurt = new Set();
  const clean = () => ({ writers: 0, unknown: 0, monthEnds: 0 });
  let [step, day, fixed, fixAt, seen, caught] = [DOOR, 0, false, Infinity, clean(), '-'];
  let harmDays = 0;
  for (let date = START; date < 400; date += 1) {
    if (date === fixAt) { fixed = true; seen = clean(); }
    if (step === DELETE && (day > 7)) return { days: date - day - START, hurt: hurt.size, caught };
    const harmed = harmedToday({ mistake, fixed, step, day, date, random });
    harmed.forEach((shop) => hurt.add(shop));
    const now = signs({ mistake, fixed, step, day, date, seen, harmed });
    day += 1;
    if (harmed.length) harmDays += 1;
    if (!gated) {
      if (harmDays >= NOTICE[mistake] && fixAt === Infinity) fixAt = date + FIX;
      if (step < DELETE && day >= DATES[step]) { step += 1; day = 0; }
      continue;
    }
    if (step === DELETE) continue;
    const said = decide(PLAN[step], { ...now, day });
    if (said === '나아간다') { step += 1; day = 0; seen = clean(); continue; }
    const stuck = said === '돌아간다' || (said === '멈춘다' && PLAN[step].ok({ ...now, monthEnds: 1 }) === false);
    if (stuck && fixAt === Infinity) { fixAt = date + FIX; caught = PLAN[step].name; }
    if (said === '돌아간다') { step -= 1; day = 0; }
  }
  throw new Error(`${mistake}: 끝나지 않음`);
};
const cell = ({ hurt, days }) => `${hurt ? `${hurt}곳` : '없음'}, ${days}일`;
export const T1 = () => Object.entries(MISTAKES).map(([key, name]) => {
  const [dated, gated] = [run(key, false), run(key, true)];
  return [name, cell(dated), cell(gated), gated.caught];
});
