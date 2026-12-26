// 상황의 이미지 서버를 줄인 것. 이미지를 풀어(512×512×4바이트 = 1MiB) 메모리에 남긴다.
// 사용: node images.mjs [캐시 상한 MiB]. 상한이 없으면 놓지 않는다.
import { writeSync } from 'node:fs';
import { MIB, dropProtection, memory, mib } from './evidence.mjs';

export const REQUESTS = 1000;
const IMAGES = 200;

const decode = () => Buffer.alloc(512 * 512 * 4, 1);

export const createServer = (limit = Infinity, make = decode) => {
  const cache = new Map();
  let bytes = 0;
  const dropOldest = () => {
    const [url, image] = cache.entries().next().value;
    cache.delete(url);
    bytes -= image.length;
  };
  const handle = (url) => {
    const found = cache.get(url);
    if (found) return found;
    const image = make();
    if (image.length > limit) return image; // 상한보다 큰 것은 남기지 않고 응답에만 쓴다
    while (cache.size && bytes + image.length > limit) dropOldest();
    cache.set(url, image);
    bytes += image.length;
    return image;
  };
  return { handle, size: () => bytes };
};

const main = () => {
  dropProtection();
  const limit = process.argv[2] ? Number(process.argv[2]) * MIB : Infinity;
  if (!(limit > 0)) throw new Error('사용: node images.mjs [캐시 상한 MiB]');
  const server = createServer(limit);
  for (let i = 1; i <= REQUESTS; i += 1) {
    // 서명이 요청마다 달라, 같은 이미지도 새 주소로 보인다.
    server.handle(`/items/${i % IMAGES}.jpg?sign=${i}`);
    const { heapUsed, external } = process.memoryUsage();
    // 갑자기 죽어도 마지막 줄이 남게 바로 쓴다.
    writeSync(1, [i, mib(heapUsed), mib(external), mib(memory().anon)].join('\t') + '\n');
  }
};

if (import.meta.main) main();
