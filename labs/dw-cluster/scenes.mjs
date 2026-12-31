// 하루 치 주문을 블록 100개로 저장하고, 정렬 순서와 넣는 방법에 따라 읽은 블록을 센다.
import { openDuck } from '../dw-common/duck.mjs';
import { readOf } from '../dw-common/shop.mjs';

const BLOCK = 4096;
const BLOCKS = 100;
const DAY = `CREATE TABLE day AS SELECT i AS order_id, CAST(hash(i) % 300 + 1 AS BIGINT) AS seller_id,
  (['paid', 'shipped', 'done', 'cancel'])[CAST(1 + hash(i * 13) % 4 AS BIGINT)] AS status,
  CAST((hash(i * 7) % 900 + 100) * 100 AS BIGINT) AS amount FROM range(${BLOCK * BLOCKS}) t(i)`;

const withDay = async (work) => {
  const duck = await openDuck();
  try {
    await duck.run(DAY);
    const store = async (name, order, where = 'true') => {
      const file = `'${duck.dir}/${name}.parquet'`;
      await duck.run(`COPY (SELECT * FROM day WHERE ${where} ORDER BY ${order}) TO ${file} (FORMAT parquet, ROW_GROUP_SIZE ${BLOCK})`);
      return file;
    };
    const blocks = async (from, where) => (await readOf(duck, `SELECT sum(amount) FROM ${from} WHERE ${where}`)).groups;
    return await work({ store, blocks, dir: duck.dir });
  } finally { duck.close(); }
};

export const T1 = () => withDay(async ({ store, blocks }) => {
  const rows = [];
  for (const [label, order] of [['들어온 차례대로', 'order_id'], ['판매자, 상태', 'seller_id, status'], ['상태, 판매자', 'status, seller_id']]) {
    const file = await store(`t${rows.length}`, order);
    const read = [];
    for (const where of ['seller_id = 7', "status = 'cancel'", "seller_id = 7 AND status = 'cancel'"]) read.push(`${await blocks(file, where)}개`);
    rows.push([label, ...read]);
  }
  return rows;
});

// 판매자로 정렬해 넣지만, 나눠 넣는 횟수가 다르다
export const T2 = () => withDay(async ({ store, blocks, dir }) => {
  const rows = [];
  for (const times of [1, 10, 100]) {
    for (let part = 0; part < times; part += 1) await store(`p${times}-${part}`, 'seller_id', `order_id // ${(BLOCK * BLOCKS) / times} = ${part}`);
    rows.push([times === 1 ? '한 번에' : `${times}번에 나눠`, `${await blocks(`'${dir}/p${times}-*.parquet'`, 'seller_id = 7')}개`]);
  }
  const again = await store('again', 'seller_id');
  return [...rows, ['100번 나눠 넣고 다시 정렬', `${await blocks(again, 'seller_id = 7')}개`]];
});
