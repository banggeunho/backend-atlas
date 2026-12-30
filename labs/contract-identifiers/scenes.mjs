// 자릿수마다 JSON을 지나며 바뀐 번호를 세고, 번호의 종류마다 기본 키 인덱스의 크기를 잰다.
import { seeded } from '../cap-common/random.mjs';

const TRIES = 10_000;
const digits = (next, length) => String(1 + Math.floor(next() * 9)) + Array.from({ length: length - 1 }, () => Math.floor(next() * 10)).join('');
export function T1() {
  const next = seeded(11);
  return [15, 16, 17, 18, 19].map((length) => {
    const ids = Array.from({ length: TRIES }, () => digits(next, length));
    const changed = ids.filter((id) => BigInt(JSON.parse(`{"id":${id}}`).id) !== BigInt(id)).length;
    return [`${length}자리`, `${Math.round((changed / TRIES) * 100)}%`];
  });
}

const ROWS = 200_000;
const KINDS = [['순번 (bigint)', 'bigint', 'n'], ['UUIDv7', 'uuid', 'uuidv7()'], ['UUIDv4', 'uuid', 'gen_random_uuid()']];
export const T2 = async (main) => {
  const rows = [];
  for (const [i, [label, type, value]] of KINDS.entries()) {
    await main.rows(`CREATE TABLE t${i} (id ${type} PRIMARY KEY)`);
    // 한 번에 넣어도 인덱스에는 온 차례대로 하나씩 들어간다.
    await main.rows(`INSERT INTO t${i} SELECT ${value} FROM generate_series(1, ${ROWS}) AS n`);
    const { size } = await main.one(`SELECT pg_relation_size('t${i}_pkey') AS size`);
    rows.push([label, `${(Number(size) / 2 ** 20).toFixed(1)}MiB`]);
  }
  return rows;
};
