import { fork } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { readPidsCurrent } from './tasks.mjs';

const COUNT = 4;
const MIB = 1024 * 1024;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const START = {
  '기다리는 작업': async () => pause(60_000).unref?.(),
  '워커 스레드': () => once(new Worker('./idle.mjs'), 'message'),
  '프로세스': () => once(fork('./idle.mjs'), 'message'),
};

const readAnon = async () => Number(/^anon (\d+)/m.exec(await readFile('/sys/fs/cgroup/memory.stat', 'utf8'))[1]);

const name = process.argv[2];
if (!Object.hasOwn(START, name)) throw new Error(`사용법: node models.mjs ${Object.keys(START).join('|')}`);
await pause(500);
const [memory, tasks] = [await readAnon(), await readPidsCurrent()];
const started = Array.from({ length: COUNT }, START[name]);
if (name !== '기다리는 작업') await Promise.all(started);
await pause(1_000);
console.log([name, `${Math.round((await readAnon() - memory) / MIB)}MiB`, `${await readPidsCurrent() - tasks}개`].join('\t'));
process.exit(0);
