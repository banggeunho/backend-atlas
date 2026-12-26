// 열린 연결로 오는 응답에 마지막 응답이라고 적는다. server.close()는 새 연결만 막는다.
const lastResponses = (server) => {
  const active = new Set();
  let closing = false;
  const closeAfter = (response) => {
    if (response.headersSent) return;
    response.setHeader('Connection', 'close');
  };
  server.prependListener('request', (request, response) => {
    if (closing) closeAfter(response);
    active.add(response);
    response.once('close', () => active.delete(response));
  });
  return () => {
    closing = true;
    active.forEach(closeAfter);
  };
};

const nothing = async () => {};

// limitMs는 실행 환경의 유예 시간보다 짧게 정한다. 넘기면 기록을 남기고 스스로 끝낸다.
const stopOnTerm = (server, limitMs, announce, cleanUp = nothing) => {
  let closing = false;
  process.on('SIGTERM', () => {
    if (closing) return;
    closing = true;
    console.log('SIGTERM 받음');
    announce();
    server.close(async () => {
      await cleanUp();
      process.exit(0);
    });
    // 헤더를 이미 보낸 응답에는 Connection을 붙일 수 없어, 쉬게 된 연결은 따로 닫는다.
    setInterval(() => server.closeIdleConnections(), 200);
    setTimeout(() => {
      process.stderr.write('제한 시간 초과\n', () => process.exit(1));
    }, limitMs);
  });
};

export const finishOnTerm = (server, limitMs, cleanUp) => stopOnTerm(server, limitMs, lastResponses(server), cleanUp);

// 비교용. 열린 연결에 마지막 응답이라고 알리지 않는다.
export const basicOnTerm = (server, limitMs) => stopOnTerm(server, limitMs, () => {});

// 비교용. close()만 부르고, 남은 연결이 없어지면 프로세스가 끝난다.
export const closeOnly = (server) => process.once('SIGTERM', () => server.close());
