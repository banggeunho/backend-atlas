// 응답을 잃은 묶음을 다시 보낸다. 표가 최근 묶음을 기억하는지, 무엇을 다시 보내는지에 따라 줄 수를 센다.
import { n } from '../ch-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('clickhouse/04-retry');
const TABLE = book.codeOf('최근에 넣은 묶음을 기억하는 표');
const PLAIN = TABLE.replace(/\s*SETTINGS[\s\S]*$/, '');
if (PLAIN === TABLE) throw new Error('원고의 표에 설정이 있어야 함');
const rowOf = (i, more = {}) => ({ at: 1_796_100_000 + i, seller_id: i % 7, page: `/products/${i}`, ...more });
const batch = (from, count, more) => Array.from({ length: count }, (_, i) => rowOf(from + i, more));
const insert = async (ch, name, rows, token) => {
  const settings = { async_insert: 0, ...(token ? { insert_deduplication_token: token } : {}) };
  await ch.run(`INSERT INTO ${name} FORMAT JSONEachRow`, { body: rows.map((row) => JSON.stringify(row)).join('\n'), settings });
};
const count = async (ch, name) => (await ch.one(`SELECT count() AS c FROM ${name}`)).c;
const fresh = async (ch, name, sql) => {
  await ch.run(`DROP TABLE IF EXISTS ${name} SYNC`);
  await ch.run(sql.replace('CREATE TABLE events', `CREATE TABLE ${name}`));
};

export const T1 = async (ch) => {
  const first = batch(0, 1000);
  const cases = [
    ['그대로 다시', first],
    ['줄의 순서를 뒤집음', [...first].reverse()],
    ['새 줄 100개를 붙여 다시 묶음', [...first, ...batch(1000, 100)]],
    ['보낸 때를 새로 적음', batch(0, 1000, { at: 1_796_200_000 })],
  ];
  const rows = [];
  for (const [label, again] of cases) {
    const got = [];
    for (const sql of [PLAIN, TABLE]) {
      await fresh(ch, 'try_again', sql);
      await insert(ch, 'try_again', first);
      await insert(ch, 'try_again', again);
      got.push(n(await count(ch, 'try_again')));
    }
    rows.push([label, n(label.startsWith('새 줄') ? 1100 : 1000), ...got]);
  }
  return rows;
};
export const T2 = async (ch) => {
  const one = batch(0, 1000);
  const run = async (work, sql = TABLE) => {
    await fresh(ch, 'named', sql);
    await work();
    return n(await count(ch, 'named'));
  };
  const small = TABLE.replace(/non_replicated_deduplication_window\s*=\s*\d+/, 'non_replicated_deduplication_window = 3');
  return [
    ['내용이 같은 다른 묶음, 이름 없음', '2,000', await run(async () => { await insert(ch, 'named', one); await insert(ch, 'named', one); })],
    ['내용이 같은 다른 묶음, 이름을 다르게', '2,000', await run(async () => { await insert(ch, 'named', one, 'a'); await insert(ch, 'named', one, 'b'); })],
    ['다시 보냄, 이름은 같고 줄이 늘어남', '1,100', await run(async () => { await insert(ch, 'named', one, 'a'); await insert(ch, 'named', batch(0, 1100), 'a'); })],
    ['다른 묶음 셋 뒤에 다시 보냄, 셋만 기억', '4,000', await run(async () => {
      for (let i = 0; i < 4; i += 1) await insert(ch, 'named', batch(i * 1000, 1000));
      await insert(ch, 'named', one);
    }, small)],
  ];
};
/** 원고의 보내기: 응답을 잃으면 같은 묶음을 같은 이름으로 다시 보낸다 */
export const sendWith = async (ch, lose) => {
  await fresh(ch, 'sent', TABLE);
  let tries = 0;
  const insertOnce = async (rows, token) => {
    tries += 1;
    await insert(ch, 'sent', rows, token);
    if (tries <= lose) throw new Error('응답을 잃음');
  };
  const { send } = await book.evaluate('같은 묶음을 같은 이름으로 다시 보내기', { insertOnce, sleep: async () => {} }, ['send']);
  await send({ id: 'batch-1', rows: batch(0, 1000) });
  return { tries, rows: await count(ch, 'sent') };
};
/** 조회로 옮기기를 두 번 돌린 뒤의 줄 수 */
export const copyTwice = async (ch) => {
  await fresh(ch, 'source', PLAIN);
  await insert(ch, 'source', batch(0, 1000));
  const run = async (tail, settings = {}) => {
    await fresh(ch, 'copied', TABLE);
    for (let i = 0; i < 2; i += 1) await ch.run(`INSERT INTO copied SELECT * FROM source ${tail}`, { settings });
    return count(ch, 'copied');
  };
  return { all: await run('ORDER BY ALL'), column: await run('ORDER BY at'), named: await run('', { insert_deduplication_token: 'day-1' }) };
};
