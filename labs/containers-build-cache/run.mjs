// 사용: node run.mjs order <회차> | size | push | cache | clean
// 패키지는 빌드할 때 npm에서 받는다. more/는 app/에 dayjs 하나를 더한 패키지 목록이다.
// 만드는 이미지의 이름은 모두 containers-build-cache로 시작한다.
import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { newBytes, readSteps, summarize } from './build-log.mjs';

const run = promisify(execFile);
const here = import.meta.dirname;
const work = process.env.WORK ?? '/tmp/containers-build-cache';
const context = join(work, 'context');
const image = 'containers-build-cache';
const MB = 1e6;

const build = async (file, ...options) => {
  const args = ['buildx', 'build', '--progress=rawjson', '--provenance=false',
    '-f', join(here, `Dockerfile.${file}`), '-t', `${image}:${file}`, ...options, context];
  const { stderr } = await run('docker', args, { timeout: 180_000, maxBuffer: 1 << 28 });
  return summarize(readSteps(stderr));
};

const resetContext = async (version) => {
  await rm(context, { recursive: true, force: true });
  await cp(join(here, 'app'), context, { recursive: true });
  await usePackages('app', version);
  await setNotice(`무료 배송 ${version}`);
};
// 회차마다 버전을 바꿔 앞 회차의 캐시를 쓰지 않게 한다. 한 회차 안에서는 같은 버전을 넘겨야 한 가지만 바뀐다.
const usePackages = async (dir, version) => {
  for (const name of ['package.json', 'package-lock.json']) {
    const text = await readFile(join(here, dir, name), 'utf8');
    await writeFile(join(context, name), text.replaceAll('"version": "1.0.0",\n  "private"', `"version": "${version}",\n  "private"`)
      .replace(/^(\{\n {2}"name": "order-server",\n {2}"version": ")1\.0\.0/, `$1${version}`));
  }
};
const setNotice = (text) => writeFile(join(context, 'src/notice.ts'), `export const notice = '${text}';\n`);
const touch = () => utimes(join(context, 'src/notice.ts'), new Date(), new Date());

const changes = (version) => [
  ['처음 빌드', async () => {}],
  ['바꾼 것 없음', async () => {}],
  ['수정 시각만', touch],
  ['문구 한 줄', () => setNotice(`무료 배송 ${version} 오늘만`)],
  ['패키지 추가', () => usePackages('more', version)],
];

const order = async (round) => {
  console.log('Dockerfile\t바꾼 것\t다시 한 단계');
  for (const file of ['before', 'order']) {
    const version = `1.${round}.${Date.now() % 1e6}`;
    await resetContext(version);
    for (const [name, change] of changes(version)) {
      await change();
      const { ran } = await build(file);
      console.log([file, name, ran.join('·') || '없음'].join('\t'));
    }
  }
};

const readBlob = async (dir, digest) => JSON.parse(await readFile(join(dir, 'blobs/sha256', digest.split(':')[1]), 'utf8'));

const listFiles = async (dir, digest) => {
  const { stdout } = await run('tar', ['-tzf', join(dir, 'blobs/sha256', digest.split(':')[1])], { maxBuffer: 1 << 28 });
  return stdout.split('\n');
};
const plainSize = async (dir, digest) => {
  const { stdout } = await run('sh', ['-c', 'gunzip -c < "$1" | wc -c', 'sh', join(dir, 'blobs/sha256', digest.split(':')[1])]);
  return Number(stdout);
};

const findManifest = async (dir, descriptor) => {
  const body = await readBlob(dir, descriptor.digest);
  return body.manifests ? findManifest(dir, body.manifests[0]) : body;
};

const exportImage = async (file, name, ...options) => {
  const dir = join(work, `oci-${name}`);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const tar = `${dir}.tar`;
  await build(file, ...options, '--output', `type=oci,dest=${tar}`);
  await run('tar', ['-xf', tar, '-C', dir]);
  await rm(tar);
  const index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8'));
  return { dir, ...(await findManifest(dir, index.manifests[0])) };
};

const describe = async ({ dir, layers }) => Promise.all(layers.map(async ({ digest, size }) => {
  const files = await listFiles(dir, digest);
  return { digest, size, plain: await plainSize(dir, digest), files: files.length, typescript: files.some((f) => f.includes('node_modules/typescript/lib/')) };
}));

const IMAGES = ['before', 'order', 'remove', 'stages'];
const size = async () => {
  await resetContext(`9.0.${Date.now() % 1e6}`);
  for (const file of IMAGES) {
    const layers = await describe(await exportImage(file, file));
    const sum = (key) => (layers.reduce((n, l) => n + l[key], 0) / MB).toFixed(1);
    console.log(`${file}\t압축 ${sum('size')}MB\t풀면 ${sum('plain')}MB\t레이어 ${layers.length}개`);
    layers.forEach((l) => console.log(`  ${(l.size / MB).toFixed(2)}\t${(l.plain / MB).toFixed(1)}\t파일 ${l.files}${l.typescript ? '\ttypescript 있음' : ''}`));
  }
};

const push = async () => {
  for (const file of ['before', 'order', 'stages']) {
    await resetContext(`8.0.${Date.now() % 1e6}`);
    const first = await exportImage(file, 'first');
    // --no-cache 빌드는 캐시의 기록까지 새것으로 바꾸므로 캐시를 쓰는 빌드를 먼저 한다.
    await setNotice('무료 배송 오늘만');
    const cached = await exportImage(file, 'cached');
    const fresh = await exportImage(file, 'fresh', '--no-cache');
    const show = (label, a, b) => console.log(`${file}\t${label}\t새 레이어 ${(newBytes(a.layers, b.layers) / MB).toFixed(3)}MB`);
    show('문구 한 줄, 캐시 있음', first, cached);
    show('문구 한 줄, 캐시 없음', first, fresh);
  }
};

const cache = async () => {
  await resetContext(`7.0.${Date.now() % 1e6}`);
  for (const mode of ['min', 'max']) {
    const dir = join(work, `cache-${mode}`);
    await rm(dir, { recursive: true, force: true });
    await build('stages', '--cache-to', `type=local,dest=${dir},mode=${mode}`);
    const index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8'));
    const found = await findManifest(dir, index.manifests[0]);
    const layers = found.layers.filter((l) => /tar/.test(l.mediaType));
    const described = await describe({ dir, layers });
    const total = described.reduce((n, l) => n + l.size, 0) / MB;
    console.log(`${mode}\t레이어 ${layers.length}개\t${total.toFixed(1)}MB\t개발용 패키지 ${described.some((l) => l.typescript) ? '있음' : '없음'}`);
  }
};

const clean = async () => {
  const { stdout } = await run('docker', ['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}', image]);
  const names = stdout.split('\n').filter(Boolean);
  if (names.length) await run('docker', ['image', 'rm', ...names]);
  for (const name of await readdir(work)) {
    if (/^(oci|cache|context|fetch)/.test(name)) await rm(join(work, name), { recursive: true, force: true });
  }
};

const commands = { order, size, push, cache, clean };
const [name, ...args] = process.argv.slice(2);
if (!commands[name]) throw new Error(`쓸 수 있는 명령: ${Object.keys(commands).join(', ')}`);
await commands[name](...args);
