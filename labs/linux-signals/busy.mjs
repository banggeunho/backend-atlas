import { spawn } from 'node:child_process';

// 0.5초 뒤 SIGTERM을 보내게 하고, 그동안 긴 계산으로 이벤트 루프를 막는다.
const BUSY_MS = Number(process.argv[2]);
if (!Number.isInteger(BUSY_MS) || BUSY_MS < 0) throw new Error('사용법: node busy.mjs <계산 ms>');
const startedAt = Date.now();
const since = () => ((Date.now() - startedAt) / 1_000).toFixed(1);
setTimeout(() => { throw new Error('SIGTERM이 오지 않음'); }, BUSY_MS + 10_000);
process.once('SIGTERM', () => {
  console.log(`계산 ${BUSY_MS / 1_000}초\t핸들러 실행 ${since()}초`);
  process.exit(0);
});
spawn('sh', ['-c', `sleep 0.5; kill -TERM ${process.pid}`]);
while (Date.now() - startedAt < BUSY_MS);
