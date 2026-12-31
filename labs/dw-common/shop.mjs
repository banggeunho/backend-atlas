// 실험이 함께 쓰는 가상의 쇼핑몰 주문. 같은 씨앗이라 돌릴 때마다 같은 줄이 나온다.
export const ordersSql = ({ rows, days, from = '2026-01-01', sellers = 300 }) => `
  SELECT i AS order_id,
         DATE '${from}' + CAST(i * ${days} // ${rows} AS INTEGER) AS order_date,
         CAST(hash(i) % ${sellers} + 1 AS BIGINT) AS seller_id,
         CAST((hash(i * 7) % 900 + 100) * 100 AS BIGINT) AS amount,
         md5(i::VARCHAR) || md5((i * 3)::VARCHAR) || md5((i * 5)::VARCHAR) AS address
  FROM range(${rows}) t(i)`;

const scans = (node) => [...(node.type === 'TABLE_SCAN' ? [node] : []), ...(node.children ?? node.operator ?? []).flatMap(scans)];

// 쿼리를 실제로 돌리고 저장된 파일에서 무엇을 읽었는지 돌려준다
export const readOf = async (duck, sql) => {
  const plan = JSON.parse((await duck.one(`EXPLAIN (ANALYZE, FORMAT json) ${sql}`)).explain_value);
  const read = scans(plan);
  const total = (pick) => read.reduce((sum, node) => sum + Number(pick(node) ?? 0), 0);
  return {
    bytes: total((node) => node.bytes_scanned),
    groups: total((node) => node.row_groups_scanned),
    files: total((node) => node.extra_info['Total Files Read']),
  };
};
