export const PRIMARY = '10.231.54.11'; // 꺼지는 서버
export const DEGRADED = '10.231.54.13'; // DB만 고장 나는 서버
export const SECONDARY = '10.231.54.12';
export const AUTH = '10.231.54.53';
export const RESOLVER = '10.231.54.54';

const record = (name, label, overrides) => ({
  name,
  label,
  primary: PRIMARY,
  path: '/healthz',
  intervalSec: 2,
  threshold: 3,
  ttl: 10,
  ...overrides,
});

export const RECORDS = [
  record('base', '기준'),
  record('slow', '간격 6초', { intervalSec: 6 }),
  record('longttl', 'TTL 40초', { ttl: 40 }),
  record('shallow', 'DB 고장, /healthz', { primary: DEGRADED }),
  record('deep', 'DB 고장, /ready', { primary: DEGRADED, path: '/ready' }),
];
