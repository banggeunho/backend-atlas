import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import sharp from 'sharp';

console.log('1 모듈을 읽음');
const photo = { width: 1200, height: 900, channels: 3, background: '#c33' };

const shrink = () => sharp({ create: photo }).resize(120).webp().toBuffer();

await mkdir('/app/cache', { recursive: true });
await writeFile('/app/cache/sample.webp', await shrink());
console.log('2 줄인 사진을 저장함');

const server = createServer((request, response) => response.end('ok\n'));
server.listen(3000, async () => {
  const answer = await fetch('http://127.0.0.1:3000/');
  console.log('3 요청에 답함', answer.status);
  // 시작하는지만 보므로 첫 응답 뒤에 끝낸다
  server.close();
  server.closeAllConnections();
});
