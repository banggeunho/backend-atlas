// 연결 하나를 나눠 쓰다가 GOAWAY를 받거나 끊기면 다음 요청에서 새로 연결한다.
import http2 from 'node:http2';

// 연결이 끊겨도 'end'가 올 수 있으므로 종료 코드와 길이까지 본다.
const isComplete = (req, head, body) => {
  const size = head?.['content-length'];
  return req.readableEnded && req.rstCode === 0 && Boolean(head)
    && (size === undefined || Number(size) === body.length);
};

export const makeClient = (origin, limitMs = 2000) => {
  let session;
  const connect = () => {
    session = http2.connect(origin);
    session.on('error', () => {});
    return session;
  };
  const current = () =>
    (!session || session.closed || session.destroyed ? connect() : session);
  const get = (path) => new Promise((resolve, reject) => {
    const signal = AbortSignal.timeout(limitMs);
    const req = current().request({ ':path': path }, { signal });
    const chunks = [];
    let head;
    req.on('response', (h) => { head = h; });
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('error', reject);
    req.on('close', () => {
      const body = Buffer.concat(chunks);
      if (!isComplete(req, head, body)) return reject(new Error('응답이 끝나기 전에 닫힘'));
      return resolve({ status: head[':status'], body: body.toString() });
    });
  });
  return { get, close: () => session?.close() };
};
