// 가상 시계로 갱신 토큰의 네 가지 규칙을 돌린다. 시간의 단위는 초다.
const HOUR = 3600;
const DAY = 24 * HOUR;

// keep: 쓰면 그대로 두나, slide: 쓸 때마다 기한이 늘어나나, hard: 처음부터 센 끝, grace: 옛 토큰을 봐주는 시간
export const makeStore = ({ rotate = true, life = 30 * DAY, slide = true, hard = Infinity, grace = 0 }) => {
  const family = { closed: false, start: 0 };
  const tokens = [{ usedAt: null, until: life }];
  const issue = (now) => tokens.push({ usedAt: null, until: now + life }) - 1;
  const turn = (id, now) => {
    const one = tokens[id];
    if (family.closed || now >= one.until || now >= family.start + hard) return null;
    if (!rotate) {
      if (slide) one.until = now + life;
      return id;
    }
    if (one.usedAt === null) {
      one.usedAt = now;
      return issue(now);
    }
    if (now - one.usedAt <= grace) return issue(now);
    family.closed = true;
    return null;
  };
  return { turn, family };
};

// 훔친 사람은 10분마다, 손님은 8시간마다 갱신한다. 손님의 토큰이 1시간째에 새어 나갔다.
export const stolenFor = (rule, back) => {
  const { turn } = makeStore(rule);
  const LIMIT = 120 * DAY;
  let owner = turn(0, 0);
  let thief = owner;
  let last = HOUR;
  for (let now = HOUR; now < LIMIT && thief !== null; now += 600) {
    if (back && now % (8 * HOUR) === 0 && owner !== null) owner = turn(owner, now);
    thief = turn(thief, now);
    if (thief !== null) last = now;
  }
  return last + 600 >= LIMIT ? Infinity : last + 600 - HOUR;
};
export const rules = {
  '30일 고정': { rotate: false, slide: false },
  '쓸 때마다 30일 늘어남': { rotate: false },
  '쓸 때마다 바꿈': {},
  '쓸 때마다 바꾸고 30일이 끝': { hard: 30 * DAY },
};
const span = (seconds) => (seconds === Infinity ? '120일 뒤에도 이어짐' : seconds >= DAY ? `${Math.round(seconds / DAY)}일` : `${Math.round(seconds / HOUR)}시간`);
export const T1 = () => Object.entries(rules).map(([name, rule]) => [name, span(stolenFor(rule, true)), span(stolenFor(rule, false))]);

// 같은 토큰을 gaps초 간격으로 다시 냈을 때 모두 로그인이 이어지는지 본다
const again = (grace, gaps) => {
  const { turn, family } = makeStore({ grace });
  const got = [0, ...gaps].map((gap) => turn(0, 100 + gap));
  return got.every((one) => one !== null) && !family.closed;
};
export const T2 = () => [0, 10, 60].map((grace) => [
  grace ? `${grace}초` : '없음',
  again(grace, [0.1, 0.2]) ? '이어짐' : '끊김',
  again(grace, [3]) ? '이어짐' : '끊김',
  again(grace, [30]) ? '들어옴' : '들키고 끊김',
  again(grace, [HOUR]) ? '들어옴' : '들키고 끊김',
]);
