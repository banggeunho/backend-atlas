import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';

const definition = protoLoader.loadSync(new URL('./shop.proto', import.meta.url).pathname, {
  keepCase: false,
  defaults: true,
});

export const { Stock } = grpc.loadPackageDefinition(definition).shop.v1;
export { grpc };

export const roundRobin = {
  'grpc.service_config': JSON.stringify({ loadBalancingConfig: [{ round_robin: {} }] }),
};

export const createClient = (target, options = {}) =>
  new Stock(target, grpc.credentials.createInsecure(), options);

export const get = (client, request = {}) =>
  new Promise((resolve) => {
    const deadline = Date.now() + 2000;
    client.get({ productId: 'sku-1', ...request }, { deadline }, (error, reply) =>
      resolve(error ? { code: grpc.status[error.code] } : reply),
    );
  });

// 동시에 10개씩 보내며 keepGoing이 거짓이 될 때까지 결과를 모은다.
const drive = async (clients, keepGoing, request, onResult) => {
  const results = [];
  let sent = 0;
  const worker = async () => {
    while (keepGoing(sent)) {
      const result = await get(clients[sent++ % clients.length], request);
      results.push({ ...result, at: Date.now() });
      onResult?.(result);
    }
  };
  await Promise.all(Array.from({ length: 10 }, worker));
  return results;
};

export const callMany = (clients, total) => drive(clients, (sent) => sent < total);

export const callFor = (clients, ms, request, onResult) => {
  const end = Date.now() + ms;
  return drive(clients, () => Date.now() < end, request, onResult);
};

export const countByServer = (results) => {
  const counts = new Map();
  for (const { servedBy } of results.filter((r) => r.servedBy)) {
    counts.set(servedBy, (counts.get(servedBy) ?? 0) + 1);
  }
  return counts;
};

export const connect = (client) =>
  new Promise((resolve, reject) =>
    client.waitForReady(Date.now() + 5000, (error) => (error ? reject(error) : resolve())),
  );
