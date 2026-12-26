import { connect } from 'node:net';
import { positiveInteger } from './settings.mjs';

// 아무것도 보내지 않는 연결을 여러 개 맺고, 1초 뒤 몇 개가 남는지 센다.
const [host, times] = process.argv.slice(2);
if (!host) throw new Error('사용법: node crowd.mjs <서버> <연결 수>');
const counts = { 연결됨: 0, '연결 뒤 끊김': 0, '연결 실패': 0 };
const open = () => {
  let state;
  const move = (next) => {
    if (state) counts[state] -= 1;
    counts[next] += 1;
    state = next;
  };
  const socket = connect(3000, host, () => move('연결됨'));
  socket.on('error', () => {}).on('close', () => move(state ? '연결 뒤 끊김' : '연결 실패')).resume();
};
for (let i = 0; i < positiveInteger('연결 수', times); i += 1) open();
setTimeout(() => {
  console.log(Object.entries(counts).map(([name, count]) => `${name} ${count}개`).join(', '));
  process.exit(0);
}, 1_000);
