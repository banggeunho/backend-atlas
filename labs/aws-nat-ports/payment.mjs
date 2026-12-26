import net from 'node:net';

// 외부 API를 대신한다. 정한 시간 뒤에 답하고, 답한 뒤 idleMs 동안 다음 요청이 없으면 연결을 닫는다.
// 보통의 종료(FIN)로 닫으면 서버에 TIME_WAIT이 남아, NAT가 같은 포트를 곧바로 다시 쓴 연결까지 실패한다.
// 포트가 모자라 생긴 실패만 세려고 RST로 닫아 TIME_WAIT을 남기지 않는다.
// 요청이 작아 한 번에 도착하므로 받은 데이터 하나를 요청 하나로 본다.
const REPLY = 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok';

export const createPayment = ({ replyMs, idleMs }) =>
  net.createServer((socket) => {
    let idle;
    const reply = () => {
      if (!socket.writable) return;
      socket.write(REPLY);
      idle = setTimeout(() => socket.resetAndDestroy(), idleMs);
    };
    socket.on('error', () => {});
    socket.on('close', () => clearTimeout(idle));
    socket.on('data', () => {
      clearTimeout(idle);
      setTimeout(reply, replyMs);
    });
  });
