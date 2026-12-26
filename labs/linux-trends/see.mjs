import { readFileSync } from 'node:fs';
import { checkHidden, measure } from './runtimes.mjs';

const limit = readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
const measured = measure();
console.log(`memory.max\t${limit}`);
for (const [name, value] of Object.entries(measured)) console.log(`${name}\t${Math.round(value)}`);
if (process.argv[2] === 'hidden') checkHidden(limit, measured['Java 기본값']);
