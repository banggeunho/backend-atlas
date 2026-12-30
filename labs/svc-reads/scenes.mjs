// 주문 목록 50줄에 배송 상태를 붙이는 네 가지 길. 실제로 기다리지 않고 시각만 셈한다.
import { arrivals, exponential, percentile, pickOne, seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('service-evolution/05-reads');
const of = (title, names) => book.evaluate(title, { AbortSignal }, names).catch(() => ({}));
export const { withShipping } = await of('모아서 한 번에 묻기', ['withShipping']);
export const { apply } = await of('받아 둔 표에 이벤트 반영하기', ['apply']);

const ROWS = 50;
// 한 번 묻는 데 2ms와 평균 8ms의 지수 분포. 자기 DB를 읽는 데 3ms
const ask = (random) => 2 + exponential(random, 8);
const OWN = 3;
const WAYS = [
  ['한 줄씩 차례로 묻기', ROWS, (one) => OWN + Array.from({ length: ROWS }, one).reduce((a, b) => a + b, 0)],
  ['한 줄씩 한꺼번에 묻기', ROWS, (one) => OWN + Math.max(...Array.from({ length: ROWS }, one))],
  ['모아서 한 번 묻기', 1, (one) => OWN + one()],
  ['받아 둔 표를 조인', 0, () => OWN + 1],
];
const ms = (value) => `${Math.round(value)}ms`;
export const T1 = () => WAYS.map(([name, calls, take]) => {
  const random = seeded(5);
  const took = Array.from({ length: 10_000 }, () => take(() => ask(random)));
  return [name, `${calls}번`, ms(percentile(took, 50)), ms(percentile(took, 99))];
});

// 한 시간 동안 1초에 다섯 번 목록을 그린다. 배송 중인 주문 2,000건의 상태가 1초에 하나꼴로 바뀐다
const [ORDERS, HOUR, STOP] = [2000, 3600, [1200, 1500]];
const inStop = (at) => at >= STOP[0] && at < STOP[1];
export const CASES = [['평소', {}], ['배송 서비스가 5분 멈춤', { down: true }], ['이벤트가 5분 밀림', { held: true }]];
export const play = ({ down = false, held = false } = {}) => {
  const random = seeded(9);
  const truth = new Map(Array.from({ length: ORDERS }, (_, id) => [id, { id, version: 1, state: '상태 1' }]));
  const copy = new Map(truth);
  const events = arrivals(random, 1, HOUR).filter((at) => !(down && inStop(at))).map((at) => {
    const seen = at + 1 + exponential(random, 1); // 평소에는 1초 남짓 뒤에 닿는다
    return { at, seen: held && inStop(seen) ? STOP[1] + (seen - STOP[0]) / 60 : seen, id: pickOne(random, ORDERS) };
  });
  const made = events.map((event, i) => {
    const version = events.slice(0, i).filter(({ id }) => id === event.id).length + 2;
    return { ...event, value: { id: event.id, version, state: `상태 ${version}` } };
  });
  const steps = [...made.map((e) => ({ at: e.at, run: () => truth.set(e.id, e.value) })), ...made.map((e) => ({ at: e.seen, run: () => apply(copy, e.value) }))];
  const screens = arrivals(random, 5, HOUR);
  const count = { screens: screens.length, failed: 0, old: 0 };
  screens.forEach((at) => steps.push({ at, run: () => {
    const ids = Array.from({ length: ROWS }, () => pickOne(random, ORDERS));
    if (down && inStop(at)) count.failed += 1;
    if (ids.some((id) => copy.get(id).version !== truth.get(id).version)) count.old += 1;
  } }));
  steps.sort((a, b) => a.at - b.at).forEach(({ run }) => run());
  return { ...count, wrong: [...truth].filter(([id, { version }]) => copy.get(id).version !== version).length };
};
const part = (some, all) => `${(some / all * 100).toFixed(1)}%`;
export const T2 = () => CASES.map(([name, setting]) => {
  const { screens, failed, old } = play(setting);
  return [name, part(failed, screens), part(old, screens)];
});
