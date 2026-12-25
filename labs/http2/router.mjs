// 요청 쪽과 서버 쪽 네트워크를 잇는 라우터. 요청 쪽으로 나가는 길에만 지연과 손실을 넣는다.
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { networkInterfaces } from 'node:os';

const run = (command) => {
  const [file, ...args] = command.split(' ');
  return execFileSync(file, args, { encoding: 'utf8' });
};

const deviceOf = (address) => Object.entries(networkInterfaces())
  .find(([, list]) => list.some((item) => item.address === address))[0];

const near = deviceOf(process.env.NEAR);
const far = deviceOf(process.env.FAR);

// TCP가 여러 세그먼트를 묶어 넘기면 netem이 묶음째 버린다. 묶음을 1개로 제한한다.
for (const dev of [near, far]) run(`ip link set dev ${dev} gso_max_segs 1`);

const setNetwork = ({ delay, loss }) => {
  const lossOption = Number(loss) ? ` loss ${loss}%` : '';
  run(`tc qdisc replace dev ${near} root netem limit 100000 delay ${delay}ms${lossOption}`);
};

const packets = () => run(`tc -s qdisc show dev ${near}`).match(/(\d+) pkt \(dropped (\d+)/).slice(1).join(' ');

// 표시가 든 패킷을 한 번만 버린다. 재전송한 패킷은 통과한다.
const dropOnce = () => {
  run('iptables -F FORWARD');
  run('iptables -A FORWARD -p tcp -m string --string DROP-THIS-PACKET --algo bm -m limit --limit 1/hour --limit-burst 1 -j DROP');
};

const droppedOnce = () => run('iptables -L FORWARD -v -x -n').split('\n')[2].trim().split(/\s+/)[0];

const ACTIONS = { '/net': setNetwork, '/packets': packets, '/drop-once': dropOnce, '/dropped': droppedOnce };

http.createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://lab');
  const result = ACTIONS[pathname]?.(Object.fromEntries(searchParams));
  res.end(String(result ?? 'ok'));
}).listen(8080);
