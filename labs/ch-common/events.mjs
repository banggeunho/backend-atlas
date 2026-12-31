// 가상 쇼핑몰의 화면 기록. 같은 수를 넣으면 늘 같은 줄이 나온다.
export const COLUMNS = 'at DateTime, seller_id UInt32, visitor_id UInt32, event LowCardinality(String), page String';

/** 판매자 1,000명의 기록이 시간 순서로 섞여 들어온다. rows는 300만이면 약 열흘 치 */
export const eventsSql = ({ rows = 3_000_000, days = 10, from = '2026-12-01' } = {}) => `SELECT
  toDateTime('${from} 00:00:00', 'UTC') + intDiv(number * ${days} * 86400, ${rows}) AS at,
  toUInt32(cityHash64(number, 1) % 1000) AS seller_id,
  toUInt32(cityHash64(number, 2) % 200000) AS visitor_id,
  multiIf(number % 100 < 90, 'view', number % 100 < 98, 'cart', 'buy') AS event,
  concat('/products/', toString(cityHash64(number, 3) % 50000)) AS page
FROM numbers(${rows})`;
export const n = (value) => Number(value).toLocaleString('en-US');
export const mb = (value) => `${(Number(value) / 1e6).toFixed(1)}MB`;
