// 기본 백업과 보관한 WAL로 같은 컨테이너 안에 두 번째 서버를 되살린다.
import { execFileSync } from 'node:child_process';
import { connect, startServer, waitFor } from '../pg-common/pg.mjs';
import { code } from './chapter.mjs';

export const HOME = '/var/lib/postgresql';
export const ARCHIVE = '/arch';
const RESTORED = `${HOME}/restored`;
const LOG = `${HOME}/restored.log`;
const PORT = 5433;

const ARCHIVING = { archive_mode: 'on', archive_command: '/opt/arch.sh %p %f' };

const exec = (args, input) => execFileSync('docker', ['exec', ...(input === undefined ? [] : ['-i']), ...args], { encoding: 'utf8', timeout: 120_000, input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
export const asPostgres = (server, script, input) => exec(['-u', 'postgres', server.name, 'bash', '-c', script], input);
const attempt = (server, script) => {
  try { return { ok: true, output: asPostgres(server, `(${script}) 2>&1`) }; } catch (error) { return { ok: false, output: error.stdout }; }
};
export const tryAsPostgres = attempt;

// 보관 명령은 원고의 스크립트를 그대로 쓴다.
export const startArchiving = async (lifetime = 580) => {
  const server = await startServer({ name: 'node-pg-recovery', settings: { shared_buffers: '64MB', max_wal_size: '128MB', ...ARCHIVING }, lifetime });
  exec(['-u', 'root', server.name, 'bash', '-c', `mkdir -p ${ARCHIVE} && chown postgres ${ARCHIVE} && cat > /opt/arch.sh && chmod 755 /opt/arch.sh`], `${code('보관 명령이 부르는 스크립트')}\n`);
  return server;
};

// 원고의 보관 설정을 새 서버의 설정 파일에 그대로 붙이고 켜지는지 본다.
export const startWithSettings = (server, settings) => {
  const dir = `${HOME}/conf`;
  asPostgres(server, `initdb -D ${dir} -A trust > /dev/null && cat >> ${dir}/postgresql.conf`, `${settings}\n`);
  const started = attempt(server, `pg_ctl -D ${dir} -l ${dir}.log -o "-p 5434 -c shared_buffers=16MB" -w -t 30 start`);
  const command = started.ok ? asPostgres(server, "psql -XqAt -h 127.0.0.1 -p 5434 -U postgres -c 'SHOW archive_command'").trim() : '';
  attempt(server, `pg_ctl -D ${dir} -m immediate stop`);
  asPostgres(server, `rm -rf ${dir} ${dir}.log`);
  return { ok: started.ok, command };
};

// 지금까지의 WAL을 파일 하나로 끝내고, 그 파일이 보관될 때까지 기다린다.
export const closeWalFile = async (server, db) => {
  const file = await db.value('SELECT pg_walfile_name(pg_current_wal_insert_lsn())');
  await db.query('SELECT pg_switch_wal()');
  // 보관소에 이름이 보여도 아직 복사 중일 수 있다. 서버는 명령이 성공한 뒤에 .done을 남긴다.
  await waitFor(() => attempt(server, `test -f "$PGDATA/pg_wal/archive_status/${file}.done"`).ok, `${file} 보관`);
  return file;
};

export const takeBackup = (server, name = 'base') => asPostgres(server, `pg_basebackup -h 127.0.0.1 -p 5432 -U postgres -D ${HOME}/${name} -c fast`);
export const verifyBackup = (server, name = 'base') => attempt(server, `pg_verifybackup ${HOME}/${name}`);

const RESTORE_COMMAND = `restore_command = 'cp ${ARCHIVE}/%f %p'`;
const TO_THE_END = `${RESTORE_COMMAND}\nrecovery_target_action = 'promote'`;
// 백업 뒤의 커밋을 늦춰 적용한다. 백업을 푼 서버를 늦춘 레플리카 대신 쓴다.
export const delayedBy = (seconds) => `${RESTORE_COMMAND}\nrecovery_min_apply_delay = '${seconds}s'`;
const hide = (settings, file) => (file ? settings.replace(RESTORE_COMMAND, `restore_command = 'test %f != ${file} && cp ${ARCHIVE}/%f %p'`) : settings);

const start = (server) => attempt(server, `pg_ctl -D ${RESTORED} -l ${LOG} -o "-p ${PORT} -c shared_buffers=32MB -c archive_mode=off" -w -t 60 start`);
export const removeRestored = (server) => {
  attempt(server, `pg_ctl -D ${RESTORED} -m immediate stop`);
  asPostgres(server, `rm -rf ${RESTORED} ${LOG}`);
};

// settings가 없으면 보관한 WAL의 끝까지 간다. 열렸거나 목표에서 멈췄으면 그 서버의 연결을, 아니면 로그를 돌려준다.
export const restore = async (server, { settings = TO_THE_END, missing, archive = true, settled = ['open', 'paused'] } = {}) => {
  removeRestored(server);
  asPostgres(server, `cp -a ${HOME}/base ${RESTORED}`);
  if (archive) asPostgres(server, `cat >> ${RESTORED}/postgresql.auto.conf && touch ${RESTORED}/recovery.signal`, `${hide(settings, missing)}\n`);
  start(server);
  const log = () => asPostgres(server, `cat ${LOG}`);
  const alive = () => attempt(server, `pg_ctl -D ${RESTORED} status`).ok;
  const state = await waitFor(() => {
    const { output } = attempt(server, `psql -X -qAt -h 127.0.0.1 -p ${PORT} -U postgres -c "SELECT CASE WHEN pg_is_in_recovery() THEN pg_get_wal_replay_pause_state() ELSE 'open' END"`);
    if (settled.includes(output?.trim())) return output.trim();
    return alive() ? null : 'closed';
  }, '되살린 서버의 결과', 60_000);
  if (state === 'closed') return { open: false, state, log: log() };
  return { open: true, state, log: log(), db: await connectRestored(server) };
};

// 원고의 psql 조각을 두 서버에서 차례로 실행한다.
export const psqlFile = (server, port, script) => asPostgres(server, `cd ${HOME} && psql -XqAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p ${port} -U postgres`, `${script}\n`);
export const PORTS = { primary: 5432, restored: PORT };

// 공용 connect는 포트를 받지 않으므로 psql이 읽는 환경 변수로 넘긴다.
const connectRestored = async (server) => {
  const db = await connect(server);
  const { code, message } = await db.run(`\\connect postgres postgres 127.0.0.1 ${PORT}\nSELECT 1`);
  if (code !== '00000') throw new Error(message);
  await db.query("SET statement_timeout = '60s'");
  return db;
};
