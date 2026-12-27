// 사용: node real.mjs [배속] : 실제 HTTP와 실제 시간(배속)으로 같은 배포를 돌린다.
// 버리는 기준(재기 전에 정함): 배포 전 요청에 1초(모형 시간) 넘는 것이 있거나, 이벤트 루프 지연의 p99가 실제 10ms를 넘거나,
// 실제로 보낸 요청이 목표와 5% 넘게 다른 회차.
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { realClock } from '../containers-health-checks/clock.mjs';
import { httpTransport } from '../containers-health-checks/http.mjs';
import { BASE, METHODS, simulate } from './model.mjs';

const offRate = (r) => Math.abs(r.perSecond / BASE.requestsPerSecond - 1) > 0.05;
const speed = Number(process.argv[2] ?? 8);
const only = process.env.ONLY?.split('|');
const base = Date.now() % 100_000;
console.log('방법\t배포(초)\t받는 최소\t살아 있는 최대\t연결 최대\t실패\t느린 요청\tp95\tp99\t초당 요청\t다시 뜸\t지연 p99(ms)\t버림');
let i = 0;
for (const [name, over] of Object.entries(METHODS).filter(([name]) => !only || only.includes(name))) {
  const lag = monitorEventLoopDelay({ resolution: 5 });
  lag.enable();
  const transport = httpTransport();
  const r = await simulate({ clock: realClock(speed), seed: base + i++, transport, ...over });
  lag.disable();
  transport.end();
  const p99 = lag.percentile(99) / 1e6 - 5;
  console.log([name, Math.round(r.seconds), r.minServing, r.maxAlive, r.peak, r.failed, r.slow, Math.round(r.p95), Math.round(r.p99), Math.round(r.perSecond), r.restarts,
    p99.toFixed(1), r.slowBefore > 0 || p99 > 10 || offRate(r) ? '버림' : ''].join('\t'));
}
process.exit(0);
