// 데드라인과 취소가 각각 다음 호출로 이어지는지 따로 본다.
import { setTimeout as sleep } from 'node:timers/promises';
import { createClient, grpc, Stock } from './stock.mjs';

const serve = (port, get) =>
  new Promise((resolve, reject) => {
    const server = new grpc.Server();
    server.addService(Stock.service, { get });
    server.bindAsync(`127.0.0.1:${port}`, grpc.ServerCredentials.createInsecure(), (error) =>
      error ? reject(error) : resolve(server),
    );
  });

let seen = {};

await serve(50071, (call, callback) => {
  seen.left = call.getDeadline() - Date.now();
  call.on('cancelled', () => (seen.cancelled = true));
  setTimeout(() => callback(null, { servedBy: 'stock', quantity: 7 }), 1000);
});

const stock = createClient('127.0.0.1:50071', {
  'grpc.keepalive_time_ms': 300000,
  'grpc.keepalive_timeout_ms': 20000,
});

await serve(50070, (call, callback) => {
  const options = call.request.productId === 'parent' ? { parent: call } : {};
  stock.get(call.request, options, callback);
});

const order = createClient('127.0.0.1:50070');

// 상위 호출을 보내고, cancelAfter가 있으면 그때 직접 취소한다.
const callOrder = (productId, timeout, cancelAfter) =>
  new Promise((resolve) => {
    const deadline = Date.now() + timeout;
    const call = order.get({ productId }, { deadline }, (error) =>
      resolve(error ? grpc.status[error.code] : 'OK'),
    );
    if (cancelAfter) setTimeout(() => call.cancel(), cancelAfter);
  });

const cases = [['parent 지정', 'parent'], ['지정 안 함', 'none']];

console.log('데드라인 500ms\t상위 결과\t하위가 받은 남은 시간');
for (const [label, productId] of cases) {
  seen = {};
  const result = await callOrder(productId, 500);
  const left = Number.isFinite(seen.left) ? `${seen.left}ms` : '없음';
  console.log([label, result, left].join('\t'));
  await sleep(700);
}

console.log('\n100ms에 상위 취소\t상위 결과\t300ms 뒤 하위 취소');
for (const [label, productId] of cases) {
  seen = {};
  const result = await callOrder(productId, 10000, 100);
  await sleep(300);
  console.log([label, result, seen.cancelled ? '됨' : '안 됨'].join('\t'));
}
process.exit(0);
