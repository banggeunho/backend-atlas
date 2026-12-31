import { createCatalog } from './catalog.mjs';

// 상품을 메모리에 둔 채 global.gc()를 직접 부르면 메인 스레드가 얼마나 멈추는지 잰다.
const catalog = createCatalog(300_000);
const measure = () => {
  const startedAt = performance.now();
  global.gc();
  return performance.now() - startedAt;
};
measure();
const times = Array.from({ length: 10 }, measure).sort((a, b) => a - b);
console.log(JSON.stringify({ products: catalog.length, min: times[0], middle: times[5], max: times.at(-1) }));
