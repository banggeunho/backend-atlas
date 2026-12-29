// 서버마다 자기 DB를 갖게 한다. 한 PostgreSQL 안의 데이터베이스 여럿이지만 트랜잭션은 서로 걸치지 못한다.
import { session } from '../tx-common/session.mjs';

export const openDatabases = async (schemas) => {
  const admin = await session('admin');
  const opened = {};
  for (const [name, schema] of Object.entries(schemas)) {
    await admin.rows(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.rows(`CREATE DATABASE ${name}`);
    opened[name] = await session(name, { database: name });
    await opened[name].rows(schema);
  }
  await admin.end();
  return opened;
};

// 원고의 "-- 이름"으로 나눈 SQL을 이름마다 꺼낸다.
export const named = (source) => Object.fromEntries(
  source.split(/^-- (?=\w+)/m).filter((part) => part.trim()).map((part) => {
    const [head, ...body] = part.split('\n');
    return [head.match(/^\w+/)[0], body.join('\n').trim()];
  }),
);

export const inTransaction = async (db, body) => {
  await db.rows('BEGIN');
  try {
    const result = await body();
    await db.rows('COMMIT');
    return result;
  } catch (error) {
    await db.rows('ROLLBACK');
    throw error;
  }
};

// 정한 자리에서 일을 멈춘다. 이미 커밋한 것만 남는다.
export class Stopped extends Error {}
export const stopsAt = (place) => (here) => { if (here === place) throw new Stopped(here); };
export const untilStopped = async (work) => {
  try { return await work(); } catch (error) { if (error instanceof Stopped) return null; throw error; }
};
