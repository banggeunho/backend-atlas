// 이어진 모델 여섯 개에서 하나를 고치고, 고른 범위마다 무엇이 만들어지고 값이 맞는지 dbt로 본다.
import { cpSync } from 'node:fs';
import { join } from 'node:path';
import { openDbt } from '../dw-common/dbt.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/10-dbt-graph');
const clean = book.codeOf('정리한 주문 모델');
const PAID_ONLY = clean.replace(/\nwhere[^]*$/i, '');
const PROJECT = {
  'models/sources.yml': 'sources:\n  - name: raw\n    schema: raw\n    tables: [{ name: orders }, { name: items }]\n',
  'models/stg_orders.sql': PAID_ONLY,
  'models/stg_items.sql': "select order_id, product_id, qty from {{ source('raw', 'items') }}",
  'models/daily_sales.sql': book.codeOf('하루 매출 모델'),
  'models/month_sales.sql': "select date_trunc('month', order_date) as month, seller_id, sum(amount) as amount\nfrom {{ ref('daily_sales') }} group by 1, 2",
  'models/item_rank.sql': "select product_id, sum(qty) as qty from {{ ref('stg_items') }} group by 1",
  'models/order_items.sql': "select o.order_id, i.product_id from {{ ref('stg_orders') }} o join {{ ref('stg_items') }} i using (order_id)",
};
const RAW = `CREATE SCHEMA raw;
  CREATE TABLE raw.orders AS SELECT * FROM (VALUES
    (1, 7, DATE '2026-12-01', 30000, 'paid'), (2, 7, DATE '2026-12-01', 50000, 'canceled'), (3, 8, DATE '2026-12-02', 20000, 'paid')) t(order_id, seller_id, order_date, amount, status);
  CREATE TABLE raw.items AS SELECT * FROM (VALUES (1, 100, 1), (2, 100, 2), (3, 200, 1)) t(order_id, product_id, qty)`;
const won = (value) => `${Number(value).toLocaleString('en-US')}원`;

export const T1 = async () => {
  const rows = [];
  for (const [label, ...select] of [['stg_orders만', 'stg_orders'], ['stg_orders+', 'stg_orders+'], ['+month_sales', '+month_sales'], ['state:modified+', 'state:modified+', '--state', 'before']]) {
    const lab = openDbt(PROJECT);
    try {
      for (const one of RAW.split(';')) await lab.sql(one);
      await lab.dbt('run');
      cpSync(join(lab.dir, 'target/manifest.json'), join(lab.dir, 'before/manifest.json'));
      lab.write({ 'models/stg_orders.sql': clean });
      const { results } = await lab.dbt('run', '--select', ...select);
      const total = async (table) => won((await lab.sql(`SELECT SUM(amount) AS n FROM ${table}`))[0].n);
      rows.push([label, `${results.length}개`, await total('daily_sales'), await total('month_sales')]);
    } finally { lab.close(); }
  }
  return rows;
};

// 같은 모델을 뷰와 테이블로 만들고, 만든 뒤에 원천에 주문 하나를 더한다
export const T2 = async () => {
  const rows = [];
  for (const [label, kind] of [['뷰', 'view'], ['테이블', 'table'], ['임시(ephemeral)', 'ephemeral']]) {
    const lab = openDbt({ ...PROJECT, 'models/stg_orders.sql': `{{ config(materialized='${kind}') }}\n${clean}`, 'models/daily_sales.sql': `{{ config(materialized='view') }}\n${PROJECT['models/daily_sales.sql']}` });
    try {
      for (const one of RAW.split(';')) await lab.sql(one);
      await lab.dbt('run');
      const made = (await lab.sql("SELECT table_type AS kind FROM information_schema.tables WHERE table_name = 'stg_orders'"))[0]?.kind;
      await lab.sql("INSERT INTO raw.orders VALUES (4, 8, DATE '2026-12-02', 5000, 'paid')");
      rows.push([label, { VIEW: '쿼리만', 'BASE TABLE': '값' }[made] ?? '없음', won((await lab.sql('SELECT SUM(amount) AS n FROM daily_sales'))[0].n)]);
    } finally { lab.close(); }
  }
  return rows;
};
