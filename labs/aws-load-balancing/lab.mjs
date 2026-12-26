import { leastOutstanding, random, roundRobin, sticky } from './balancers.mjs';
import { createRandom } from './random.mjs';
import { createServer, percentile, simulate } from './simulate.mjs';

const SEEDS = [1, 2, 3, 4, 5];
const REQUESTS = 10_000;
const MEAN_GAP_MS = 10;
const LIGHT_MS = 40;
const HEAVY_MS = 800;

const row = (cells) => console.log(cells.join('\t'));
const range = (values, unit = '') => {
  const [min, max] = [Math.min(...values), Math.max(...values)].map((v) => v.toLocaleString('en-US'));
  return min === max ? `${min}${unit}` : `${min}~${max}${unit}`;
};
const percent = (part, whole) => Math.round((100 * part) / whole);

// 평균 10ms마다 하나씩 온다. 열에 하나는 800ms, 나머지는 40ms짜리 일이다.
const makeRequests = (seed) => {
  const next = createRandom(seed);
  let at = 0;
  return Array.from({ length: REQUESTS }, () => {
    at += -Math.log(1 - next()) * MEAN_GAP_MS;
    return { at, work: next() < 0.1 ? HEAVY_MS : LIGHT_MS };
  });
};

const ALGORITHMS = [
  { name: '차례로', create: () => roundRobin() },
  { name: '무작위', create: (seed) => random(createRandom(seed + 100))() },
  { name: '적은 곳', create: () => leastOutstanding() },
];
const SITUATIONS = [
  { name: '모두 같음', first: {} },
  { name: '1번이 느림', first: { slowdown: 1.6 } },
  { name: '1번이 바로 실패', first: { failing: true } },
];

const p99Seconds = (results) => percentile(results.map((r) => r.took), 0.99) / 1000;
const seconds = (values, digits) => `${range(values.map((v) => Number(v.toFixed(digits))))}초`;

const measure = (first, create, seed) => {
  const servers = [createServer(first), ...Array.from({ length: 3 }, () => createServer())];
  const results = simulate(makeRequests(seed), servers, create(seed));
  const succeeded = results.filter((r) => !r.failed);
  return {
    share: percent(servers[0].count, REQUESTS),
    p99: p99Seconds(succeeded),
    lightP99: p99Seconds(succeeded.filter((r) => r.work === LIGHT_MS)),
    failed: percent(results.filter((r) => r.failed).length, REQUESTS),
  };
};

const algorithms = () => {
  for (const { name, first } of SITUATIONS) {
    row([name, '1번 몫', 'p99', '가벼운 p99', '실패']);
    for (const { name: algorithm, create } of ALGORITHMS) {
      const runs = SEEDS.map((seed) => measure(first, create, seed));
      row([algorithm, range(runs.map((r) => r.share), '%'), seconds(runs.map((r) => r.p99), 1), seconds(runs.map((r) => r.lightP99), 2), range(runs.map((r) => r.failed), '%')]);
    }
    console.log();
  }
  console.log(`서버 4대, 시드마다 요청 ${REQUESTS.toLocaleString('en-US')}건, 시드 ${SEEDS.length}개의 최소~최대`);
};

const OLD_USERS = 800;
const NEW_USERS = 200;
const BIG = 'big';
const users = (prefix, count) => Array.from({ length: count }, (_, i) => `${prefix}${i}`);

// 서버 2대일 때 온 사용자가 4대로 늘린 뒤에도 요청한다. 늘린 뒤의 요청만 센다.
const afterScaleOut = ({ keep, big }, seed) => {
  const next = createRandom(seed);
  const pick = keep ? sticky(roundRobin()) : roundRobin();
  const two = [createServer(), createServer()];
  const old = [...(big ? [BIG] : []), ...users('old', OLD_USERS)];
  old.forEach((user) => pick(two, user));
  const everyone = [...old, ...users('new', NEW_USERS)];
  const four = [...two, createServer(), createServer()];
  const counts = [0, 0, 0, 0];
  for (let i = 0; i < REQUESTS; i += 1) {
    const user = big && next() < 0.3 ? BIG : everyone[Math.floor(next() * everyone.length)];
    counts[pick(four, user)] += 1;
  }
  return counts.map((c) => percent(c, REQUESTS));
};

const SCALE_OUTS = [
  { name: '고정 안 함', keep: false },
  { name: '고정 안 함, 큰 고객', keep: false, big: true },
  { name: '고정', keep: true },
  { name: '고정, 큰 고객', keep: true, big: true },
];

const scaleout = () => {
  row(['방식', '1번', '2번', '3번', '4번']);
  for (const item of SCALE_OUTS) {
    const runs = SEEDS.map((seed) => afterScaleOut(item, seed));
    row([item.name, ...[0, 1, 2, 3].map((i) => range(runs.map((r) => r[i]), '%'))]);
  }
  console.log(`\n늘린 뒤 요청 ${REQUESTS.toLocaleString('en-US')}건, 시드 ${SEEDS.length}개의 최소~최대`);
};

const scenario = { algorithms, scaleout }[process.argv[2] ?? 'algorithms'];
if (!scenario) throw new Error('사용법: node lab.mjs algorithms|scaleout');
scenario();
