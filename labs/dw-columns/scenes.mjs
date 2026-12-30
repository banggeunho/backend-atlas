// 표 1은 Parquet 파일을 실제로 읽어 재고, 표 2는 BigQuery 문서의 크기 규칙으로 계산한다.
import { openDuck } from '../dw-common/duck.mjs';
import { ordersSql, readOf } from '../dw-common/shop.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/01-columns');
const mb = (bytes) => `${(bytes / 1e6).toFixed(1)}MB`;

export const T1 = async () => {
  const duck = await openDuck();
  try {
    await duck.run(`COPY (${ordersSql({ rows: 600_000, days: 30 })}) TO '${duck.dir}/orders.parquet' (FORMAT parquet, ROW_GROUP_SIZE 20000)`);
    // max는 파일의 통계만 보고 답하므로, 값을 실제로 읽게 하는 계산을 쓴다
    const read = async (columns) => mb((await readOf(duck, `SELECT sum(hash(COLUMNS(${columns}))) FROM '${duck.dir}/orders.parquet'`)).bytes);
    return [
      ['금액 하나', await read("['amount']")],
      ['날짜, 판매자, 금액', await read("['order_date', 'seller_id', 'amount']")],
      ['주소만 빼고 전부', await read('* EXCLUDE (address)')],
      ['전부', await read('*')],
    ];
  } finally { duck.close(); }
};

export const T2 = async () => {
  const { scanned, priceOf } = await book.evaluate('고른 열로 읽을 양 셈하기', {}, ['scanned', 'priceOf']);
  const ORDERS = {
    rows: 300_000_000,
    columns: {
      order_id: { type: 'INT64' }, order_date: { type: 'DATE' }, seller_id: { type: 'INT64' }, amount: { type: 'INT64' },
      status: { type: 'STRING', avg: 4 }, address: { type: 'STRING', avg: 90 }, items: { type: 'STRING', avg: 700 },
    },
  };
  const all = Object.keys(ORDERS.columns);
  const row = (label, names) => {
    const bytes = scanned(ORDERS, names);
    return [label, `${(bytes / 1e9).toFixed(1)}GB`, `${priceOf(bytes).toFixed(3)}달러`];
  };
  return [
    row('SELECT * … LIMIT 10', all),
    row('items와 address를 뺀 전부', all.filter((name) => !['items', 'address'].includes(name))),
    row('날짜와 금액', ['order_date', 'amount']),
    row('금액 … LIMIT 10', ['amount']),
  ];
};
