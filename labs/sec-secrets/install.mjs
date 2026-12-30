// 우리가 만든 패키지를 실제 npm으로 설치하고, 단계마다 가짜 토큰이 보이는지만 적게 한다. 바깥으로 보내는 것은 없다.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PROBE = `require('node:fs').appendFileSync(process.env.LAB_SEEN, process.env.LAB_PHASE + ':' + (process.env.DEPLOY_TOKEN ? '읽음' : '읽지 못함') + '\\n');`;
const put = (path, value) => writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));

const makePackage = (root) => {
  const dir = join(root, 'color-name');
  mkdirSync(dir);
  put(join(dir, 'package.json'), { name: 'lab-color-name', version: '1.0.1', main: 'index.js', scripts: { postinstall: 'node index.js' } });
  put(join(dir, 'index.js'), PROBE);
  execFileSync('npm', ['pack', '--silent', '--pack-destination', root], { cwd: dir, timeout: 60_000 });
  return join(root, 'lab-color-name-1.0.1.tgz');
};
const makeApp = (root, name) => {
  const dir = join(root, name);
  mkdirSync(dir);
  put(join(dir, 'package.json'), { name: 'lab-app', version: '1.0.0' });
  put(join(dir, 'use.cjs'), "require('lab-color-name');");
  put(join(dir, 'plain.cjs'), '// 받은 산출물만 올린다');
  return dir;
};

export const SETUPS = [
  ['토큰을 작업 전체에 둠', { everywhere: true }],
  ['설치 스크립트를 끔', { everywhere: true, noScripts: true }],
  ['토큰을 배포 단계에만 둠', {}],
  ['배포를 다른 작업으로 나눔', { split: true, noScripts: true }],
];
const runSetup = (root, tarball, index, { everywhere, noScripts, split }) => {
  const dir = makeApp(root, `app-${index}`);
  const seen = join(root, `seen-${index}`);
  put(seen, '');
  const env = (phase, token) => ({ PATH: process.env.PATH, HOME: root, LAB_SEEN: seen, LAB_PHASE: phase, ...(token ? { DEPLOY_TOKEN: 'fake' } : {}) });
  const run = (phase, token, command, args, cwd = dir) => execFileSync(command, args, { cwd, env: env(phase, token), timeout: 60_000, stdio: 'ignore' });
  run('install', everywhere, 'npm', ['install', tarball, '--offline', '--no-audit', '--no-fund', noScripts ? '--ignore-scripts' : '--ignore-scripts=false']);
  run('test', everywhere, 'node', ['use.cjs']);
  run('deploy', true, 'node', [split ? 'plain.cjs' : 'use.cjs'], split ? makeApp(root, `deploy-${index}`) : dir);
  const found = Object.fromEntries(readFileSync(seen, 'utf8').trim().split('\n').map((line) => line.split(':')));
  return ['install', 'test', 'deploy'].map((phase) => found[phase] ?? '실행되지 않음');
};
export const T1 = () => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-install-'));
  try {
    const tarball = makePackage(root);
    return SETUPS.map(([label, setup], index) => [label, ...runSetup(root, tarball, index, setup)]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};
