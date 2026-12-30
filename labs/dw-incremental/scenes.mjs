// 어제 한 번 만든 뒤 오늘 다섯 가지 일이 생긴다. 증분 모델마다 무엇이 들어오는지 dbt로 본다.
import { openDbt } from '../dw-common/dbt.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/12-incremental');
const SOURCES = 'sources:\n  - name: raw\n    schema: raw\n    tables: [{ name: orders }]\n';
const YESTERDAY = `CREATE OR REPLACE TABLE raw.orders AS SELECT * FROM (VALUES
  (1, DATE '2026-12-09', 100, TIMESTAMP '2026-12-09 10:00'), (2, DATE '2026-12-09', 200, TIMESTAMP '2026-12-09 11:00'),
  (5, DATE '2026-11-01', 500, TIMESTAMP '2026-11-01 09:00'), (6, DATE '2026-12-10', 600, TIMESTAMP '2026-12-10 09:00')) t(order_id, order_date, amount, updated_at)`;
const TODAY = [
  "INSERT INTO raw.orders VALUES (3, DATE '2026-12-11', 300, TIMESTAMP '2026-12-11 10:00')",
  "INSERT INTO raw.orders VALUES (4, DATE '2026-12-09', 400, TIMESTAMP '2026-12-11 10:10')",
  "UPDATE raw.orders SET amount = 110, updated_at = TIMESTAMP '2026-12-11 10:20' WHERE order_id = 1",
  "UPDATE raw.orders SET amount = 550, updated_at = TIMESTAMP '2026-12-11 10:30' WHERE order_id = 5",
  'DELETE FROM raw.orders WHERE order_id = 2',
];
const SELECT = "select order_id, order_date, amount, updated_at from {{ source('raw', 'orders') }}";
const model = (config, where, select = SELECT) => `{{ config(materialized='incremental'${config}) }}\n${select}\n{% if is_incremental() %}\n${where}\n{% endif %}`;
const KEY = ", incremental_strategy='delete+insert', unique_key='order_id'";
const RECENT = 'where order_date >= (select max(order_date) from {{ this }}) - interval 3 day';
const NEWER = 'where order_date > (select max(order_date) from {{ this }})';
const CHANGED = book.codeOf('바뀐 주문만 골라 덮어쓰기');

const after = async (sql, today = TODAY) => {
  const lab = openDbt({ 'models/sources.yml': SOURCES, 'models/fct_orders.sql': sql });
  try {
    await lab.sql('CREATE SCHEMA raw');
    await lab.sql(YESTERDAY);
    await lab.dbt('run');
    for (const one of today) await lab.sql(one);
    const { results } = await lab.dbt('run');
    if (results[0].status !== 'success') throw new Error('모델이 성공해야 함');
    return (await lab.sql('SELECT order_id, amount FROM fct_orders')).map((row) => [Number(row.order_id), Number(row.amount)]);
  } finally { lab.close(); }
};
const seen = (rows, id, amount) => {
  const mine = rows.filter(([one]) => one === id);
  if (mine.length > 1) return '두 줄';
  return mine[0]?.[1] === amount ? '맞음' : '빠짐';
};

export const T1 = async () => {
  const ways = [
    ['가장 늦은 날보다 뒤만', model('', NEWER)],
    ['최근 3일, 더하기만', model('', RECENT)],
    ['최근 3일, 주문 번호로 덮어씀', model(KEY, RECENT)],
    ['고친 때로 골라 덮어씀', CHANGED],
    // 날마다 통째로 바꾸는 것을 하루를 열쇠로 지우고 넣어 흉내 낸다
    ['최근 3일을 통째로 바꿈', model(", incremental_strategy='delete+insert', unique_key='order_date'", RECENT)],
  ];
  const rows = [];
  for (const [label, sql] of ways) {
    const got = await after(sql);
    rows.push([label, seen(got, 3, 300), seen(got, 4, 400), seen(got, 1, 110), seen(got, 5, 550), got.some(([id]) => id === 2) ? '남음' : '맞음']);
  }
  return rows;
};

export const T2 = async () => {
  const merge = (more) => CHANGED.replace("incremental_strategy='delete+insert'", `incremental_strategy='merge'${more}`);
  if (merge('') === CHANGED) throw new Error('원고의 설정이 바뀜');
  const narrow = ", incremental_predicates=[\"DBT_INTERNAL_DEST.order_date >= DATE '2026-12-05'\"]";
  const twice = [...TODAY, "INSERT INTO raw.orders VALUES (1, DATE '2026-12-09', 110, TIMESTAMP '2026-12-11 10:20')"];
  const one = CHANGED.replace(/\s*$/, "\nqualify row_number() over (partition by order_id order by updated_at desc) = 1");
  const count = (rows, id) => `${rows.filter(([mine]) => mine === id).length}줄`;
  return [
    ['주문 번호로 전체와 견줌', '40일 전 주문', count(await after(merge('')), 5)],
    ['최근 7일하고만 견줌', '40일 전 주문', count(await after(merge(narrow)), 5)],
    ['원본에 같은 주문이 두 줄', '그 주문', count(await after(CHANGED, twice), 1)],
    ['원본에서 하나만 남김', '그 주문', count(await after(one, twice), 1)],
  ];
};
// BigQuery에서만 도는 모델이라 SQL로 펼쳐지는 것까지만 본다
export const recentDays = async () => {
  const code = book.codeOf('최근 사흘을 다시 계산해 바꾸기 (BigQuery)').replace("  incremental_strategy='insert_overwrite',\n", '').replace('is_incremental()', 'true');
  const lab = openDbt({ 'models/sources.yml': SOURCES, 'models/stg_orders.sql': SELECT, 'models/daily.sql': code });
  try {
    await lab.dbt('compile');
    return [...lab.read('target/compiled/shop/models/daily.sql').matchAll(/interval (\d) day/g)].map(([, n]) => Number(n));
  } finally { lab.close(); }
};
/** 원본이 빈 날 처음 만든 뒤에도 다음 날의 주문이 들어오는지 */
export const afterEmpty = async () => {
  const lab = openDbt({ 'models/sources.yml': SOURCES, 'models/fct_orders.sql': CHANGED });
  try {
    await lab.sql('CREATE SCHEMA raw');
    await lab.sql(`${YESTERDAY} WHERE order_id < 0`);
    await lab.dbt('run');
    await lab.sql(YESTERDAY);
    await lab.dbt('run');
    return (await lab.sql('SELECT order_id FROM fct_orders')).length;
  } finally { lab.close(); }
};
