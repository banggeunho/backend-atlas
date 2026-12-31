// 원고의 TypeScript를 실제 컴파일러로 옮겨 불러온다. 꾸러미를 찾을 수 있게 이 폴더 안에 잠깐 둔다.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const OPTIONS = {
  target: 'es2023', module: 'nodenext', strict: true, skipLibCheck: true, types: ['node'],
  experimentalDecorators: true, emitDecoratorMetadata: true, noEmitOnError: false,
};

// files: { '이름.ts': 코드 }. 형이 틀린 곳의 줄을 함께 준다.
export function compile(files, options = {}, type = 'module') {
  mkdirSync(join(here, '.build'), { recursive: true });
  const dir = mkdtempSync(join(here, '.build', 'x-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ type }));
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { ...OPTIONS, ...options, outDir: 'out' }, include: ['*.ts'] }));
  for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, name), source);
  const run = spawnSync(process.execPath, [join(here, 'node_modules/typescript/bin/tsc'), '-p', dir, '--pretty', 'false'], { cwd: dir, encoding: 'utf8', timeout: 60_000 });
  const errors = run.stdout.split('\n').filter((line) => line.includes('error TS'));
  return {
    errors,
    load: (name) => import(pathToFileURL(join(dir, 'out', name)).href),
    clean: () => rmSync(dir, { recursive: true, force: true }),
  };
}

// 한 코드 조각에 적힌 여러 파일을 '// 이름.ts' 줄에서 나눈다.
export function filesOf(source) {
  const parts = source.split(/^\/\/ (\S+\.ts)\n/m).slice(1);
  return Object.fromEntries(parts.flatMap((name, i) => (i % 2 ? [] : [[name, parts[i + 1]]])));
}
