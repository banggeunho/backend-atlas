// 고장을 하나씩 심고 어떤 테스트가 잡는지, 실패한 뒤 보고서가 무엇을 읽는지 dbt로 본다.
import { openDbt } from '../dw-common/dbt.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/11-dbt-tests');
const ORDERS = [[1, 7, '2026-12-01', 30000], [2, 7, '2026-12-01', 50000], [3, 8, '2026-12-02', 20000], [4, 8, '2026-12-02', 10000]];
const values = (rows) => rows.map(([id, seller, day, amount]) => `(${id}, ${seller}, DATE '${day}', ${amount})`).join(', ');
const table = (name, rows) => `CREATE OR REPLACE TABLE raw.${name} AS SELECT * FROM (VALUES ${values(rows)}) t(order_id, seller_id, order_date, amount)`;
// received는 원본 시스템이 알려 준 날마다의 건수와 합이다
const RAW = ['CREATE SCHEMA raw', table('orders', ORDERS), 'CREATE TABLE raw.sellers AS SELECT * FROM (VALUES (7), (8)) t(seller_id)',
  "CREATE TABLE raw.received AS SELECT order_date, COUNT(*) AS orders, SUM(amount) AS amount FROM raw.orders GROUP BY 1"];
const SOURCES = 'sources:\n  - name: raw\n    schema: raw\n    tables: [{ name: orders }, { name: sellers }, { name: received }]\n';
const STG = "select order_id, seller_id, order_date, amount from {{ source('raw', 'orders') }}";
const PROJECT = {
  'models/sources.yml': SOURCES,
  'models/stg_orders.sql': STG,
  'models/sellers.sql': "select seller_id from {{ source('raw', 'sellers') }}",
  'models/stg_orders.yml': book.codeOf('줄의 뜻을 적은 테스트'),
  'tests/matches_source.sql': book.codeOf('원본이 알려 준 합과 견주기'),
};
const open = async (files) => {
  const lab = openDbt(files);
  for (const one of RAW) await lab.sql(one);
  return lab;
};

const FAULTS = [
  ['고장 없음', table('orders', ORDERS)],
  ['주문 하나가 두 번 들어옴', table('orders', [...ORDERS, ORDERS[0]])],
  ['판매자가 빈 주문', table('orders', [[1, 'NULL', '2026-12-01', 30000], ...ORDERS.slice(1)])],
  ['없는 판매자의 주문', table('orders', [[1, 99, '2026-12-01', 30000], ...ORDERS.slice(1)])],
  ['하루가 통째로 빠짐', table('orders', ORDERS.slice(0, 2))],
  ['금액이 모두 0', table('orders', ORDERS.map(([id, seller, day]) => [id, seller, day, 0]))],
];
export const T1 = async () => {
  const lab = await open(PROJECT);
  try {
    const rows = [];
    for (const [label, fault] of FAULTS) {
      await lab.sql(fault);
      await lab.dbt('run');
      const tests = (await lab.dbt('test')).results;
      if (tests.length !== 5) throw new Error(`테스트 ${tests.length}개`);
      const caught = (pattern) => (tests.some((one) => pattern.test(one.name) && one.status === 'fail') ? '잡음' : '-');
      rows.push([label, caught(/^unique/), caught(/^not_null/), caught(/^relationships/), caught(/^matches_source/)]);
    }
    return rows;
  } finally { lab.close(); }
};

// 어제는 맞았고 오늘 주문이 두 번 들어왔다. 실패한 뒤 daily_sales를 읽으면 무엇이 보이나
const DAILY = (from) => `select seller_id, sum(amount) as amount from {{ ref('${from}') }} group by 1`;
const unique = (model, column) => `models:\n  - name: ${model}\n    columns:\n      - name: ${column}\n        data_tests: [unique]\n`;
const TOTAL_TEST = (model) => ({ 'tests/total.sql': `select 1 from (select sum(amount) as a from {{ ref('${model}') }}) where a != 110000` });
export const T2 = async () => {
  const base = { 'models/sources.yml': SOURCES, 'models/stg_orders.sql': STG };
  const ways = [
    ['모두 만든 뒤 테스트', { ...base, 'models/daily_sales.sql': DAILY('stg_orders'), 'models/t.yml': unique('stg_orders', 'order_id') }, [['run'], ['test']]],
    ['build, 정리한 주문에 테스트', { ...base, 'models/daily_sales.sql': DAILY('stg_orders'), 'models/t.yml': unique('stg_orders', 'order_id') }, [['build']]],
    ['build, 하루 매출에만 테스트', { ...base, 'models/daily_sales.sql': DAILY('stg_orders'), ...TOTAL_TEST('daily_sales') }, [['build']]],
    ['옆에 만들고 테스트한 뒤 바꿈', { ...base, 'models/daily_sales_next.sql': DAILY('stg_orders'), 'models/daily_sales.sql': book.codeOf('통과한 것만 보고서로'), ...TOTAL_TEST('daily_sales_next') }, [['build']]],
  ];
  const rows = [];
  for (const [label, files, commands] of ways) {
    const lab = await open(files);
    try {
      await lab.dbt('run');
      await lab.sql(table('orders', [...ORDERS, ORDERS[0]]));
      const all = [];
      for (const command of commands) all.push(...(await lab.dbt(...command)).results);
      if (!all.some((one) => one.status === 'fail')) throw new Error('테스트가 실패해야 함');
      const [{ n }] = await lab.sql('SELECT SUM(amount) AS n FROM daily_sales');
      rows.push([label, `${Number(n).toLocaleString('en-US')}원`, Number(n) === 110000 ? '어제의 맞는 값' : '틀린 값']);
    } finally { lab.close(); }
  }
  return rows;
};
// 원본이 절반만 왔을 때, 두 표를 읽는 대조 테스트가 보고서를 막는지 본다
export const halfArrived = async (daily = book.codeOf('통과한 것만 보고서로')) => {
  const lab = await open({
    'models/sources.yml': SOURCES, 'models/stg_orders.sql': STG, 'models/daily_sales_next.sql': DAILY('stg_orders'),
    'models/daily_sales.sql': daily, 'tests/matches_source.sql': book.codeOf('원본이 알려 준 합과 견주기'),
  });
  try {
    await lab.dbt('run');
    await lab.sql(table('orders', ORDERS.slice(0, 2)));
    await lab.dbt('build');
    return Number((await lab.sql('SELECT SUM(amount) AS n FROM daily_sales'))[0].n);
  } finally { lab.close(); }
};
