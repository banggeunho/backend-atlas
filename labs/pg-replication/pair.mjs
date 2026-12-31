// 프라이머리 DB와 레플리카를 한 대씩 띄운다. 레플리카는 프라이머리 DB의 네트워크를 함께 쓰므로 포트만 다르다.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { connect, runFile, waitFor } from '../pg-common/pg.mjs';

const COMMON = fileURLToPath(new URL('../pg-common/', import.meta.url));
const IMAGE = 'postgres:19.0-trixie';
const REPLICA_PORT = 5433;
export const SETTINGS = { shared_buffers: '32MB', max_wal_size: '96MB', max_connections: 20, max_wal_senders: 4, max_replication_slots: 4, temp_file_limit: '64MB', autovacuum: 'off' };

export const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 90_000, stdio: ['ignore', 'pipe', 'pipe'] });
const limits = (name) => ['run', '-d', '--name', name, '--memory', '256m', '--memory-swap', '256m', '--pids-limit', '100', '-v', `${COMMON}:/common:ro`, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust'];
const flags = (settings) => Object.entries({ ...SETTINGS, ...settings }).flatMap(([key, value]) => ['-c', `${key}=${value}`]);

const ready = (name) => waitFor(() => {
  try {
    return docker('exec', name, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-XAtc', 'SELECT 1').trim() === '1';
  } catch {
    return false;
  }
}, `${name} 준비`, 60_000);

const startPrimary = async (create, name, settings, lifetime) => {
  create(...limits(name), '--network', 'none', IMAGE, 'timeout', String(lifetime), 'docker-entrypoint.sh', 'postgres', ...flags(settings));
  await ready(name);
};

const COPY_THEN_START = `
  mkdir -p "$PGDATA" && chown -R postgres "$PGDATA" /var/lib/postgresql && chmod 700 "$PGDATA" && cd /
  [ -f "$PGDATA/PG_VERSION" ] || gosu postgres pg_basebackup -h 127.0.0.1 -p 5432 -U postgres -D "$PGDATA" -c fast -R -S replica1 -X stream
  exec gosu postgres postgres "$@"`;

const startReplica = async (create, name, primary, settings, lifetime) => {
  create(...limits(name), '--network', `container:${primary}`, '-e', `PGPORT=${REPLICA_PORT}`, IMAGE,
    'timeout', String(lifetime), 'bash', '-ec', COPY_THEN_START, 'start', ...flags(settings));
  await ready(name);
};

export const startPair = async ({ orders = 5000, settings = {}, lifetime = 560 } = {}) => {
  const [primary, replica] = [{ name: 'node-pg-replication' }, { name: 'node-pg-replication-replica' }];
  // 이름이 같은 남의 컨테이너를 지우지 않도록 이번에 만든 것의 ID만 적어 둔다.
  const created = [];
  const create = (...args) => created.unshift(docker(...args).trim());
  const stop = () => created.splice(0).forEach((id) => { try { docker('rm', '-f', '-v', id); } catch { /* 이미 없음 */ } });
  try {
    await startPrimary(create, primary.name, settings, lifetime);
    for (const file of ['schema.sql', 'load.sql']) runFile(primary, file, { tables: 'orders', order_rows: orders });
    const p = await connect(primary);
    await p.query("SELECT pg_create_physical_replication_slot('replica1', true)");
    await startReplica(create, replica.name, primary.name, settings, lifetime);
    const pair = { primary, replica, p, r: await connect(replica), admin: await connect(primary), stop };
    await caughtUp(pair);
    return pair;
  } catch (error) {
    stop();
    throw error;
  }
};

export const caughtUp = ({ admin }) => waitFor(async () =>
  (await admin.value('SELECT coalesce(bool_and(replay_lsn >= pg_current_wal_lsn()), false) FROM pg_stat_replication')) === 't', '레플리카가 따라잡음');

export const dataBytes = ({ name }) => Number(docker('exec', name, 'du', '-sb', '/var/lib/postgresql').split('\t')[0]);
