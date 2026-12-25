import { setTimeout as sleep } from 'node:timers/promises';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';

const definition = protoLoader.loadSync(new URL('./pay.proto', import.meta.url).pathname, {
  keepCase: false,
  defaults: true,
});
const { Order } = grpc.loadPackageDefinition(definition).shop.v1;
const insecure = () => grpc.credentials.createInsecure();

// 서버가 실제로 주문을 기록한 횟수
let writes = 0;
const seen = new Set();

const place = async (call, callback) => {
  const { orderId, workMs, checkCancel, failFirst, replyBytes } = call.request;
  await sleep(workMs);
  if (checkCancel && call.cancelled) return;
  writes += 1;
  if (failFirst && !seen.has(orderId)) {
    seen.add(orderId);
    return callback({ code: grpc.status.UNAVAILABLE, details: '기록 뒤 실패' });
  }
  callback(null, { receipt: Buffer.alloc(replyBytes) });
};

const startServer = (port) =>
  new Promise((resolve, reject) => {
    const server = new grpc.Server();
    server.addService(Order.service, { place });
    server.bindAsync(`127.0.0.1:${port}`, grpc.ServerCredentials.createInsecure(), (error) =>
      error ? reject(error) : resolve(server),
    );
  });

const send = (client, request, { timeout = 1000, cancelAfter, waitForReady } = {}) =>
  new Promise((resolve) => {
    const metadata = new grpc.Metadata({ waitForReady });
    const call = client.place(request, metadata, { deadline: Date.now() + timeout }, (error) =>
      resolve(error ? grpc.status[error.code] : 'OK'),
    );
    if (cancelAfter) setTimeout(() => call.cancel(), cancelAfter);
  });

const row = async (label, client, request, options) => {
  writes = 0;
  const result = await send(client, { orderId: label, ...request }, options);
  await sleep(500);
  console.log([label, result, writes].join('\t'));
};

const retry = {
  'grpc.service_config': JSON.stringify({
    methodConfig: [
      {
        name: [{ service: 'shop.v1.Order', method: 'Place' }],
        retryPolicy: {
          maxAttempts: 3,
          initialBackoff: '0.1s',
          maxBackoff: '1s',
          backoffMultiplier: 2,
          retryableStatusCodes: ['UNAVAILABLE'],
        },
      },
    ],
  }),
};

const server = await startServer(50060);
const client = new Order('127.0.0.1:50060', insecure());
const retrying = new Order('127.0.0.1:50060', insecure(), retry);
const big = 5 * 1024 * 1024;
const slow = { workMs: 300 };

console.log('상황\t호출 결과\t서버의 주문 기록');
await row('정상', client, {});
await row('제한 100ms, 처리 300ms', client, slow, { timeout: 100 });
await row('위와 같고 취소 확인', client, { ...slow, checkCancel: true }, { timeout: 100 });
await row('100ms에 호출 취소', client, slow, { cancelAfter: 100 });
await row('요청 5MiB', client, { memo: Buffer.alloc(big) });
await row('응답 5MiB', client, { replyBytes: big });
await row('첫 실패, 재시도 없음', client, { failFirst: true });
await row('첫 실패, 재시도 설정', retrying, { failFirst: true });

const nobody = new Order('127.0.0.1:50061', insecure());
await row('서버 없음', nobody, {});
await row('서버 없음, waitForReady', nobody, {}, { timeout: 300, waitForReady: true });
nobody.close();

// 채널 상태: 서버가 없다가 뜨고, 내려갔다가 다시 뜬다.
const roundRobin = {
  'grpc.service_config': JSON.stringify({ loadBalancingConfig: [{ round_robin: {} }] }),
};

const watch = async (label, port, options) => {
  const target = new Order(`127.0.0.1:${port}`, insecure(), options);
  const channel = target.getChannel();
  const states = [];
  let watching = true;
  const record = () => {
    if (!watching) return;
    const state = channel.getConnectivityState(false);
    states.push(grpc.connectivityState[state]);
    channel.watchConnectivityState(state, Date.now() + 30000, (error) => error || record());
  };
  record();
  await send(target, {});
  await sleep(1500);
  const first = await startServer(port);
  await sleep(4000);
  states.push('(서버 종료)');
  first.forceShutdown();
  await sleep(1000);
  await send(target, {});
  await sleep(500);
  const second = await startServer(port);
  await sleep(4000);
  await send(target, {});
  await sleep(200);
  console.log(`${label}\n${states.join(' → ')}`);
  watching = false;
  target.close();
  second.forceShutdown();
};

console.log('\n채널 상태 변화');
await watch('pick_first', 50062, {});
await watch('round_robin', 50063, roundRobin);
process.exit(0);
