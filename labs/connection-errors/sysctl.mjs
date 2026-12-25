import { readFileSync } from 'node:fs';
import { release } from 'node:os';

const read = (name) => readFileSync(`/proc/sys/net/ipv4/${name}`, 'utf8').trim();

const kernel = release().split('-')[0];

export const synSettings = () =>
  `Linux ${kernel}\ntcp_syn_retries=${read('tcp_syn_retries')}, tcp_syn_linear_timeouts=${read('tcp_syn_linear_timeouts')}`;
