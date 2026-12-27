import { readFileSync } from 'node:fs';

const US_PER_MS = 1e3;
const { traceEvents } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const sum = (phase) => traceEvents.filter((event) => event.ph === phase && event.name === 'crypto').reduce((total, event) => total + event.ts, 0);
const count = traceEvents.filter((event) => event.ph === 'b' && event.name === 'crypto').length;
const whole = (sum('e') - sum('b')) / US_PER_MS / count;
const running = (sum('E') - sum('B')) / US_PER_MS / count;
console.log(['해시 수', '맡긴 뒤 끝날 때까지', '실행', '실행 외'].join('\t'));
console.log([count, whole.toFixed(1), running.toFixed(1), (whole - running).toFixed(1)].join('\t'));
