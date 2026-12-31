// 메모리에 DuckDB를 하나 띄운다. 파일이 필요한 장면은 dir에 쓰고 close가 지운다.
import { DuckDBInstance } from '@duckdb/node-api';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const plain = (value) => (typeof value === 'bigint' ? Number(value) : value);

export const openDuck = async ({ threads = 2, memory = '512MB' } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'dw-lab-'));
  const instance = await DuckDBInstance.create(':memory:', { threads: String(threads), memory_limit: memory, temp_directory: dir });
  const db = await instance.connect();
  const rows = async (sql, params) => {
    const got = await db.runAndReadAll(sql, params);
    return got.getRowObjectsJson().map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, plain(value)])));
  };
  const run = async (sql) => { await db.run(sql); };
  const close = () => {
    db.closeSync();
    instance.closeSync();
    rmSync(dir, { recursive: true, force: true });
  };
  return { rows, run, dir, close, one: async (sql, params) => (await rows(sql, params))[0] };
};
