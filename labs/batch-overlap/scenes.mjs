// 같은 날의 정산 둘이 시작할 수 있는지, 막는 표시가 언제 풀리는지 본다.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, sleep, waitBlocked, waitUntil } from '../tx-common/session.mjs';

const book = openChapter('batch/08-overlap');
const INDEX = book.codeOf('끝나지 않은 실행만 하나로 막기');
const START = book.codeOf('시작을 알리고 실행 번호 받기');
const TODAY = '2026-12-28';
const db = await session('main');
const table = (rule) => db.rows(`DROP TABLE IF EXISTS runs, leases, beats;
  CREATE TABLE runs (run_no int GENERATED ALWAYS AS IDENTITY, job text NOT NULL, target_date date NOT NULL, status text NOT NULL, generation int NOT NULL DEFAULT 1, started_by text);
  CREATE TABLE leases (id int, until timestamptz); CREATE TABLE beats (n int); ${rule}`);
const ALL = 'CREATE UNIQUE INDEX one_ever ON runs (job, target_date);';

// 조회하고 넣기: 배치 이름만 본다. 둘이 조회를 마친 뒤에 넣는다.
const look = async (client) => (await client.rows(`SELECT 1 FROM runs WHERE job = 'settlement' AND status = 'running'`)).length === 0;
const plain = (client, day) => client.run(`INSERT INTO runs (job, target_date, status) VALUES ('settlement', $1, 'running') RETURNING run_no`, [day]);
const starters = {
  look: { rule: '', async pair(a, b, days) {
    const free = [await look(a), await look(b)];
    return Promise.all([a, b].map(async (client, i) => (free[i] ? (await plain(client, days[i])).ok : false)));
  } },
  all: { rule: ALL, pair: (a, b, days) => Promise.all([a, b].map(async (client, i) => (await plain(client, days[i])).ok)) },
  running: { rule: INDEX, pair: (a, b, days) => Promise.all([a, b].map(async (client, i) => (await client.rows(START, [days[i], client.name])).length === 1)) },
};
const heldBy = {
  session: async () => (await db.one('SELECT pg_try_advisory_lock(28) AS ok')).ok,
  lease: async () => (await db.one('SELECT NOT EXISTS (SELECT 1 FROM leases WHERE until > clock_timestamp()) AS ok')).ok,
  runs: async () => (await db.rows(START, [TODAY, 'new'])).length === 1,
};
const countBeats = async () => (await db.one('SELECT count(*)::int AS n FROM beats')).n;
const isWorking = async () => { const before = await countBeats(); await sleep(300); return (await countBeats()) > before; };

const scenes = {
  async start() {
    const [a, b] = [await session('a'), await session('b')];
    const rows = [];
    for (const { rule, pair } of Object.values(starters)) {
      await table(rule);
      const same = (await pair(a, b, [TODAY, TODAY])).filter(Boolean).length;
      await table(rule);
      await db.rows(`INSERT INTO runs (job, target_date, status) VALUES ('settlement', $1, 'done')`, [TODAY]);
      const again = (await pair(a, b, [TODAY, TODAY])).some(Boolean);
      await table(rule);
      await plain(db, '2026-12-27');
      const other = (await pair(a, b, [TODAY, TODAY])).some(Boolean);
      rows.push({ same, again, other });
    }
    return rows;
  },
  // 늦은 쪽의 넣기는 앞의 커밋을 기다렸다가 0줄을 받는다.
  async waits() {
    await table(INDEX);
    const [a, b] = [await session('a'), await session('b')];
    await a.rows('BEGIN');
    const first = await a.rows(START, [TODAY, 'a']);
    const second = b.rows(START, [TODAY, 'b']);
    await waitBlocked(db, b.pid);
    await a.rows('COMMIT');
    const owner = (await b.one(`SELECT started_by FROM runs WHERE target_date = $1 AND status = 'running'`, [TODAY])).started_by;
    const late = (await second).length;
    await db.rows('UPDATE runs SET generation = generation + 1');
    const taken = await b.one('SELECT started_by, generation FROM runs');
    await db.rows(`UPDATE runs SET status = 'done'`);
    const retried = (await a.rows(START, [TODAY, 'a'])).length;
    return { retried, first: first.length, given: first[0].generation, second: late, owner, taken };
  },
  async release() {
    const result = {};
    for (const [method, tryStart] of Object.entries(heldBy)) {
      const hold = async () => {
        await db.rows('SELECT pg_advisory_unlock_all()');
        await table(INDEX);
        const child = spawn(process.execPath, [fileURLToPath(new URL('./holder.mjs', import.meta.url)), method], { stdio: 'inherit' });
        await waitUntil(async () => (await countBeats()) > 1, '정산이 일을 시작함');
        return child;
      };
      const killed = await hold();
      killed.kill('SIGKILL');
      await waitUntil(async () => (await db.one(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name LIKE 'holder%'`)).n === 0, '연결이 사라짐');
      const dead = { now: await tryStart() };
      await sleep(2_100);
      dead.later = dead.now || await tryStart();

      const cut = await hold();
      const early = await tryStart();
      await db.rows(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name LIKE 'holder%'`);
      await waitUntil(async () => (await db.one(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name LIKE 'holder%'`)).n === 0, '연결이 끊김');
      const lost = { now: await tryStart() };
      await sleep(2_100);
      lost.later = lost.now || await tryStart();
      lost.working = await isWorking();
      cut.kill('SIGKILL');

      const slow = await hold();
      await sleep(2_100);
      const long = { started: await tryStart(), working: await isWorking() };
      slow.kill('SIGKILL');
      await waitUntil(async () => (await db.one(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name LIKE 'holder%'`)).n === 0, '연결이 사라짐');
      result[method] = { early, dead, lost, long };
    }
    return result;
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
