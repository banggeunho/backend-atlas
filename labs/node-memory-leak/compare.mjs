// 방문 1만 번 앞뒤로 스냅샷을 떠 비교한다.
import { rm } from 'node:fs/promises';
import { startServer, visitMany } from './client.mjs';
import { findAll, newObjects, pathTo, read, retainedSize } from './snapshot.mjs';

const { child, port, ask } = await startServer({ MODE: process.env.MODE ?? 'leak' });
await visitMany(port, 2_000);
console.log('첫 장', await ask({ ask: 'read' }));
await ask({ ask: 'snapshot', file: '/tmp/a.heapsnapshot' });
await visitMany(port, 10_000);
console.log('둘째 장', await ask({ ask: 'read' }));
await ask({ ask: 'snapshot', file: '/tmp/b.heapsnapshot' });
child.kill('SIGKILL');

const after = await read('/tmp/b.heapsnapshot');
const first = await read('/tmp/a.heapsnapshot');
const before = { ids: new Set(first.ids.keys()) };
console.log('이름\t새로 생김\t얕은 크기 합 KiB');
for (const { name, count, size } of newObjects(before, after).slice(0, 25)) console.log([name.slice(0, 50), count, (size / 1024).toFixed(0)].join('\t'));

const isNamed = (name, type = 'object') => (node) => node.name === name && node.type === type;
const show = (title, i) => {
  console.log(`\n${title}\t얕은 ${after.node(i).size}\t붙잡힌 ${retainedSize(after, i)}`);
  console.log(pathTo(after, i).join('\n  -> '));
};
const visits = findAll(after, isNamed('Visit'));
const sends = findAll(after, isNamed('sendPrice', 'closure'));
console.log({ visits: visits.length, sends: sends.length, responses: findAll(after, isNamed('ServerResponse')).length });
if (visits.length) show('Visit 하나', visits.at(-1));
if (sends.length) show('sendPrice 하나', sends.at(-1));
const biggestMap = (heap) => findAll(heap, isNamed('Map')).map((i) => [i, retainedSize(heap, i)]).sort((a, b) => b[1] - a[1])[0];
show('가장 많이 붙잡은 Map', biggestMap(after)[0]);
console.log(`첫 장에서 가장 많이 붙잡은 Map ${biggestMap(first)[1]}`);
await Promise.all(['a', 'b'].map((n) => rm(`/tmp/${n}.heapsnapshot`)));
