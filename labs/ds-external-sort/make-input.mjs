// 고정 길이 줄로 된 입력을 만든다: node make-input.mjs <줄 수> <줄 바이트> <시드>
import { mulberry32 } from './random.mjs';

const [lines, width, seed] = process.argv.slice(2).map(Number);
const random = mulberry32(seed);
const id = () => String(Math.floor(random() * 1e9)).padStart(9, '0') + String(Math.floor(random() * 1e10)).padStart(10, '0');
const tail = width > 20 ? '\t'.padEnd(width - 20, 'x') : '';
for (let done = 0; done < lines; done += 8192) {
  const chunk = Array.from({ length: Math.min(8192, lines - done) }, () => `${id()}${tail}\n`).join('');
  if (!process.stdout.write(chunk)) await new Promise((go) => process.stdout.once('drain', go));
}
