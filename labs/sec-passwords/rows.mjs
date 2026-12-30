// 잰 값(result.json)을 실험 표의 줄로 바꾼다
import { readFileSync } from 'node:fs';

const { costMs, burst } = JSON.parse(readFileSync(new URL('./result.json', import.meta.url), 'utf8'));
const comma = (n) => n.toLocaleString('en');
const million = (ms) => (ms * 1000 < 60 ? `${(ms * 1000).toFixed(1)}초` : `${Math.round((ms * 1000) / 3600)}시간`);
const row = (name, ms) => [
  name,
  ms < 1 ? `${ms.toFixed(4)}밀리초` : `${Math.round(ms)}밀리초`,
  ms < 1 ? `${comma(Math.round(1000 / ms / 10_000))}만 번` : `${Math.round(1000 / ms)}번`,
  million(ms),
];
export const T1 = () => [row('SHA-256', costMs.sha256), row('PBKDF2', costMs.pbkdf2), row('argon2id', costMs.argon2id)];
export const T2 = () => burst.map(({ threads, ms, peak, oomKilled }) =>
  oomKilled ? [`${threads}개`, '서버가 죽음', '512MiB를 넘음'] : [`${threads}개`, `${(ms / 1000).toFixed(1)}초`, `${peak}MiB`]);
export const measured = { costMs, burst };
