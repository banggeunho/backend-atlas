// DB 연결 하나를 이름 붙여 다루고, 상대가 기다리는 것을 확인한다. Node.js 컨테이너 안에서 쓴다.
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';

export { pg, sleep };

// 마지막 줄에 결과를 적는다. 호스트의 lab.run()이 이 줄을 읽는다.
export const report = (value) => console.log(JSON.stringify(value));

// DB가 낸 오류만 값으로 바꾼다. 실습 코드의 실수는 그대로 던진다.
export const outcome = async (promise) => {
  try {
    const { rowCount, rows } = await promise;
    return { ok: true, count: rowCount, rows };
  } catch (error) {
    if (!error.code) throw error;
    return { ok: false, code: error.code, message: error.message };
  }
};

export const session = async (name, config = {}) => {
  const client = new pg.Client({ application_name: name, ...config });
  client.on('error', () => {});
  await client.connect();
  const rows = async (sql, params) => (await client.query(sql, params)).rows;
  const [{ pid }] = await rows('SELECT pg_backend_pid() AS pid');
  return {
    name, client, pid, rows,
    run: (sql, params) => outcome(client.query(sql, params)),
    one: async (sql, params) => (await rows(sql, params))[0],
    end: () => client.end(),
  };
};

export const waitUntil = async (check, what, limit = 10_000) => {
  const until = Date.now() + limit;
  while (Date.now() < until) {
    const found = await check();
    if (found) return found;
    await sleep(10);
  }
  throw new Error(`기다렸지만 되지 않음: ${what}`);
};

// 적은 연결이 모두 락을 기다릴 때 돌아온다. 그 뒤에 다음 문장을 보내면 순서가 정해진다.
export const waitBlocked = (watch, ...pids) => waitUntil(async () => {
  const { n } = await watch.one(
    `SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = ANY ($1) AND wait_event_type = 'Lock'`, [pids]);
  return n === pids.length;
}, `연결 ${pids}의 락 대기`);
