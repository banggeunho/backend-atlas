import net from 'node:net';

// Redis 연결만 잠깐 끊으려고 두는 작은 TCP 중계
export const createCuttableProxy = (target) => {
  const open = new Set();
  let down = false;
  const server = net.createServer((client) => {
    if (down) return client.destroy();
    const upstream = net.connect(target);
    client.pipe(upstream).pipe(client);
    for (const s of [client, upstream]) {
      open.add(s);
      s.on('error', () => {});
      s.on('close', () => { open.delete(s); client.destroy(); upstream.destroy(); });
    }
  });
  const cut = (ms) => {
    down = true;
    open.forEach((s) => s.destroy());
    setTimeout(() => { down = false; }, ms);
  };
  return { server, cut };
};
