// 프로그램을 자식 프로세스로 띄워, 정한 자리에서 멈추고 끝낸다. Node.js 컨테이너 안에서 쓴다.
import { fork } from 'node:child_process';

const DEFAULT_LIMIT = 30_000;
const withLimit = (promise, what, limit) => {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`기다렸지만 되지 않음: ${what}`)), limit); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};

// 온 소식을 쌓아 두고, 기다리는 쪽이 늦게 물어도 놓치지 않게 한다.
export const createInbox = () => {
  const [kept, waiters] = [[], []];
  const matches = (message, type, check) => message.type === type && check(message.value);
  return {
    all: kept,
    put: (message) => {
      kept.push(message);
      waiters.filter((w) => !w.done && matches(message, w.type, w.check)).forEach((w) => { w.done = true; w.resolve(message.value); });
    },
    take: (type, check = () => true) => {
      const old = kept.find((message) => matches(message, type, check));
      if (old) return Promise.resolve(old.value);
      return new Promise((resolve) => { waiters.push({ type, check, resolve }); });
    },
  };
};

// 부모 쪽. until은 자식이 tell로 보낸 소식을, reached는 자식이 멈춘 자리를 기다린다.
export const startWorker = (url, args = [], { limit = DEFAULT_LIMIT } = {}) => {
  const child = fork(url, args.map(String), { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const inbox = createInbox();
  child.on('message', inbox.put);
  const exited = new Promise((resolve) => { child.once('exit', (code, signal) => resolve({ code, signal })); });
  const orExit = (promise, what) => withLimit(Promise.race([promise, exited.then((end) => { throw new Error(`${what} 전에 끝남: ${JSON.stringify(end)}`); })]), what, limit);
  const until = (type, check) => orExit(inbox.take(type, check), type);
  return {
    pid: child.pid, exited, until,
    told: (type) => inbox.all.filter((message) => message.type === type).map((message) => message.value),
    reached: (point) => until('reached', (value) => value === point),
    send: (message) => child.send(message),
    go: (point) => child.send({ type: 'go', value: point }),
    kill: (signal = 'SIGKILL') => { child.kill(signal); return withLimit(exited, `${signal}로 끝남`, limit); },
  };
};

// 자식 쪽. 부모 없이 혼자 실행해도 멈추지 않는다.
const orders = createInbox();
let listening = false;
const listen = () => {
  if (listening) return;
  listening = true;
  process.on('message', orders.put);
};
export const tell = (type, value) => { process.send?.({ type, value }); };
export const stopAt = async (point) => {
  if (!process.send) return;
  listen();
  tell('reached', point);
  await orders.take('go', (value) => value === point);
};
