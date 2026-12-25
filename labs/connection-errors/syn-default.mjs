import { once } from 'node:events';
import { connect } from 'node:net';
import { capture } from './capture.mjs';
import { within } from './limit.mjs';
import { PORTS } from './ports.mjs';
import { synSettings } from './sysctl.mjs';

const LIMIT_MS = 180_000;

const dump = await capture(PORTS.dropped);
const started = performance.now();
const socket = connect({ host: 'server', port: PORTS.dropped, family: 4 });
const [error] = await within(LIMIT_MS, '기본 설정의 연결 포기', once(socket, 'error').catch((e) => [e]));
const seconds = ((performance.now() - started) / 1000).toFixed(1);
const packets = await dump.stop();

console.log(`Node.js ${process.version}, ${synSettings()}`);
console.log('오류\t걸린 시간\t보낸 SYN');
console.log(`${error.code} (${error.syscall})\t${seconds}초\t${packets.filter((p) => p.sent && p.flags === 'SYN').length}개`);
process.exit(error.code === 'ETIMEDOUT' ? 0 : 1);
