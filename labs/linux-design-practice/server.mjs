// 받은 줄이 block이면 이벤트 루프를 그 시간만큼 멈춘다. 요청에는 바로 답한다.
import http from 'node:http';

const [port, backlog] = process.argv.slice(2).map(Number);

const block = (ms) => {
  const until = performance.now() + ms;
  while (performance.now() < until);
};

const server = http.createServer((_, res) => res.end('ok'));
server.listen({ port, host: '127.0.0.1', backlog }, () => process.send('ready'));
process.on('message', ({ block: ms }) => {
  // 막히기 직전임을 알린 뒤에 멈춰야 보내는 쪽이 때를 맞출 수 있다.
  process.send('blocking', () => block(ms));
});
process.on('disconnect', () => process.exit());
