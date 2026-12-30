// 행사 날 가장 바쁜 1분. 설계 하나를 넣으면 손님이 겪을 응답 시간을 셈한다.
import { arrivals, exponential, percentile, pickOne, seeded } from '../cap-common/random.mjs';
import { serve } from '../cap-common/queue.mjs';

const SECONDS = 60;
const ORDER = 0.025; // 요청 40건에 주문 하나
export const PEAK = 5333;

// edge: 서버까지 오지 않는 조회의 비율, cache: DB까지 가지 않는 조회의 비율
export const evening = ({ servers, dbCpus, edge = 0, cache = 0, lost = 0, rate = PEAK }) => {
  const random = seeded(23);
  const alive = servers - Math.round(servers * lost);
  const cpus = Array.from({ length: alive }, () => [0, 0]);
  const early = (server) => Math.min(...cpus[server]);
  let atEdge = 0;
  const toDb = [];
  const totals = [];
  const done = (order, arrive, end) => totals.push({ order, end, ms: (end - arrive) * 1000 });
  for (const at of arrivals(random, rate, SECONDS)) {
    const order = random() < ORDER;
    if (!order && random() < edge) { atEdge += 1; done(false, at, at + 0.005); continue; }
    const [a, b] = [pickOne(random, alive), pickOne(random, alive)];
    const server = early(a) <= early(b) ? a : b;
    const cpu = cpus[server].indexOf(early(server));
    const end = Math.max(at, cpus[server][cpu]) + exponential(random, 0.02);
    cpus[server][cpu] = end;
    if (!order && random() < cache) { done(false, at, end + 0.001); continue; }
    toDb.push({ arrive: end, work: exponential(random, order ? 0.02 : 0.008), order, first: at });
  }
  toDb.sort((x, y) => x.arrive - y.arrive);
  serve(toDb, dbCpus).forEach(({ end }, i) => done(toDb[i].order, toDb[i].first, end));
  const p99 = (list) => percentile(list.map((one) => one.ms), 99);
  return {
    perSecond: totals.filter((one) => one.end <= SECONDS).length / SECONDS,
    // 상품 화면의 약속과 견주려고 주문을 뺀다
    p99: p99(totals.filter((one) => !one.order)),
    orderP99: p99(totals.filter((one) => one.order)),
    atEdge: atEdge / totals.length,
  };
};
