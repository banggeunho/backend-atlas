// 진행 중인 스트림을 기다리다가 제한 시간이 지나면 남은 연결을 모두 끊는다.
// 소켓도 세는 이유: TLS 핸드셰이크 중인 연결은 아직 세션이 아니다.
const track = (server, event) => {
  const open = new Set();
  server.on(event, (item) => {
    open.add(item);
    item.on('close', () => open.delete(item));
  });
  return open;
};

export const makeClosable = (server) => {
  const sockets = track(server, 'connection');
  const sessions = track(server, 'session');
  const cut = (item) => item.destroy();
  return (limitMs) => new Promise((resolve) => {
    const timer = setTimeout(() => {
      sessions.forEach(cut);
      sockets.forEach(cut);
    }, limitMs);
    server.close(() => {
      clearTimeout(timer);
      resolve();
    });
    // Node.js 22는 이 호출이 있어야 GOAWAY를 보낸다
    sessions.forEach((s) => s.close());
  });
};
