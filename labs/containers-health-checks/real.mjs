// 사용: node real.mjs [배속] : 실제 HTTP와 실제 시간(배속)으로 같은 모형을 돌린다.
// 버리는 기준(재기 전에 정함): 느려지기 전 요청에 1초(모형 시간) 넘는 것이 있거나, 이벤트 루프 지연의 p99가 실제 10ms를 넘거나,
// 실제로 보낸 요청이 목표와 5% 넘게 다른 회차.
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { realClock } from './clock.mjs';
import { httpTransport } from './http.mjs';
import { BASE, METHODS, simulate } from './scenario.mjs';

const offRate = (r) => Math.abs(r.afterPerSecond / BASE.requestsPerSecond - 1) > 0.05;
const speed = Number(process.argv[2] ?? 10);
const only = process.env.ONLY?.split('|');
const base = Date.now() % 100_000;
console.log('방법\tslowFor\t띄움\t멈춤\t원래 멈춤\t마지막 변화\t돌아온 뒤 느린 요청\t초당 요청\t지연 p99(ms)\t버림');
let i = 0;
for (const slowFor of (process.env.SLOW ?? '10000,90000').split(',').map(Number))
  for (const [name, over] of Object.entries(METHODS).filter(([name]) => !only || only.includes(name))) {
    const lag = monitorEventLoopDelay({ resolution: 5 });
    lag.enable();
    const transport = httpTransport();
    const r = await simulate({ clock: realClock(speed), seed: base + i++, transport, ...over, slowFor, until: 330_000 });
    lag.disable();
    transport.end();
    const p99 = lag.percentile(99) / 1e6 - 5;
    console.log([name, slowFor / 1000, r.started, r.stopped, r.originals, Math.round(r.lastChange ?? 0),
      `${r.slowAfter}/${r.after}`, r.afterPerSecond.toFixed(1), p99.toFixed(1), r.slowBefore > 0 || p99 > 10 || offRate(r) ? '버림' : ''].join('\t'));
  }
process.exit(0);
