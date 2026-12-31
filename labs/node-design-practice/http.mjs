import http from 'node:http';

export const createClient = (timeoutMs) => {
  const agent = new http.Agent({ keepAlive: true });
  // 응답 전체를 받을 때까지의 한도다. timeout 옵션은 조용한 시간만 재므로 신호를 쓴다.
  const send = (method, host, path) =>
    new Promise((resolve, reject) => {
      const signal = AbortSignal.timeout(timeoutMs);
      const request = http.request({ method, host, port: 8080, path, agent, signal }, (response) => {
        const chunks = [];
        response.on('error', reject).on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString() }));
      });
      request.on('error', reject);
      request.end();
    });
  return { send, close: () => agent.destroy() };
};

export const listen = (routes) => {
  const answer = async ({ method, url }) => {
    const [, name, ...rest] = url.split('/');
    const route = routes[`${method} ${name}`];
    return route ? route(...rest) : { status: 404 };
  };
  const server = http.createServer(async (request, response) => {
    const { status = 200, body = 'ok' } = await answer(request).catch((error) => ({ status: 503, body: error.message }));
    response.statusCode = status;
    response.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  server.keepAliveTimeout = 60_000;
  server.listen(8080);
};
