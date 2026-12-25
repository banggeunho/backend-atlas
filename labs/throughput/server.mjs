import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { join, ready, SERVER } from './link.mjs';

const MAX = Buffer.alloc(8_000_000, 'x');
const SAMPLE_MS = 100;

join(SERVER, '10.91.2.0', '10.91.1.1', ['congctl', process.env.CONGESTION]);

// 전송 중인 연결의 상태를 보내는 쪽에서 기록한다.
const samples = [];
const sample = () => execFile('ss', ['-tinH', 'sport = :8080'], (error, out) => error || samples.push(out));

const watch = (res) => {
  const timer = setInterval(sample, SAMPLE_MS);
  res.on('close', () => clearInterval(timer));
};

// /<바이트 수>를 부르면 본문을 그만큼 돌려준다.
const files = http.createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://server');
  if (searchParams.has('watch')) watch(res);
  res.end(MAX.subarray(0, Number(pathname.slice(1))));
});
files.keepAliveTimeout = 60_000;

// 요청 하나는 200바이트다. 다 모이면 바로 200바이트로 답한다.
const echo = net.createServer({ noDelay: true }, (socket) => {
  let received = 0;
  socket.on('error', () => {});
  socket.on('data', (chunk) => {
    received += chunk.length;
    if (received < 200) return;
    received -= 200;
    socket.write(Buffer.alloc(200));
  });
});

// CUBIC의 HyStart가 손실 없이 slow start를 끝낸 횟수(부팅 뒤 누적)
const hystart = () => {
  const [names, values] = readFileSync('/proc/net/netstat', 'utf8').split('\n').map((l) => l.split(' '));
  return names.reduce((sum, name, i) => (/^TCPHystart\w+Detect$/.test(name) ? sum + Number(values[i]) : sum), 0);
};

const control = http.createServer((req, res) =>
  res.end(JSON.stringify({ sockets: samples.splice(0), hystart: hystart() })),
);

files.listen(8080, () => echo.listen(8081, () => control.listen(9000, ready)));
