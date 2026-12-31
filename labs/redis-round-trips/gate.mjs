// 클라이언트와 캐시 서버 사이의 문. 정한 바이트까지만 보내고 나머지는 열 때까지 들고 있다(버리지 않는다).
import net from 'node:net';

const createDoor = () => {
  const [held, waiting] = [[], []];
  let left = Infinity;
  const pass = (to, data) => {
    const now = data.subarray(0, Math.min(left, data.length));
    left -= now.length;
    if (now.length) to.write(now);
    if (now.length === data.length) return;
    held.push([to, data.subarray(now.length)]);
    waiting.splice(0).forEach((resolve) => resolve());
  };
  return {
    pass,
    closeAfter: (bytes) => { left = bytes; },
    reached: () => new Promise((resolve) => { if (held.length) resolve(); else waiting.push(resolve); }),
    open: () => { left = Infinity; held.splice(0).forEach(([to, data]) => to.write(data)); },
  };
};

export const openGate = async () => {
  const [requests, replies] = [createDoor(), createDoor()];
  const server = net.createServer((client) => {
    const cache = net.connect(6379, 's1');
    client.on('data', (data) => requests.pass(cache, data)).on('error', () => {}).on('close', () => cache.destroy());
    cache.on('data', (data) => replies.pass(client, data)).on('error', () => {}).on('close', () => client.destroy());
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return { url: `redis://127.0.0.1:${server.address().port}`, requests, replies };
};
