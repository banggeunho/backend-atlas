import { execFileSync } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

export const SERVER = '10.91.1.2';
export const ROUTER = '10.91.2.1';

export const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' });
export const ready = () => writeFileSync('/tmp/ready', '');

// 묶음(GSO) 단위로 손실을 적용하면 여러 세그먼트가 한꺼번에 사라져
// 손실 사건의 수와 분포가 달라진다. 묶음당 세그먼트를 하나로 제한한다.
const oneSegment = (dev) => run('ip', 'link', 'set', 'dev', dev, 'gso_max_segs', '1');

// Docker가 정한 주소와 별개로 실험용 주소를 붙이고, 상대 쪽은 router를 거치게 한다.
export const join = (address, other, via, options = []) => {
  oneSegment('eth0');
  run('ip', 'addr', 'replace', `${address}/24`, 'dev', 'eth0');
  run('ip', 'route', 'replace', `${other}/24`, 'via', via, 'src', address, ...options);
};

const nearDevice = async () => {
  for (let i = 0; i < 30; i++) {
    const found = await lookup('server').catch(() => null);
    if (found) return run('ip', 'route', 'get', found.address).match(/dev (\S+)/)[1];
    await sleep(200);
  }
  throw new Error('server의 주소를 찾지 못함');
};

export const joinAsRouter = async () => {
  const near = await nearDevice();
  const far = near === 'eth0' ? 'eth1' : 'eth0';
  run('ip', 'addr', 'replace', '10.91.1.1/24', 'dev', near);
  run('ip', 'addr', 'replace', `${ROUTER}/24`, 'dev', far);
  oneSegment(near);
  oneSegment(far);
  return { near, far };
};

export const shape = (dev, { delay = 0, loss = 0, rate = 0 }) => {
  const options = [
    'limit', '20000', 'delay', `${delay}ms`,
    ...(Number(loss) ? ['loss', `${loss}%`] : []),
    ...(Number(rate) ? ['rate', `${rate}mbit`] : []),
  ];
  run('tc', 'qdisc', 'replace', 'dev', dev, 'root', 'netem', ...options);
};

export const stats = (dev) => run('tc', '-s', 'qdisc', 'show', 'dev', dev);

// 좁은 구간을 흉내 낸다. icmp가 drop이면 "너무 크다"는 알림도 보내지 않는다.
export const narrow = (dev, { mtu, icmp, clamp }) => {
  run('ip', 'link', 'set', 'dev', dev, 'mtu', mtu);
  run('iptables', '-F', 'OUTPUT');
  run('iptables', '-t', 'mangle', '-F', 'FORWARD');
  if (icmp === 'drop') run('iptables', '-A', 'OUTPUT', '-p', 'icmp', '-j', 'DROP');
  if (clamp !== 'on') return;
  const syn = ['-p', 'tcp', '--tcp-flags', 'SYN,RST', 'SYN'];
  run('iptables', '-t', 'mangle', '-A', 'FORWARD', ...syn, '-j', 'TCPMSS', '--clamp-mss-to-pmtu');
};
