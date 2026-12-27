import { createCatalog, priceAll } from './catalog.mjs';
import { RISKY, SAFE } from './codes.mjs';
import { percentile } from './stats.mjs';

const ROUNDS = 5;
const MIB = 1024 ** 2;

const median = (work) => {
  const times = Array.from({ length: ROUNDS }, () => {
    const startedAt = performance.now();
    work();
    return performance.now() - startedAt;
  });
  return percentile(times, 50);
};
const print = (name, ms) => console.log(`${name}\t${ms.toFixed(2)}ms`);

const mismatched = (letters) => `${'A'.repeat(letters)}!`;
RISKY.test(mismatched(16));
for (const letters of [16, 20, 24, 28]) print(`역추적 많음, ${letters}자`, median(() => RISKY.test(mismatched(letters))));
for (const letters of [16, 28, 10_000]) print(`고친 정규식, ${letters}자`, median(() => SAFE.test(mismatched(letters))));

const { products, promotions } = createCatalog();
const rows = priceAll(products, promotions.slice(0, 10));
const ONE_MIB_ROWS = Math.round((rows.length * MIB) / Buffer.byteLength(JSON.stringify(rows)));
for (const size of [1, 10, 50]) {
  const list = Array.from({ length: ONE_MIB_ROWS * size }, (_, i) => ({ ...rows[i % rows.length] }));
  const text = JSON.stringify(list);
  const mib = Buffer.byteLength(text) / MIB;
  print(`JSON.parse ${mib.toFixed(1)}MiB`, median(() => JSON.parse(text)));
  print(`JSON.stringify ${mib.toFixed(1)}MiB`, median(() => JSON.stringify(list)));
}
