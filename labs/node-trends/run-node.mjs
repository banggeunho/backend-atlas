import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const makeFolder = (files, links = {}) => {
  const folder = mkdtempSync(join(tmpdir(), 'trends-'));
  Object.entries(files).forEach(([name, source]) => {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), source);
  });
  Object.entries(links).forEach(([name, target]) => symlinkSync(target, join(folder, name)));
  return folder;
};

// 오류 이름은 코드가 있으면 코드로, 없으면 첫 오류 줄로 읽는다.
export const readError = (stderr) => {
  const code = stderr.match(/code: '([A-Z_]+)'/) ?? stderr.match(/\[([A-Z_]{6,})\]/);
  if (code) return code[1];
  return stderr.split('\n').find((line) => /^\w*Error/.test(line)) ?? stderr.trim();
};

export const runNode = (folder, args, env = {}) => {
  const { status, signal, error, stdout, stderr } = spawnSync(process.execPath, args, {
    cwd: folder,
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, ...env },
  });
  if (error || signal) throw new Error(`끝나지 않음: ${args.join(' ')} ${error?.message ?? signal}`);
  return { ok: status === 0, output: stdout.trim(), error: status === 0 ? null : readError(stderr) };
};
