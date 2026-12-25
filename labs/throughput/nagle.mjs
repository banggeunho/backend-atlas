import { once } from 'node:events';
import net from 'node:net';
import { median, row, setLink } from './client.mjs';
import { SERVER } from './link.mjs';
import { corked, joined, receive, twice } from './requests.mjs';

const REQUESTS = 200;

const measure = async (name, noDelay, send) => {
  const socket = net.connect({ host: SERVER, port: 8081, noDelay });
  await once(socket, 'connect');
  const times = [];
  for (let i = 0; i < REQUESTS; i++) {
    const started = performance.now();
    send(socket);
    await receive(socket);
    times.push(performance.now() - started);
  }
  socket.destroy();
  const slow = times.filter((ms) => ms >= 30).length;
  row(name, noDelay ? '끔' : '켬', times[0].toFixed(1), median(times).toFixed(1), Math.max(...times).toFixed(1), slow);
};

await setLink({ rtt: 0, rate: 0 });
console.log(`Node.js ${process.version}, 요청 200바이트를 ${REQUESTS}번, 지연을 넣지 않은 네트워크, 시간은 ms\n`);
row('보내는 방법', 'Nagle', '첫 요청', '중앙값', '최댓값', '30ms 이상');
await measure('두 번에 write', false, twice);
await measure('두 번에 write', true, twice);
await measure('한 번에 write', false, joined);
await measure('cork로 묶기', false, corked);
