import net from 'node:net';

const [listenIp, listenPort, targetIp, targetPort] = process.argv.slice(2);

// 받은 TCP 연결마다 다음 주소로 새 연결을 맺어 그대로 잇는다.
net.createServer((inbound) => {
  const outbound = net.connect(Number(targetPort), targetIp);
  const close = () => { inbound.destroy(); outbound.destroy(); };
  inbound.on('error', close).pipe(outbound);
  outbound.on('error', close).pipe(inbound);
}).listen(Number(listenPort), listenIp, () => console.log('ready'));
