// 로그를 받는 쪽. 첫 줄이 오고 2초 뒤부터 정한 시간만큼 읽지 않는다. 받은 줄은 /tmp/seen에 적는다.
import { appendFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';

const STOP_MS = Number(process.env.STOP_MS);
writeFileSync('/tmp/seen', '');
createServer((socket) => {
  let rest = '';
  let timer = null;
  const pause = () => { socket.pause(); setTimeout(() => socket.resume(), STOP_MS); };
  socket.on('data', (chunk) => {
    timer ??= setTimeout(pause, 2000);
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    const ids = lines.map((line) => /line=(\d+)/.exec(line)?.[1]).filter(Boolean);
    if (ids.length) appendFileSync('/tmp/seen', `${ids.join('\n')}\n`);
  });
  socket.on('error', () => {});
}).listen(5514, () => console.log('ready'));
