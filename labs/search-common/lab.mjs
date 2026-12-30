// OpenSearch 하나를 띄우고, 끝나면 지운다. 호스트의 127.0.0.1에만 연다.
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const IMAGE = 'node-search-lab:3.10.1';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 300_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const waitReady = async (url, id) => {
  const until = Date.now() + 90_000;
  while (Date.now() < until) {
    const ok = await fetch(`${url}/_cluster/health?wait_for_status=yellow&timeout=1s`).then((res) => res.ok, () => false);
    if (ok) return;
    await sleep(300);
  }
  throw new Error(`OpenSearch가 뜨지 않음: ${docker('logs', '--tail', '20', id)}`);
};

export const startSearch = async ({ name = 'node-search-lab', memory = 512, lifetime = 420 } = {}) => {
  const id = docker('run', '-d', '--rm', '--name', `${name}-${process.pid}`, '--memory', `${memory}m`, '--memory-swap', `${memory}m`, '--cpus', '2',
    '--pids-limit', '400', '-p', '127.0.0.1::9200', IMAGE, 'timeout', String(lifetime), '/opt/search/bin/opensearch');
  const url = `http://${docker('port', id, '9200/tcp').split('\n')[0]}`;
  const stop = () => { try { docker('rm', '-f', '-v', id); } catch { /* 이미 없는 컨테이너 */ } };
  try { await waitReady(url, id); } catch (error) { stop(); throw error; }

  // 상태 코드까지 돌려준다. 거절도 실험의 결과라 오류로 던지지 않는다.
  const raw = async (method, path, body) => {
    const text = typeof body === 'string';
    const res = await fetch(`${url}/${path}`, { method, headers: { 'content-type': text ? 'application/x-ndjson' : 'application/json' }, body: text ? body : body && JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const call = async (...args) => {
    const { status, body } = await raw(...args);
    if (status >= 300) throw new Error(`${args[0]} ${args[1]} ${status} ${JSON.stringify(body).slice(0, 400)}`);
    return body;
  };
  return {
    url, raw, call, stop,
    create: (index, { settings = {}, properties }) => call('PUT', index, { settings: { number_of_shards: 1, number_of_replicas: 0, ...settings }, mappings: { properties } }),
    drop: (index) => raw('DELETE', index),
    load: async (index, docs, { size = 1000 } = {}) => {
      for (let at = 0; at < docs.length; at += size) {
        const lines = docs.slice(at, at + size).flatMap(({ id: _id, ...doc }) => [JSON.stringify({ index: { _index: index, _id } }), JSON.stringify(doc)]);
        const { errors } = await call('POST', '_bulk', `${lines.join('\n')}\n`);
        if (errors) throw new Error('묶음 요청에 실패한 항목이 있음');
      }
      await call('POST', `${index}/_refresh`);
    },
    ids: async (index, body) => (await call('POST', `${index}/_search`, { size: 20, ...body })).hits.hits.map((hit) => hit._id),
    words: async (index, analyzer, text) => (await call('POST', `${index}/_analyze`, { analyzer, text })).tokens.map(({ token }) => token),
    memoryMiB: () => docker('stats', '--no-stream', '--format', '{{.MemUsage}}', id),
  };
};
