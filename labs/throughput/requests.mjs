import { once } from 'node:events';

const HEAD = Buffer.alloc(100);
const BODY = Buffer.alloc(100);

export const twice = (socket) => {
  socket.write(HEAD);
  socket.write(BODY);
};

export const corked = (socket) => {
  socket.cork();
  socket.write(HEAD);
  socket.write(BODY);
  process.nextTick(() => socket.uncork());
};

export const joined = (socket) => socket.write(Buffer.concat([HEAD, BODY]));

export const receive = async (socket) => {
  const signal = AbortSignal.timeout(5000);
  let received = 0;
  while (received < 200) received += (await once(socket, 'data', { signal }))[0].length;
};
