import { openSync, readSync } from 'node:fs';
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { within } from './limit.mjs';
import { PORTS } from './ports.mjs';

const CLOSE_WAIT = '08';
const TRIES = 200;

// 파일을 더 열 수 없게 된 뒤에도 셀 수 있도록 미리 열어 둔다.
const table = openSync('/proc/net/tcp');
const buffer = Buffer.alloc(64 * 1024);

const readTable = (text = '') => {
  const size = readSync(table, buffer, 0, buffer.length, text.length);
  return size ? readTable(text + buffer.toString('latin1', 0, size)) : text;
};

const countCloseWait = () =>
  readTable().split('\n').filter((line) => line.trim().split(/\s+/)[3] === CLOSE_WAIT).length;

const open = () =>
  new Promise((resolve) => {
    const socket = connect({ host: process.env.SERVER_IP, port: PORTS.answered });
    socket.once('connect', () => resolve({ socket }));
    socket.once('error', (error) => resolve({ error }));
  });

// 받은 데이터를 읽지 않은 채 연결을 계속 만든다.
const leakUntilError = async () => {
  const sockets = [];
  while (sockets.length < TRIES) {
    const { socket, error } = await open();
    if (error) return { sockets, error };
    sockets.push(socket);
  }
  return { sockets, error: null };
};

const { sockets, error } = await within(30_000, '소켓 쌓기', leakUntilError());
await sleep(500);
const closeWait = countCloseWait();
sockets.forEach((socket) => socket.resume());
await sleep(500);
const after = countCloseWait();
const retried = await open();

console.log(`Node.js ${process.version}, 열 수 있는 파일 ${process.env.NOFILE}개`);
console.log('시점\tCLOSE_WAIT\t새 연결');
console.log(`읽지 않고 쌓음\t${closeWait}개\t${error ? `${error.code} (${error.syscall})` : '성공'}`);
console.log(`끝까지 읽음\t${after}개\t${retried.error?.code ?? '성공'}`);
process.exit(error?.code === 'EMFILE' && after === 0 && !retried.error ? 0 : 1);
