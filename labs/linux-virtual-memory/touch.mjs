// 256MiB를 잡고, 읽고, 쓰고, 놓아주는 동안 주소와 실제 메모리가 언제 늘어나는지 본다.
import { setTimeout as sleep } from 'node:timers/promises';
import { MIB, since, snapshot } from './memory.mjs';

const SIZE = 256 * MIB;
const PAGE = 4096;

const withComma = (n) => n.toLocaleString('en-US');
const readPages = (buffer) => {
  let sum = 0;
  for (let at = 0; at < buffer.length; at += PAGE) sum += buffer[at];
  return sum;
};
const writePages = (buffer, from, to) => {
  for (let at = from; at < to; at += PAGE) buffer[at] = 1;
};

// 함수를 먼저 실행해 두어, 컴파일에 드는 메모리가 측정에 섞이지 않게 한다.
const warmUp = async () => {
  const small = Buffer.alloc(16 * MIB);
  for (let i = 0; i < 20; i += 1) {
    readPages(small);
    writePages(small, 0, small.length);
    since(snapshot(), snapshot());
    withComma(i * 1000);
  }
  await sleep(200);
};
await warmUp();
global.gc();
await sleep(200);

const start = snapshot();
let last = start;
console.log(['한 일', '잡은 주소', '실제 메모리', 'minor', 'major'].join('\t'));
const report = (name) => {
  const now = snapshot();
  const { address, resident } = since(start, now);
  const { minor, major } = since(last, now);
  console.log([name, `${address}MiB`, `${resident}MiB`, `${withComma(minor)}번`, `${withComma(major)}번`].join('\t'));
  last = snapshot();
};

let cache = Buffer.alloc(SIZE);
report('256MiB 잡음');
if (readPages(cache) !== 0) throw new Error('0으로 차 있지 않음');
report('모두 읽음');
writePages(cache, 0, SIZE / 2);
report('절반에 씀');
writePages(cache, SIZE / 2, SIZE);
report('나머지에 씀');
writePages(cache, 0, SIZE);
report('한 번 더 씀');
cache = null;
global.gc();
await sleep(200);
report('놓아줌');
