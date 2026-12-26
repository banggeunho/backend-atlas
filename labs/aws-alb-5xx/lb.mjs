import http from 'node:http';
import { candidates, emptyReason, newTarget, recordCheck } from './targets.mjs';

const seconds = (from, to) => (from === undefined || to === undefined ? -1 : (to - from) / 1000);

export const createLoadBalancer = ({ limits, check, log, now = () => performance.now() }) => {
  const agent = new http.Agent({ keepAlive: true });
  const targets = [];
  let turn = 0;

  const pick = () => {
    const ready = candidates(targets);
    turn += 1;
    return ready[turn % ready.length];
  };

  const finish = (res, trace, { elb, target = '-', connectionError = false, reason }) => {
    if (trace.done) return;
    trace.done = true;
    log({
      elb,
      target,
      connectionError,
      reason,
      request: seconds(trace.received, trace.sent),
      response: seconds(trace.sent, trace.answered),
      elapsed: seconds(trace.received, now()),
    });
    if (!res.headersSent) res.writeHead(elb);
    res.end();
  };

  const forward = (req, res, target, trace) => {
    const { host, port } = target;
    const upstream = http.request({ host, port, path: req.url, method: req.method, agent });
    const fail = (elb, reason) => {
      finish(res, trace, { elb, reason, connectionError: trace.sent === undefined });
      upstream.destroy();
    };
    let timer = setTimeout(() => fail(504), limits.connect);
    // 데이터가 올 때마다 다시 센다.
    const waitForData = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fail(504), limits.idle);
    };
    const connected = () => {
      trace.sent = now();
      waitForData();
    };
    const abort = () => fail(502, '등록 취소 지연');
    target.inflight.add(abort);
    upstream.on('socket', (socket) => (socket.connecting ? socket.once('connect', connected) : connected()));
    upstream.on('error', () => fail(502, trace.sent === undefined ? '연결 거절' : '도중에 끊김'));
    upstream.on('close', () => {
      clearTimeout(timer);
      target.inflight.delete(abort);
    });
    upstream.on('response', (answer) => {
      trace.answered = now();
      waitForData();
      answer.on('data', waitForData);
      answer.on('error', () => fail(502, '도중에 끊김'));
      answer.on('end', () => finish(res, trace, { elb: answer.statusCode, target: answer.statusCode }));
    });
    upstream.end();
  };

  const server = http.createServer((req, res) => {
    const trace = { received: now() };
    const target = pick();
    if (!target) return finish(res, trace, { elb: 503, reason: emptyReason(targets) });
    return forward(req, res, target, trace);
  });

  const probe = (target) =>
    new Promise((resolve) => {
      const { host, port } = target;
      const req = http.get({ host, port, path: '/health', agent: false, timeout: check.timeout }, (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      });
      req.on('timeout', () => req.destroy());
      req.on('error', () => resolve(false));
    });

  const checkAll = () => targets.forEach(async (t) => recordCheck(t, await probe(t), check));
  const checking = setInterval(checkAll, check.interval);

  return {
    listen: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port))),
    // state를 주면 헬스 체크를 기다리지 않고 그 상태로 시작한다.
    register(address, state = 'initial') {
      const target = Object.assign(newTarget(address), { state });
      targets.push(target);
      return target;
    },
    // 새 요청을 멈추고 처리 중인 요청을 delay까지 기다린 뒤, 남은 요청은 502로 끝낸다.
    async deregister(target, delay) {
      target.state = 'draining';
      const until = now() + delay;
      while (target.inflight.size && now() < until) await new Promise((r) => setTimeout(r, 10));
      [...target.inflight].forEach((abort) => abort());
      targets.splice(targets.indexOf(target), 1);
    },
    close() {
      clearInterval(checking);
      agent.destroy();
      server.close();
      server.closeAllConnections();
    },
  };
};
