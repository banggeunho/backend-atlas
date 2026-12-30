// 논리 디코딩을 켠 PostgreSQL 19 하나. 변경 로그를 실제로 읽어 보는 장들이 함께 쓴다.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { startServer } from '../pg-common/pg.mjs';

export const startSource = async (settings = {}) => {
  const server = await startServer({ name: `node-flow-pg-${process.pid}`, settings: { wal_level: 'logical', max_replication_slots: '4', max_wal_senders: '4', ...settings } });
  const psql = (sql) => execFileSync('docker', ['exec', '-i', server.name, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-XAtq', '-v', 'ON_ERROR_STOP=1'], { encoding: 'utf8', input: sql, timeout: 120_000, maxBuffer: 64e6, stdio: ['pipe', 'pipe', 'pipe'] });
  const rows = (sql) => psql(sql).split('\n').filter(Boolean).map((line) => line.split('|'));
  // 오래 열어 둔 트랜잭션처럼, 기다리지 않고 따로 돌리는 연결
  const later = (sql) => promisify(execFile)('docker', ['exec', server.name, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-XAtq', '-v', 'ON_ERROR_STOP=1', ...sql.flatMap((one) => ['-c', one])], { encoding: 'utf8', timeout: 60_000 });
  return { run: psql, rows, one: (sql) => rows(sql)[0], later, exported: (slot) => openExported(server.name, slot), stop: server.stop };
};
export const withSource = async (work, settings) => {
  const db = await startSource(settings);
  try { return await work(db); } finally { db.stop(); }
};

/** 슬롯을 만들며 그 순간의 스냅숏을 내준다. 돌려준 이름은 연결을 닫기 전까지만 쓸 수 있다 */
const openExported = (name, slot) => new Promise((resolve, reject) => {
  const child = spawn('docker', ['exec', '-i', name, 'psql', 'host=127.0.0.1 user=postgres dbname=postgres replication=database', '-XAtq']);
  let text = '';
  child.on('error', reject);
  child.stderr.on('data', (chunk) => reject(new Error(String(chunk))));
  child.stdout.on('data', (chunk) => {
    text += chunk;
    if (!text.includes('\n')) return;
    const [, , snapshot] = text.trim().split('|');
    resolve({ snapshot, close: () => new Promise((done) => { child.on('close', done); child.stdin.end(); }) });
  });
  child.stdin.write(`CREATE_REPLICATION_SLOT ${slot} LOGICAL test_decoding (SNAPSHOT 'export');\n`);
});
