// 본문의 표에 실은 값을 출력한다.
import { countFailures, failureThreshold } from './breaker.mjs';
import { readOldOrder, rollBackCode } from './coupons.mjs';
import { METHODS, extraTaskMinutes, impactOf, metricsPerMinute } from './impact.mjs';

console.log('기준', [1, 4, 10, 25, 400, 800].map((n) => [n, failureThreshold(n)]));
const results = ['fail', 'fail', 'ok', 'fail', 'fail', 'ok'];
console.log('연속', countFailures(results, { threshold: 3 }), '누적', countFailures(results, { threshold: 3, reset: false }));
Object.entries(METHODS).forEach(([name, method]) => console.log(name, impactOf(method)));
['rolling', 'blueGreen', 'canary'].forEach((name) => console.log(name, '태스크·분', extraTaskMinutes(name)));
[5, 10, 25, 50, 75, 100].forEach((share) => console.log(`${share}%`, metricsPerMinute(share)));
console.log('옛 버전의 주문을 새 버전이 읽음', readOldOrder());
['add', 'move'].forEach((migration) => console.log(migration, rollBackCode(migration)));
