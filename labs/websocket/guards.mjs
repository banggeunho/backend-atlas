// 같은 출처의 폴링 GET에는 Origin이 없을 수 있다. 이 경우는 통과시키되 인증은 따로 한다.
// 브라우저의 WebSocket 요청에는 Origin이 있으므로 없으면 거절한다.
export const allowOrigin = (allowed) => (req, done) => {
  const { origin, upgrade } = req.headers;
  if (origin) return done(null, allowed.has(origin));
  done(null, !upgrade);
};

export const authenticate = (verify) => async (socket, next) => {
  const user = await Promise.resolve()
    .then(() => verify(socket.handshake.auth.token))
    .catch(() => null);
  if (!user) return next(new Error('unauthorized'));
  socket.data.userId = user.id;
  next();
};

export const drop = (socket) => {
  // transport.socket은 내부 값이다(engine.io 6.6.13, WebSocket일 때 ws 객체)
  const ws = socket.conn.transport.socket;
  socket.conn.close(true);
  // close(true)만으로는 TCP 연결과 ws에 넘긴 데이터가 남는다
  ws?.terminate();
};

// 밀린 패킷이 limit에 닿으면 연결을 버린다. 클라이언트는 다시 연결해 이어받는다.
export const sendOrDrop = (socket, event, data, limit = 100) => {
  if (!socket.connected) return false;
  if (socket.conn.writeBuffer.length >= limit) {
    drop(socket);
    return false;
  }
  socket.emit(event, data);
  return true;
};
