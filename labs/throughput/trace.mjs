import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { setLink } from './client.mjs';
import { SERVER } from './link.mjs';
import { receive, twice } from './requests.mjs';

// tcpdump 한 줄에서 앞 패킷과의 간격, 방향, 데이터 크기, ACK만 뽑는다.
const simplify = (line) => {
  const [, seconds, from, ack, length] = line.match(/:(\d+\.\d+) IP (\S+) > .* ack (\d+),.* length (\d+)/) ?? [];
  if (!seconds) return null;
  const who = from.startsWith(SERVER) ? '재고' : '주문';
  const what = Number(length) ? `${length}바이트` : `ACK ${ack}`;
  return `${(Number(seconds) * 1000).toFixed(1).padStart(5)}ms ${who} ${what}`;
};

await setLink({ rtt: 0, rate: 0 });
const dump = spawn('tcpdump', ['-ni', 'eth0', '-ttt', '-l', 'port 8081'], { stdio: ['ignore', 'pipe', 'pipe'] });
let captured = '';
dump.stdout.on('data', (chunk) => (captured += chunk));
await once(dump.stderr, 'data');

const socket = net.connect({ host: SERVER, port: 8081, noDelay: false });
await once(socket, 'connect');
for (let i = 0; i < 2; i++) {
  twice(socket);
  await receive(socket);
}
await sleep(300);
dump.kill('SIGINT');
await once(dump, 'close');
console.log(captured.split('\n').map(simplify).filter(Boolean).join('\n'));
process.exit();
