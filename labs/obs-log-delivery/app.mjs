// 1초에 1,000건을 처리하며 한 건에 한 줄씩 적는다. 처리한 수와 아직 내보내지 못한 바이트를 0.5초마다 파일에 남긴다.
import { writeFileSync } from 'node:fs';

const PAD = 'x'.repeat(8000);
const RUN_MS = 25_000;
const started = Date.now();
let done = 0;
setInterval(() => {
  const due = Math.min(Date.now() - started, RUN_MS);
  for (let left = 200; done < due && left > 0; left -= 1) {
    done += 1;
    process.stdout.write(`line=${done} ${PAD}\n`);
  }
}, 5);
setInterval(() => writeFileSync('/out/done', JSON.stringify({ at: Date.now() - started, done, waiting: process.stdout.writableLength })), 500);
