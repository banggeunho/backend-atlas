// dbt 프로젝트를 임시 폴더에 만들고 돌린다. 처음 한 번 labs/dw-common/setup.sh로 dbt를 설치해 둔다.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DuckDBInstance } from '@duckdb/node-api';

const run = promisify(execFile);
const DBT = fileURLToPath(new URL('./.venv/bin/dbt', import.meta.url));
const PROJECT = `name: shop
version: "1.0"
profile: shop
model-paths: [models]
test-paths: [tests]
macro-paths: [macros]
snapshot-paths: [snapshots]
models: { +materialized: table }
flags: { send_anonymous_usage_stats: false }
`;
const PROFILE = `shop:
  target: lab
  outputs:
    lab: { type: duckdb, path: shop.duckdb, schema: main, threads: 1 }
`;

export const openDbt = (files) => {
  if (!existsSync(DBT)) throw new Error('dbt가 없음: labs/dw-common/setup.sh를 먼저 실행');
  const dir = mkdtempSync(join(tmpdir(), 'dbt-lab-'));
  const write = (more) => Object.entries(more).forEach(([path, text]) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  });
  write({ 'dbt_project.yml': PROJECT, 'profiles.yml': PROFILE, ...files });
  // 실패한 테스트도 결과로 읽는다. 결과 파일이 없으면 명령이 틀린 것이다
  const dbt = async (...args) => {
    const result = join(dir, 'target/run_results.json');
    rmSync(result, { force: true });
    const done = await run(DBT, ['--no-use-colors', ...args, '--project-dir', dir, '--profiles-dir', dir], { cwd: dir, timeout: 90_000, env: { ...process.env, DO_NOT_TRACK: '1' } }).catch((error) => error);
    const results = existsSync(result) ? JSON.parse(readFileSync(result, 'utf8')).results : [];
    if (done.code && results.length === 0) throw new Error(`dbt ${args.join(' ')}: ${done.stdout}${done.stderr ?? ''}`);
    return { out: done.stdout, results: results.map((one) => ({ name: one.unique_id.split('.')[2], kind: one.unique_id.split('.')[0], status: one.status, failures: one.failures })) };
  };
  // dbt가 끝난 사이에만 DB를 연다. DuckDB 파일은 한 프로세스만 쓸 수 있다
  const sql = async (text) => {
    const instance = await DuckDBInstance.create(join(dir, 'shop.duckdb'));
    const db = await instance.connect();
    try {
      return (await db.runAndReadAll(text)).getRowObjectsJson();
    } finally {
      db.closeSync();
      instance.closeSync();
    }
  };
  return { dir, write, dbt, sql, read: (path) => readFileSync(join(dir, path), 'utf8'), close: () => rmSync(dir, { recursive: true, force: true }) };
};
