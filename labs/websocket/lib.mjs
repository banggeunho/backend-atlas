import { setTimeout as sleep } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { createReceiver } from './receiver.mjs';

export { sleep };
export const call = async (url) => (await fetch(url, { signal: AbortSignal.timeout(20000) })).json();

// 쿠키를 보관해야 sticky cookie가 동작한다
export const open = (url, options = {}) => {
  const auth = { token: 'user-u1', ...options.auth };
  const socket = io(url, { forceNew: true, withCredentials: true, ...options, auth });
  socket.seen = [];
  socket.on('hello', (name) => { socket.server = name; });
  const receiver = 'lastId' in auth ? createReceiver({ auth, apply: () => {} }) : null;
  socket.on('news', (event) => {
    socket.seen.push(event.id);
    receiver?.receive(event);
  });
  return socket;
};

export const settled = (socket, ms = 3000) =>
  new Promise((resolve) => {
    const done = (ok) => { clearTimeout(timer); resolve(ok); };
    const timer = setTimeout(done, ms, false);
    socket.once('hello', () => done(true));
    socket.once('connect_error', () => done(false));
    socket.once('disconnect', () => done(false));
  });
