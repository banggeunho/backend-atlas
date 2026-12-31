// Terraform을 네트워크 없는 컨테이너에서 돌린다. 호스트에서 쓴다.
// 처음 한 번 labs/tf-common/mirror.sh로 프로바이더를 받아 둔다.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const IMAGE = 'hashicorp/terraform:1.17.3';
const MIRROR = fileURLToPath(new URL('./.mirror/', import.meta.url));
const VERSIONS = readFileSync(new URL('./versions.tf', import.meta.url), 'utf8');
const docker = (args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] });

// 폴더 하나가 실행하는 PC 한 대다. shared는 모두가 보는 저장소다.
export const startLab = (name, { lifetime = 120 } = {}) => {
  if (!/^node-pg-tf-[a-z0-9-]+$/.test(name)) throw new Error(`컨테이너 이름은 node-pg-tf-로 시작해야 함: ${name}`);
  if (!existsSync(MIRROR)) throw new Error('프로바이더가 없음: labs/tf-common/mirror.sh를 먼저 실행');
  const root = mkdtempSync(join(tmpdir(), 'tf-lab-'));
  docker(['run', '-d', '--rm', '--name', name, '--network', 'none', '--memory', '512m', '--memory-swap', '512m', '--pids-limit', '200', '--init',
    '-e', 'CHECKPOINT_DISABLE=1', '-e', 'TF_IN_AUTOMATION=1', '-e', 'TF_CLI_ARGS=-no-color', '-v', `${root}:/w`, '-v', `${MIRROR}:/usr/share/terraform/plugins:ro`, '--entrypoint', 'sleep', IMAGE, String(lifetime)]);
  const stop = () => {
    spawnSync('docker', ['rm', '-f', name], { timeout: 30_000 });
    rmSync(root, { recursive: true, force: true });
  };
  return { root, stop, desk: (folder) => openDesk(name, root, folder) };
};

const openDesk = (name, root, folder) => {
  const base = join(root, folder);
  const write = (files) => Object.entries(files).forEach(([path, text]) => {
    mkdirSync(dirname(join(base, path)), { recursive: true });
    writeFileSync(join(base, path), text);
  });
  const sh = (command, env = {}) => {
    const flags = Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
    const done = spawnSync('docker', ['exec', ...flags, '-w', `/w/${folder}`, name, 'sh', '-c', command], { encoding: 'utf8', timeout: 60_000 });
    return { code: done.status, out: done.stdout, err: done.stderr };
  };
  const must = (command, env) => {
    const done = sh(command, env);
    if (done.code !== 0) throw new Error(`${command}: ${done.err || done.out}`);
    return done.out;
  };
  const read = (path) => (existsSync(join(base, path)) ? readFileSync(join(base, path), 'utf8') : null);
  const init = () => must('terraform init -input=false');
  const plan = (options = '', env) => {
    must(`terraform plan -input=false -out=.plan ${options}`, env);
    return JSON.parse(must('terraform show -json .plan', env));
  };
  const apply = (env) => must('terraform apply -input=false .plan', env);
  write({ 'versions.tf': VERSIONS });
  return { base, write, sh, must, read, init, plan, apply, remove: (path) => rmSync(join(base, path), { recursive: true, force: true }), state: () => JSON.parse(must('terraform show -json')) };
};

const WORDS = { create: '만듦', update: '고침', delete: '지움', 'delete,create': '지우고 만듦', 'create,delete': '만들고 지움', 'no-op': '그대로', read: '읽음', forget: '잊음' };
export const wordsOf = (actions) => WORDS[actions.join(',')] ?? actions.join(',');
// 계획에서 바뀌는 것만 { 주소: 하는 일 }로 모은다
export const changesOf = (plan) => Object.fromEntries((plan.resource_changes ?? [])
  .filter(({ change }) => change.actions.join() !== 'no-op')
  .map(({ address, change }) => [address, wordsOf(change.actions)]));
