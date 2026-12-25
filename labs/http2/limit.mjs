// HTTP/2 연결 하나로 요청 50개를 동시에 보내 limit_conn이 무엇을 세는지 본다.
import http2 from 'node:http2';

const COUNT = 50;

const get = (session) => new Promise((resolve) => {
  const req = session.request({ ':path': '/?size=10&wait=300' }, { signal: AbortSignal.timeout(10_000) });
  let status = '응답 없음';
  req.on('response', (headers) => { status = headers[':status']; });
  req.on('error', () => {});
  req.on('close', () => resolve(status));
  req.resume();
});

console.log('limit_conn\t상태 코드별 응답 수');
for (const [limit, port] of [[20, 443], [300, 444]]) {
  const session = http2.connect(`https://frontlimit:${port}`, { rejectUnauthorized: false });
  session.on('error', (error) => console.log(error.code));
  const statuses = await Promise.all(Array.from({ length: COUNT }, () => get(session)));
  const counts = Object.entries(Object.groupBy(statuses, String)).map(([s, list]) => `${s} ${list.length}개`);
  console.log(`${limit}\t${counts.join(', ')}`);
  session.close();
}
