import http from 'node:http';

// 태스크마다 HTTP 서버를 하나씩 띄운다. 헬스 체크와 주문이 실제 연결로 오간다.
export const httpTransport = () => {
  const servers = new Map();
  const agent = new http.Agent({ keepAlive: true, maxSockets: 500 });
  return {
    open(task, ready) {
      const server = http.createServer((req, res) => {
        task.handle(req.url, (status) => { res.statusCode = status; res.end('ok'); });
      });
      server.keepAliveTimeout = 60_000;
      server.listen(0, '127.0.0.1', () => { servers.set(task, server); ready(); });
    },
    close(task) {
      const server = servers.get(task);
      server?.close();
      server?.closeIdleConnections();
    },
    call(task, path, reply) {
      const { port } = servers.get(task).address();
      http.get({ port, path, agent: path === '/health' ? false : agent }, (res) => {
        res.resume();
        res.on('end', () => reply(res.statusCode));
      }).on('error', () => reply(0));
    },
    end: () => { agent.destroy(); servers.forEach((s) => s.closeAllConnections()); servers.forEach((s) => s.close()); },
  };
};
