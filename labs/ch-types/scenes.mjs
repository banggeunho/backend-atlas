// 같은 값 100만 줄을 타입과 순서만 바꿔 저장하고 열마다 디스크에 쓴 크기를 잰다.
const ROWS = 1_000_000;
const SOURCE = `SELECT toDateTime('2026-12-01 00:00:00') + number AS at, cityHash64(number, 1) % 1000 AS seller, 1000 + cityHash64(number, 2) % 900 * 100 AS price,
  ['화면 보기', '장바구니 담기', '구매 확정'][1 + number % 3] AS event, concat('/products/', toString(cityHash64(number, 3) % 50000)) AS page FROM numbers(${ROWS})`;
const ONE = { max_threads: 1, max_insert_threads: 1 };
const mb = (value) => `${(value / 1e6).toFixed(2)}MB`;
let made = 0;
/** 열 하나와 정렬만 있는 표를 만들고 그 열의 압축 전후 크기를 돌려준다 */
const sizeOf = async (ch, { type, value, order = 'tuple()', extra = '' }) => {
  made += 1;
  const name = `size_${made}`;
  await ch.run(`CREATE TABLE ${name} (v ${type}${extra ? `, k ${extra}` : ''}) ENGINE = MergeTree ORDER BY ${order} SETTINGS min_bytes_for_wide_part = 0, min_rows_for_wide_part = 0`);
  await ch.run(`INSERT INTO ${name} SELECT ${value}${extra ? ', page AS k' : ''} FROM (${SOURCE})`, { settings: ONE });
  await ch.run(`OPTIMIZE TABLE ${name} FINAL`, { settings: ONE });
  const { raw, packed } = await ch.one(`SELECT data_uncompressed_bytes AS raw, data_compressed_bytes AS packed FROM system.columns WHERE table = '${name}' AND name = 'v'`);
  return [mb(raw), mb(packed)];
};

export const T1 = async (ch) => {
  const cases = [
    ['기록의 종류', 'String', { type: 'String', value: 'event' }],
    ['', 'LowCardinality(String)', { type: 'LowCardinality(String)', value: 'event' }],
    ['가격', 'String', { type: 'String', value: 'toString(price)' }],
    ['', 'UInt64', { type: 'UInt64', value: 'price' }],
    ['', 'UInt32', { type: 'UInt32', value: 'price' }],
    ['때', 'String', { type: 'String', value: "concat(toString(at), '+00:00')" }],
    ['', 'DateTime', { type: 'DateTime', value: 'at' }],
  ];
  const rows = [];
  for (const [what, type, options] of cases) rows.push([what || '〃', type, ...await sizeOf(ch, options)]);
  return rows;
};
export const T2 = async (ch) => {
  const cases = [
    ['때, 그대로', { type: 'DateTime', value: 'at' }],
    ['때, 앞 값과의 차이로', { type: 'DateTime CODEC(Delta, LZ4)', value: 'at' }],
    ['화면 주소, 들어온 순서', { type: 'String', value: 'page' }],
    ['화면 주소, 세게 압축', { type: 'String CODEC(ZSTD(3))', value: 'page' }],
    ['화면 주소, 주소로 정렬', { type: 'String', value: 'page', order: 'v' }],
  ];
  const rows = [];
  for (const [label, options] of cases) rows.push([label, (await sizeOf(ch, options))[1]]);
  return rows;
};
