// 서버를 여섯 대에서 열두 대로 늘린 뒤의 여섯 가지 고장. 1초에 900건을 보내기로 했다.
import { arrivals, exponential, mean, pickOne, seeded } from '../cap-common/random.mjs';
import { serve } from '../cap-common/queue.mjs';

const SECONDS = 60;
const PLANNED = 900;
const normal = { sent: PLANNED, servers: 12, app: 20, db: 8, dbCpus: 8, line: 0.5, outside: 200, seats: 600, favorite: 0 };
export const CASES = {
  '번호표 행': { line: 1.25 },
  '무거워진 조회': { db: 10 },
  '한쪽으로 몰림': { favorite: 0.3 },
  '느려진 바깥': { outside: 1000 },
  '지친 시험 도구': { sent: 550 },
  '무거워진 코드': { app: 30 },
};

const busyIn = (served, count) => served.reduce((sum, { start, end }) =>
  sum + Math.max(0, Math.min(end, SECONDS) - Math.min(start, SECONDS)), 0) / SECONDS / count;
const pass = (random, served, ms) => served.map((one) => ({ arrive: one.end, first: one.first, work: exponential(random, ms / 1000) }))
  .sort((a, b) => a.arrive - b.arrive);
const through = (jobs, count) => {
  const served = serve(jobs, count).map((one, i) => ({ ...one, first: jobs[i].first }));
  return { served, busy: busyIn(served, count), waiting: served.filter((one) => one.arrive <= SECONDS && one.start > SECONDS).length };
};

export const observe = (change = {}) => {
  const it = { ...normal, ...change };
  const random = seeded(17);
  const times = arrivals(random, it.sent, SECONDS);
  // 바깥의 답을 기다리는 동안 자리를 쥔다
  const outside = through(times.map((at) => ({ arrive: at, first: at, work: it.outside / 1000 * (0.5 + random()) })), it.seats);
  const jobs = pass(random, outside.served, it.app).map((job) => ({ ...job, server: random() < it.favorite ? 0 : pickOne(random, it.servers) }));
  const each = Array.from({ length: it.servers }, (_, i) => through(jobs.filter((job) => job.server === i), 2));
  const db = through(pass(random, each.flatMap((one) => one.served), it.db), it.dbCpus);
  const line = through(pass(random, db.served, it.line), 1);
  const finished = line.served.filter((one) => one.end <= SECONDS);
  const cpu = each.map((one) => one.busy);
  return {
    planned: PLANNED,
    sent: Math.round(times.length / SECONDS),
    done: Math.round(finished.length / SECONDS),
    appCpu: mean(cpu),
    appMax: Math.max(...cpu),
    dbCpu: db.busy,
    lockWaits: line.waiting,
    seats: outside.busy,
  };
};
