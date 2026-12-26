import { measure } from './bench.mjs';
import { positiveInteger } from './settings.mjs';

const ms = positiveInteger('MS', process.env.MS ?? 1500);
const NAMES = { none: '락 없음', whole: '락 하나로 전체' };

console.log(['방법', '스레드', '1초에 처리', '사라진 기록', '쓴 CPU'].join('\t'));
for (const strategy of Object.keys(NAMES)) {
  for (const threads of [1, 2, 4, 8]) {
    const { done, kept, perSecond, cpus } = await measure({ strategy, threads, ms });
    const lost = `${(((done - kept) / done) * 100).toFixed(1)}%`;
    console.log([NAMES[strategy], `${threads}개`, `${Math.round(perSecond / 10000).toLocaleString('en-US')}만 건`, lost, `${cpus.toFixed(1)}개`].join('\t'));
  }
}
