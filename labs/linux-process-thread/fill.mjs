import { classify, withShell } from './resize.mjs';

// 시간 초과를 정한 횟수만큼 내고, 밖에서 살펴볼 수 있게 계속 실행한다.
const times = Number(process.argv[2]);
if (!Number.isInteger(times) || times <= 0) throw new Error('사용법: node fill.mjs <시간 초과 횟수>');
for (let i = 0; i < times; i += 1) await withShell(0.4).catch(classify);
setTimeout(() => console.log('ready'), 1_000);
setInterval(() => {}, 60_000);
