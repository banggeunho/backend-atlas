// lab.test.mjs가 컨테이너 안에서 실행하는 장면. SQL은 원고에서 읽는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';

const book = openChapter('security/07-refresh-token');
const [lock, take, close] = book.codeOf('갱신 토큰을 한 번만 쓰게 하는 SQL').split('\n\n').map((part) => part.replace(/^--.*\n/, '').replace(/;$/, ''));
const [a, b, watch] = [await session('a'), await session('b'), await session('watch')];
await watch.rows(`
  DROP TABLE IF EXISTS refresh, family;
  CREATE TABLE family (id int PRIMARY KEY, user_id int NOT NULL, ends_at timestamptz NOT NULL, closed_at timestamptz);
  CREATE TABLE refresh (hash text PRIMARY KEY, family_id int NOT NULL REFERENCES family, used_at timestamptz, idle_until timestamptz NOT NULL);
  INSERT INTO family VALUES (1, 41, now() + interval '180 days'), (2, 42, now() - interval '1 second');
  INSERT INTO refresh VALUES ('R1', 1, NULL, now() + interval '30 days'), ('S1', 2, NULL, now() + interval '30 days');`);
const give = (hash) => watch.rows(`INSERT INTO refresh VALUES ($1, 1, NULL, now() + interval '30 days')`, [hash]);
const count = async (db, sql, hash) => (await db.rows(sql, [hash])).length;

// 원고의 세 문장을 차례로 실행한다
const turn = async (db, hash) => {
  if (!(await count(db, lock, hash))) return '거절';
  if (await count(db, take, hash)) return '새것을 줌';
  return (await count(db, close, hash)) ? '닫음' : '거절';
};
const whole = async (db, hash) => {
  await db.rows('BEGIN');
  const result = await turn(db, hash);
  await db.rows('COMMIT');
  return result;
};
const usedLongAgo = (hash) => watch.rows(`UPDATE refresh SET used_at = now() - interval '11 seconds' WHERE hash = $1`, [hash]);

const SCENES = {
  // 닫는 중에 온 새것의 갱신은 기다렸다가 거절된다
  async race() {
    await whole(a, 'R1');
    await give('R2');
    await usedLongAgo('R1');
    await a.rows('BEGIN');
    const closing = await turn(a, 'R1');
    const waiting = whole(b, 'R2');
    await waitBlocked(watch, b.pid);
    await a.rows('COMMIT');
    return { closing, waiting: await waiting };
  },
  // 방금 쓴 것은 봐주고, 11초 전에 쓴 것이 다시 오면 받아 둔 새것까지 끊는다
  async reuse() {
    const first = await whole(a, 'R1');
    await give('R2');
    const soon = await whole(a, 'R1');
    await usedLongAgo('R1');
    const late = await whole(b, 'R1');
    return { first, soon, late, next: await whole(a, 'R2'), ended: await whole(a, 'S1') };
  },
};
report(await SCENES[process.argv[2]]());
process.exit(0);
