// 앱과 다른 스레드에서 도는 중간 다리. 앱의 스레드가 막혀 있어도 응답을 앱 쪽으로 보내고 다 보낸 시각을 적는다.
import net from 'node:net';
import { parentPort, workerData } from 'node:worker_threads';

const { shared, hold } = workerData;
const [asked, sentAt] = [new Int32Array(shared, 0, 1), new Float64Array(shared, 8, 1)];
const now = () => performance.timeOrigin + performance.now();
const server = net.createServer((client) => {
  const cache = net.connect(6379, 's1');
  client.on('data', (data) => { cache.write(data); Atomics.add(asked, 0, 1); }).on('error', () => {}).on('close', () => cache.destroy());
  cache.on('data', (data) => setTimeout(() => client.write(data, () => { sentAt[0] = now(); }), hold)).on('error', () => {});
});
server.listen(0, '127.0.0.1', () => parentPort.postMessage(server.address().port));
