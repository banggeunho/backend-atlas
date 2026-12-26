import { readFileSync, readdirSync } from 'node:fs';

const LISTEN = '0A';

// LISTEN 소켓의 rx_queue는 accept를 기다리는 연결 수다. ss -ltn의 Recv-Q와 같은 값이다.
export const parseQueue = (table, port) => {
  const suffix = `:${port.toString(16).toUpperCase().padStart(4, '0')}`;
  const rows = table.trim().split('\n').slice(1).map((line) => line.trim().split(/\s+/));
  const row = rows.find((columns) => columns[1].endsWith(suffix) && columns[3] === LISTEN);
  return row ? parseInt(row[4].split(':')[1], 16) : null;
};

export const parseOverflows = (netstat) => {
  const [names, values] = netstat.split('\n').filter((line) => line.startsWith('TcpExt:')).map((line) => line.split(' '));
  return Number(values[names.indexOf('ListenOverflows')]);
};

export const waitingConnections = (port) => parseQueue(readFileSync('/proc/net/tcp', 'utf8'), port);
export const overflows = () => parseOverflows(readFileSync('/proc/net/netstat', 'utf8'));
export const openFiles = (pid) => readdirSync(`/proc/${pid}/fd`).length;
