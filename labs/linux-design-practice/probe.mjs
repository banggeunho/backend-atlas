import net from 'node:net';

const WAIT_MS = 2_000;

// 상태 줄이 다 오지 않았으면 null이다.
export const readStatus = (received) => received.match(/^HTTP\/1\.[01] (\d{3})[^\r\n]*\r\n/)?.[1] ?? null;

// 연결이 맺어졌는지와 HTTP 답이 왔는지를 따로 남긴다. 2초는 연결 시도부터 첫 응답까지다.
export const probe = (port, waitMs = WAIT_MS) =>
  new Promise((resolve) => {
    const started = performance.now();
    const result = { connect: '시간 초과', answer: '-' };
    let received = '';
    const socket = net.connect(port, '127.0.0.1');
    const finish = () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    };
    const timer = setTimeout(finish, waitMs);
    socket.on('connect', () => {
      result.connect = '맺음';
      result.connectMs = performance.now() - started;
      result.answer = '시간 초과';
      socket.write('GET / HTTP/1.1\r\nHost: lab\r\nConnection: close\r\n\r\n');
    });
    socket.on('data', (chunk) => {
      received += chunk.toString('latin1');
      const status = readStatus(received);
      if (!status) return;
      result.answer = status;
      finish();
    });
    socket.on('error', (error) => {
      const field = result.connect === '맺음' ? 'answer' : 'connect';
      result[field] = error.code;
      finish();
    });
    socket.on('end', () => {
      result.answer = '답 없이 끊김';
      finish();
    });
  });
