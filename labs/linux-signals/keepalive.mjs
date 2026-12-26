import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

// 연결을 다시 쓰는 클라이언트가 1초짜리 요청을 보낸 뒤 SIGTERM을 보낸다.
const measure = async (onTerm) => {
  const server = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, WORK_MS: '1000', ON_TERM: onTerm }, stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = once(server, 'exit');
  await once(server.stdout, 'data');
  const agent = new http.Agent({ keepAlive: true });
  const answered = once(http.get({ port: 3000, path: '/order', agent }), 'response').then(([response]) => once(response.resume(), 'end'));
  await sleep(300);
  const sentAt = Date.now();
  const since = () => `${((Date.now() - sentAt) / 1_000).toFixed(1)}초`;
  server.kill('SIGTERM');
  await answered;
  const answeredIn = since();
  await ended;
  agent.destroy();
  return [answeredIn, since()];
};

setTimeout(() => {
  console.error('20초 안에 끝나지 않음');
  process.exit(1);
}, 20_000).unref();
console.log('SIGTERM을 받으면\t응답이 끝남\t서버가 끝남');
console.log(['close()만', ...await measure('close')].join('\t'));
console.log(['쉬는 연결도 닫음', ...await measure('basic')].join('\t'));
process.exit(0);
