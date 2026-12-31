// lab.test.mjs가 컨테이너 안에서 실행하는 작은 프로그램.
import { outcome, report, session, sleep, waitBlocked } from './session.mjs';
import { openDataSource } from './orm.mjs';

const modes = {
  async blocked() {
    const [a, b, watch] = [await session('a'), await session('b'), await session('watch')];
    await a.rows('CREATE TEMP TABLE only_a (n int)');
    await a.rows('SELECT pg_advisory_lock(1)');
    const waiting = b.run('SELECT pg_advisory_lock(1)');
    await waitBlocked(watch, b.pid);
    await a.rows('SELECT pg_advisory_unlock(1)');
    return { waited: (await waiting).ok, failed: (await a.run('SELECT 1/0')).code, limit: (await watch.one('SHOW max_connections')).max_connections };
  },
  async recorded() {
    const { db, sent, pool } = await openDataSource({ entities: [], poolSize: 2 });
    await outcome(db.query('SELECT 1/0'));
    return { failed: sent[0].failed, hasPid: Number.isInteger(sent[0].pid), max: pool.options.max };
  },
  async broken() { throw new Error('일부러 낸 오류'); },
  async slow() { await sleep(60_000); },
  async terminated() { process.kill(process.pid, 'SIGTERM'); await sleep(60_000); },
};
report(await modes[process.argv[2]]());
process.exit(0);
