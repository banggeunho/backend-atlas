import { COUNTRIES, DEFAULTS, EDGE_RTT, RENDER_MS, readAssumptions } from './assumptions.mjs';
import { estimateCountries, estimateWhole } from './estimate.mjs';
import { createRandom } from './random.mjs';
import { simulate } from './simulate.mjs';

const print = (rows) => rows.forEach((row) => console.log(row.join('\t')));
const percent = (ratio) => `${Math.round(100 * ratio)}%`;
const whole = (value) => Math.round(value).toLocaleString('en-US');

const estimate = (args) => {
  const assumptions = readAssumptions(args);
  const total = estimateWhole(assumptions);
  print([
    ['나라', '초당', '히트율', '오리진', '첫 응답'],
    ...estimateCountries(assumptions).map((c) => [
      c.name, whole(c.requests), percent(c.hit), whole(c.origin), `${whole(c.response)}ms`,
    ]),
  ]);
  console.log();
  print([
    ['계산한 값', '결과'],
    ['오리진 요청', `초당 ${whole(total.origin)}건`],
    ['서버', `${total.servers}대`],
    ['결제 연결, 다시 씀', `${whole(total.reused)}개`],
    ['결제 연결, 한 대에', `${whole(total.reusedPerServer)}개`],
    ['결제 연결, 쌓임', `${whole(total.piled)}개`],
    ['한 달 무효화', `${whole(total.paths)}개`],
    ['무효화 요금', `${whole(total.pathCost)}달러`],
  ]);
};

const SEEDS = [1, 2, 3];
const CACHES = [
  ['60초', { ttl: 60 }],
  ['60초, Shield', { ttl: 60, shield: true }],
  ['600초', { ttl: 600 }],
  ['600초, Shield', { ttl: 600, shield: true }],
  ['600초, 공통', { ttl: 600, shield: true, shared: true }],
];

const spread = (values, show) => {
  const [low, high] = [show(Math.min(...values)), show(Math.max(...values))];
  return low === high ? low : `${low}~${high}`;
};

// 서울의 캐시에서 찾으면 서울까지 다녀오되 화면을 새로 만들지 않는다.
const usResponse = ({ us }) => {
  const { rtt } = COUNTRIES.find(({ id }) => id === 'us');
  return 3 * EDGE_RTT + (1 - us.hits / us.total) * rtt + (us.origin / us.total) * RENDER_MS;
};

const cache = (args) => {
  if (args.length > 0) throw new Error('cache는 값을 바꿀 수 없습니다. estimate를 쓰세요');
  const rows = CACHES.map(([name, options]) => {
    const runs = SEEDS.map((seed) =>
      simulate({ requests: DEFAULTS, seconds: 3_600, warmup: 2 * options.ttl, next: createRandom(seed), ...options }));
    const hit = (id) => spread(runs.map((run) => run[id].hits / run[id].total), percent);
    const origin = runs.map((run) => (run.kr.origin + run.jp.origin + run.us.origin) / 3_600);
    return [name, hit('kr'), hit('jp'), hit('us'), spread(origin, whole), `${spread(runs.map(usResponse), whole)}ms`];
  });
  print([['설정', '한국', '일본', '미국', '오리진', '미국 응답'], ...rows]);
};

const scenarios = { estimate, cache };
const [name, ...args] = process.argv.slice(2);
if (!scenarios[name]) throw new Error(`사용법: node lab.mjs ${Object.keys(scenarios).join('|')}`);
scenarios[name](args);
