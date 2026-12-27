import { execFile } from 'node:child_process';
import http from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import { fetchStock, readStats, resetStock } from './api.mjs';
import { allAtOnce } from './methods.mjs';
import { mapLimit } from './map-limit.mjs';
import { percentile } from './stats.mjs';

const print = (cells) => console.log(cells.map((cell) => (typeof cell === 'number' ? cell.toFixed(1) : cell)).join('\t'));

const waitReady = async (left = 50) => {
  try {
    await resetStock();
  } catch (error) {
    if (left === 0) throw error;
    await pause(200);
    await waitReady(left - 1);
  }
};

// 조건마다 새 프로세스에서 실행해 앞 조건의 메모리와 연결이 섞이지 않게 한다. 죽은 이유도 돌려준다.
const runJob = (args) =>
  new Promise((resolve) => {
    const startedAt = performance.now();
    execFile(process.execPath, ['--expose-gc', 'job.mjs', ...args.map(String)], { timeout: 60_000 }, (error, stdout, stderr) => {
      if (!error) return resolve(JSON.parse(stdout));
      const reason = stderr.split('\n').find((line) => /FATAL|Error|EMFILE/.test(line)) ?? 'stderr 없음';
      return resolve({ died: `${error.signal ?? error.code}: ${reason.slice(0, 160)}`, ms: performance.now() - startedAt });
    });
  });

const report = async (name, args) => {
  await resetStock();
  const result = await runJob(args);
  const { received, finished, maxOpen, closedEarly } = await readStats();
  if (result.died) return print([name, result.ms, result.died, `받음 ${received}`, `답함 ${finished}`, `동시 ${maxOpen}`, `끊김 ${closedEarly}`]);
  const { ms, times, rss, heapUsed, heapFirst, heapPeak } = result;
  const calls = times.length ? [percentile(times, 50), percentile(times, 95)] : ['-', '-'];
  return print([name, ms, ...calls, rss, heapUsed, heapFirst, heapPeak, received, maxOpen]);
};
const HEAD = ['조건', '전체 ms', '호출 p50', '호출 p95', 'rss 증가', 'heap 증가', '시작 heap', '최대 heap', '받은 수', '최대 동시'];

const sizes = async () => {
  print(HEAD);
  await report('프로미스만 10000', ['promises', 10_000]);
  await report('한꺼번에 100', ['all', 100]);
  await report('한꺼번에 1000', ['all', 1_000]);
  await report('한꺼번에 10000', ['all', 10_000]);
  await report('동시 100, 10000', ['limit', 10_000, 100]);
};

const team = async () => {
  print(HEAD);
  await report('고친 재고 대조, 동시 50', ['team', 10_000, 50]);
};

const methods = async () => {
  print(HEAD);
  await report('한꺼번에', ['all', 10_000]);
  await report('100개씩 묶음', ['chunks', 10_000, 100]);
  await report('동시 100개', ['limit', 10_000, 100]);
};

const levels = async () => {
  print(HEAD);
  for (const max of [10, 50, 100, 200, 400]) await report(`동시 ${max}`, ['limit', 5_000, max, '?even']);
};

// 1000개 가운데 201번째가 실패한다. 부른 쪽이 실패를 안 뒤에도 요청이 이어지는지 본다.
const COUNT = 1_000;
const FAIL_QUERY = '?even&fail=200';
const ids = Array.from({ length: COUNT }, (_, id) => id);

const limitOnly = (items, max, work) => {
  const entries = items.entries();
  const run = async () => {
    for (const [, item] of entries) await work(item);
  };
  return Promise.all(Array.from({ length: max }, run));
};

const reportFailure = async (name, start) => {
  await resetStock();
  let caught = false;
  await start().catch(() => (caught = true));
  const atError = await readStats();
  await pause(2_000);
  const later = await readStats();
  print([name, caught ? '오류 받음' : '오류 없음', atError.received, later.received, later.finished, later.closedEarly]);
};

const failure = async () => {
  print(['방법', '결과', '오류 때 받은 수', '2초 뒤 받은 수', '끝까지 답한 수', '도중에 끊긴 수']);
  const call = (id, signal) => fetchStock(id, { signal, query: FAIL_QUERY });
  await reportFailure('Promise.all', () => allAtOnce(ids, (id) => call(id)));
  await reportFailure('동시 50개, 멈춤 없음', () => limitOnly(ids, 50, (id) => call(id)));
  await reportFailure('동시 50개, 멈춤과 취소', () => mapLimit(ids, 50, call));
};

const timeUp = (ms) => pause(ms, undefined, { ref: false }).then(() => Promise.reject(new Error('시간 초과')));

const cancel = async () => {
  print(['방법', '결과', '포기한 때 받은 수', '2초 뒤 받은 수', '끝까지 답한 수', '도중에 끊긴 수']);
  const slow = ids.slice(0, 50);
  const query = '?ms=1000';
  await reportFailure('Promise.race 200ms', () => Promise.race([allAtOnce(slow, (id) => fetchStock(id, { query })), timeUp(200)]));
  const signal = AbortSignal.timeout(200);
  await reportFailure('AbortSignal.timeout 200ms', () => allAtOnce(slow, (id) => fetchStock(id, { query, signal })));
};

// 연결 열 개짜리 커넥션 풀을 대량 작업과 상품 화면이 함께 쓴다.
const callThrough = (agent, id) =>
  new Promise((resolve, reject) => {
    const request = http.get(`http://stock:8080/stock/${id}?even`, { agent }, (response) => {
      response.on('error', reject).on('data', () => {}).on('end', resolve);
    });
    request.on('error', reject);
  });

const timePages = async (agent, untilMs) => {
  const startedAt = performance.now();
  const pages = [];
  while (performance.now() - startedAt < untilMs) {
    const sentAt = performance.now();
    pages.push(callThrough(agent, 1).then(() => performance.now() - sentAt));
    await pause(100);
  }
  return Promise.all(pages);
};

const reportPool = async (name, startBulk) => {
  await resetStock();
  const agent = new http.Agent({ keepAlive: true, maxSockets: 10 });
  const startedAt = performance.now();
  let bulkMs = 0;
  const bulk = startBulk(agent).then(() => (bulkMs = performance.now() - startedAt));
  const pages = await timePages(agent, 3_000);
  await bulk;
  agent.destroy();
  print([name, percentile(pages, 50), percentile(pages, 95), Math.max(...pages), bulkMs]);
};

const pool = async () => {
  print(['상황', '화면 p50', '화면 p95', '화면 최대', '대량 작업']);
  const bulkIds = Array.from({ length: 2_000 }, (_, id) => id);
  await reportPool('대량 작업 없음', async () => {});
  await reportPool('한꺼번에 2000', (agent) => allAtOnce(bulkIds, (id) => callThrough(agent, id)));
  await reportPool('동시 5', (agent) => mapLimit(bulkIds, 5, (id) => callThrough(agent, id)));
};

await waitReady();
await { sizes, team, methods, levels, failure, cancel, pool }[process.argv[2]]();
process.exit(0);
