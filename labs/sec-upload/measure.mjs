// 메모리를 묶은 컨테이너에서, 크기를 언제 보느냐에 따라 얼마나 쓰는지 잰다.
// make는 시험용 사진을 만들어 두고, 나머지는 그 사진을 읽어 하나씩 해 본다.
import { readFileSync, writeFileSync } from 'node:fs';
import { createInflate, inflateSync } from 'node:zlib';
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';
import { pixelsOf, widePng } from './png.mjs';

const [mode] = process.argv.slice(2);
const peak = () => Math.round(Number(readFileSync('/sys/fs/cgroup/memory.peak', 'utf8')) / 2 ** 20);
if (mode === 'make') {
  writeFileSync('/work/wide.png', await widePng(50_000, 50_000));
  process.exit(0);
}
const png = readFileSync('/work/wide.png');
const before = peak();
const MAX = 50 * 2 ** 20;
const modes = {
  // 받은 파일의 크기만 보고 펼친다
  file: async () => (png.length < 10 * 2 ** 20 ? inflateSync(pixelsOf(png)).length : '거절'),
  // 펼치면서 센다
  stream: async () => {
    let size = 0;
    const inflate = createInflate();
    inflate.end(pixelsOf(png));
    for await (const part of inflate) {
      size += part.length;
      if (size > MAX) return '거절';
    }
    return size;
  },
  // 펼치기 전에 앞부분에 적힌 가로와 세로를 본다
  header: async () => {
    const book = openChapter('security/13-upload');
    const { sizeOf } = await evaluate(book.codeOf('펼치기 전에 가로와 세로 읽기'), {}, ['sizeOf']);
    const { width, height } = sizeOf(png);
    return width * height > 40_000_000 ? '거절' : '받음';
  },
};
const result = await modes[mode]();
console.log(JSON.stringify({ mode, file: png.length, before, peak: peak(), result }));
