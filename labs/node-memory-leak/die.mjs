// 고치기 전 서버가 기본 힙 한도에서 어떻게 끝나는지 본다. ARGS로 플래그를 더한다.
import { once } from 'node:events';
import { readdir, readFile, stat } from 'node:fs/promises';
import { startServer, visitMany } from './client.mjs';

const args = (process.env.ARGS ?? '').split(' ').filter(Boolean);
const { child, port, errors } = await startServer({ MODE: 'leak' }, args);
let visited = 0;
const load = async () => {
  for (;;) {
    await visitMany(port, 2_000);
    visited += 2_000;
  }
};
const failed = load().catch((error) => error.code ?? error.message);
const [code, signal] = await once(child, 'exit');
console.log({ args, visited, code, signal, load: await failed, heapError: errors().includes('heap out of memory') });
console.log((await readFile('/sys/fs/cgroup/memory.events', 'utf8')).trim().split('\n').slice(2, 5).join(', '));
const files = (await readdir('.')).filter((name) => name.endsWith('.heapsnapshot'));
for (const name of files) console.log(name, (await stat(name)).size);
console.log(errors().split('\n').filter((l) => /snapshot|FATAL/i.test(l)).join('\n'));
