import { connect } from 'node:net';

const [host, port] = process.argv.slice(2);
const started = performance.now();
const finish = (result) => {
  console.log(`${result} ${((performance.now() - started) / 1000).toFixed(1)}초`);
  process.exit(0);
};

const socket = connect({ host, port: Number(port) });
socket.once('connect', () => finish('연결됨'));
socket.once('error', (error) => finish(`${error.code} (${error.syscall})`));
