import { Resolver } from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';

const TIMEOUT_MS = 2_000;
const [host, resolverIp] = process.argv.slice(2);
const print = (result) => { console.log(JSON.stringify(result)); process.exit(0); };

const resolve = async () => {
  const resolver = new Resolver({ timeout: TIMEOUT_MS, tries: 1 });
  resolver.setServers([resolverIp]);
  return (await resolver.resolve4(host))[0];
};

const ip = net.isIP(host) ? host : await resolve();
const request = http.get({ host: ip, headers: { host }, agent: false }, async (res) => {
  const body = (await res.toArray()).join('');
  print({ ip, ...JSON.parse(body) });
});
request.on('error', (error) => print({ ip, error: error.code }));
setTimeout(() => print({ ip, error: '시간 초과' }), TIMEOUT_MS);
