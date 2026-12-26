import http from 'node:http';

// 연결된 뒤에 실패하면 끊긴 것이고, 연결되지 못했으면 서버가 받지 않은 것이다.
// agent를 넘기지 않으면 요청마다 연결을 새로 맺는다.
export const send = (url, timeoutMs, agent = false) =>
  new Promise((resolve) => {
    const startedAt = Date.now();
    let connected = false;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ startedAt, endedAt: Date.now(), result, reused: request.reusedSocket });
    };
    const fail = () => finish(connected ? 'cut' : 'refused');
    const request = http.get(url, { agent }, (response) => {
      response.resume();
      response.on('end', () => finish(response.statusCode === 200 ? 'ok' : 'error'));
      response.on('error', fail);
    });
    request.on('socket', (socket) => {
      connected = request.reusedSocket;
      socket.on('connect', () => { connected = true; });
    });
    request.on('error', fail);
    const timer = setTimeout(() => {
      finish('timeout');
      request.destroy();
    }, timeoutMs);
  });
