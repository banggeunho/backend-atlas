import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { within } from './limit.mjs';

const FLAGS = { S: 'SYN', F: 'FIN', R: 'RST', P: 'PSH', '.': 'ACK' };
const LINE = /\.(\d+) > \S+\.(\d+): Flags \[([^\]]+)\].* length (\d+)/;

export const toPacket = (line, serverPort) => {
  const found = line.match(LINE);
  if (!found) return [];
  const [, from, to, flags, length] = found;
  const sent = Number(to) === serverPort;
  return [{
    sent,
    clientPort: Number(sent ? from : to),
    flags: [...flags].map((f) => FLAGS[f] ?? f).join('+'),
    length: Number(length),
  }];
};

// →는 보낸 것, ←는 받은 것이고, 데이터가 있으면 바이트 수를 붙인다.
export const format = ({ sent, flags, length }) =>
  `${sent ? '→' : '←'}${flags}${length ? `(${length}B)` : ''}`;

const assertComplete = (report, packets, mayBeEmpty) => {
  const dropped = Number(report.match(/(\d+) packets? dropped by kernel/)?.[1] ?? NaN);
  if (dropped !== 0) throw new Error(`캡처가 온전하지 않음: ${report.trim()}`);
  if (!mayBeEmpty && !packets.length) throw new Error('캡처한 패킷이 없음');
};

// 서버의 port로 오가는 TCP 패킷을 순서대로 모은다. runIn은 tcpdump를 다른 곳에서 실행할 때 앞에 붙이는 명령이다.
export const capture = async (port, { runIn = [], mayBeEmpty = false } = {}) => {
  const [command, ...args] = [...runIn, 'tcpdump'];
  const dump = spawn(command, [...args, '-n', '-l', '--immediate-mode', '-i', 'eth0', `tcp port ${port}`]);
  let output = '';
  let report = '';
  dump.stdout.on('data', (chunk) => { output += chunk; });
  dump.stderr.on('data', (chunk) => { report += chunk; });
  const packets = () => output.split('\n').flatMap((line) => toPacket(line, port));

  const listening = async () => {
    while (!report.includes('listening on')) {
      if (dump.exitCode !== null) throw new Error(`tcpdump 실행 실패: ${report.trim()}`);
      await sleep(10);
    }
  };
  await within(5000, 'tcpdump 시작', listening());

  const received = async (flag) => {
    while (!packets().some((p) => !p.sent && p.flags.includes(flag))) await sleep(10);
  };
  const stop = async () => {
    const closed = once(dump, 'close');
    dump.kill('SIGINT');
    await within(5000, 'tcpdump 종료', closed);
    assertComplete(report, packets(), mayBeEmpty);
    return packets();
  };
  return { received, stop };
};
