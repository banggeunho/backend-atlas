import { hostname } from 'node:os';
import { grpc, Stock } from './stock.mjs';

const age = Number(process.env.MAX_AGE_MS);
const server = new grpc.Server(
  age ? { 'grpc.max_connection_age_ms': age, 'grpc.max_connection_age_grace_ms': 2000 } : {},
);

let busy = 0;

server.addService(Stock.service, {
  get: (call, callback) => {
    const { workMs } = call.request;
    const reply = () => ({ servedBy: hostname(), quantity: 7, peer: call.getPeer(), busy });
    // work_ms가 음수면 일을 하지 않고 지금 상태만 알려 준다.
    if (workMs < 0) return callback(null, reply());
    busy += 1;
    setTimeout(() => {
      busy -= 1;
      callback(null, reply());
    }, workMs || 20);
  },
});

server.bindAsync('0.0.0.0:50051', grpc.ServerCredentials.createInsecure(), (error) => {
  if (error) throw error;
});

// 새 호출은 받지 않고, 처리 중인 호출은 마친 뒤 끝낸다.
process.on('SIGTERM', () => server.tryShutdown(() => process.exit(0)));
