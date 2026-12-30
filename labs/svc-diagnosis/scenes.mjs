// 여러 서비스를 지나는 요청과 이벤트에 고장을 하나씩 심고, 원고의 두 코드가 어디를 가리키는지 본다.
import { arrivals, exponential, pickOne, seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('service-evolution/13-diagnosis');
const of = (title, names) => book.evaluate(title, {}, names).catch(() => ({}));
export const { blame } = await of('요청 하나의 기록에서 따라가기', ['blame']);
export const { narrow } = await of('기록에서 경계를 고르기', ['narrow']);

// 화면 → 주문 → 재고·결제 → 결제사. limit은 부른 쪽이 기다려 주는 시간(ms)
const span = (id, parent, service, ms, limit, error = false) => ({ id, parent, service, ms, limit, error });
const top = (ms = 820) => [span(1, 0, '화면', ms + 20, 0, true), span(2, 1, '주문', ms, 1000, true)];
export const TRACES = [
  ['재고의 DB가 느림', '재고', [...top(), span(3, 2, '재고', 3000, 800)]],
  ['재고가 오류로 답함', '재고', [...top(40), span(3, 2, '재고', 12, 800, true)]],
  ['결제사가 늦음', '결제사', [...top(), span(3, 2, '결제', 600, 800, true), span(4, 3, '결제사', 5000, 600)]],
  ['주문의 커넥션이 모자람', '주문', top(1000)],
  ['주문이 재고를 50번 부름', '주문', [...top(1000), ...Array.from({ length: 50 }, (_, i) => span(3 + i, 2, '재고', 20, 800))]],
  ['재고가 느린데 기록을 안 남김', '재고', top()],
];
export const T1 = () => TRACES.map(([name, planted, spans]) => {
  const said = blame(spans);
  return [name, spans.filter(({ error }) => error).map(({ service }) => service).join(', '), said === planted ? said : `${said}(틀림)`];
});

const [END, SEE] = [600, 900];
export const FAULTS = { slow: '재고가 느려짐', rename: '새 버전이 칸 이름을 바꿈', lag: '정산이 느려 밀림', lost: '이벤트를 못 보냄', swap: '옛 이벤트가 늦게 옴', two: '정산도 금액을 고침' };
export const ANSWER = { slow: '부름', rename: '섞인 버전', lag: '밀린 이벤트', lost: '빠진 이벤트', swap: '뒤바뀐 차례', two: '주인이 둘' };

// 10분 동안 주문을 받는다. 어느 고장이든 240초부터 서버의 절반이 새 버전이다.
// 실패율은 두 버전이 함께 떠 있던 때만 센다. 앞의 조용한 시간을 섞으면 옛 버전이 좋아 보인다
export const simulate = (fault) => {
  const random = seeded(13);
  const calls = { 옛: { all: 0, bad: 0 }, 새: { all: 0, bad: 0 } };
  const orders = new Map();
  const events = [];
  const emit = (at, id, version, amount) => events.push({ at, id, version, amount });
  let id = 0;
  for (const at of arrivals(random, 2, END)) {
    const version = random() < 0.5 && at > 240 ? '새' : '옛';
    const [coupon, unlucky, changes] = [random() < 0.2, random(), random() < 0.3];
    const failRate = fault === 'slow' && at > 300 ? 0.3 : 0.002;
    const bad = unlucky < failRate || (fault === 'rename' && version === '새' && coupon);
    if (at > 240) calls[version].all += 1;
    if (bad && at > 240) calls[version].bad += 1;
    if (bad) continue;
    id += 1;
    const amount = 1000 * (1 + pickOne(random, 90));
    emit(at, id, 1, amount);
    orders.set(id, { version: 1, amount });
    if (!changes) continue;
    const less = amount - 500;
    emit(at + 20 + pickOne(random, 60), id, 2, less);
    orders.set(id, { version: 2, amount: less });
  }
  events.sort((a, b) => a.at - b.at).forEach((event, i) => { event.seq = i + 1; });
  return { calls, orders, ...settle(fault, events, random), random };
};

const settle = (fault, events, random) => {
  const arriving = events.map((event) => ({ ...event, lost: fault === 'lost' && event.at > 240 && event.at < 360 && random() < 0.04,
    reach: event.at + exponential(random, 1) + (fault === 'swap' && event.version === 1 && random() < 0.04 ? 120 : 0) }));
  const copy = new Map();
  const done = [];
  let free = 0;
  for (const event of arriving.filter(({ lost }) => !lost).sort((a, b) => a.reach - b.reach)) {
    free = Math.max(free, event.reach) + (fault === 'lag' && event.reach > 300 ? 0.8 : 0.01);
    if (free > SEE) continue;
    copy.set(event.id, { version: event.version, amount: event.amount });
    done.push(event.seq);
  }
  if (fault === 'two') [...copy.keys()].filter((id) => id % 100 === 0).forEach((id) => { copy.get(id).amount -= 1000; });
  return { arriving, copy, done };
};

// 고장의 이름을 모른 채 기록만 보고 센다
export const clues = ({ calls, orders, arriving, copy, done }) => {
  const [last, seen] = [Math.max(...done), new Set(done)];
  const waiting = arriving.filter(({ seq }) => seq > last);
  const kept = [...copy].map(([id, mine]) => ({ mine, theirs: orders.get(id) }));
  return {
    oldFail: calls.옛.bad / calls.옛.all, newFail: calls.새.bad / calls.새.all,
    lagSec: waiting.length ? SEE - waiting[0].at : 0,
    missing: Array.from({ length: last }, (_, i) => i + 1).filter((seq) => !seen.has(seq)).length,
    behind: kept.filter(({ mine, theirs }) => mine.version < theirs.version).length,
    differ: kept.filter(({ mine, theirs }) => mine.version === theirs.version && mine.amount !== theirs.amount).length,
  };
};
const percent = (part) => `${(part * 100).toFixed(1)}%`;
export const T2 = () => Object.entries(FAULTS).map(([fault, name]) => {
  const { oldFail, newFail, lagSec, missing, behind, differ } = clues(simulate(fault));
  return [name, `${percent(oldFail)} / ${percent(newFail)}`, lagSec ? `${Math.round(lagSec / 60)}분` : '없음', `${missing}개`, `${behind}건 / ${differ}건`];
});
