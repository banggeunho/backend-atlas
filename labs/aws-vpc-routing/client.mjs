import http from 'node:http';
import net from 'node:net';

const TIMEOUT_MS = 2_000;
const url = new URL(process.argv[2]);
const print = (result) => { console.log(JSON.stringify(result)); process.exit(0); };

const socket = net.connect(Number(url.port || 80), url.hostname);
const timer = setTimeout(() => print({ result: '시간 초과' }), TIMEOUT_MS);
socket.on('error', (error) => print({ result: error.code }));
socket.on('connect', () => {
  clearTimeout(timer);
  http.get(url, { createConnection: () => socket }, (res) => {
    let bytes = 0;
    res.on('data', (chunk) => { bytes += chunk.length; });
    res.on('end', () => print({ result: String(res.statusCode), seen: res.headers['x-seen-ip'], bytes }));
  });
});
