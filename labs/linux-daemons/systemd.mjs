// systemctl과 journalctl을 부르고 결과를 읽는다. systemd가 PID 1인 컨테이너 안에서 쓴다.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const LIMIT_MS = 30_000;

export const run = (command, args, { check = true } = {}) => {
  const done = spawnSync(command, args, { encoding: 'utf8', timeout: LIMIT_MS });
  if (done.error) throw done.error;
  if (check && done.status !== 0) throw new Error(`${command} ${args.join(' ')}: ${done.stderr.trim()}`);
  return done;
};

export const unitText = (sections) =>
  Object.entries(sections)
    .map(([name, lines]) => `[${name}]\n${lines.join('\n')}\n`)
    .join('\n');

export const writeUnit = (name, sections, folder = '/run/systemd/system') =>
  writeFileSync(`${folder}/${name}`, unitText(sections));

export const reload = () => run('systemctl', ['daemon-reload']);

export const parseShow = (text) =>
  Object.fromEntries(text.trim().split('\n').map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));

export const show = (unit, ...names) => parseShow(run('systemctl', ['show', unit, '-p', names.join(',')]).stdout);

export const parseJournal = (text) =>
  text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .map((entry) => ({ at: Number(entry.__MONOTONIC_TIMESTAMP) / 1e6, id: entry.MESSAGE_ID, text: entry.MESSAGE }));

export const journal = (unit) => {
  run('journalctl', ['--sync']);
  return parseJournal(run('journalctl', ['-b', '-u', unit, '-o', 'json', '--no-pager']).stdout);
};
