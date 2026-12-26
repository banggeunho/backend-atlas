import http from 'node:http';

// 연결을 재사용하지 않고, 제한 시간 안의 상태 코드만 돌려준다.
export const status = (url, timeoutMs = 1000) =>
  new Promise((resolve) => {
    const req = http.get(url, { agent: false, signal: AbortSignal.timeout(timeoutMs) }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', (error) => resolve(error.code ?? error.name));
  });
