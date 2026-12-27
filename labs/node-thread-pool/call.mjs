import http from 'node:http';

const TIMEOUT_MS = 2_000;

// 제한 시간을 넘긴 호출은 세어야 하는 결과라 'timeout'으로 돌려주고, 200이 아닌 답과 끊김은 실패로 던진다.
export const call = (options) =>
  new Promise((resolve, reject) => {
    const request = http.get({ port: 3000, signal: AbortSignal.timeout(TIMEOUT_MS), ...options }, (response) => {
      const finish = () => (response.statusCode === 200 ? resolve('ok') : reject(new Error(`상대 서버의 답: ${response.statusCode}`)));
      response.resume().once('end', finish).once('error', reject);
    });
    request.once('error', (error) => (error.cause?.name === 'TimeoutError' ? resolve('timeout') : reject(error)));
  });
