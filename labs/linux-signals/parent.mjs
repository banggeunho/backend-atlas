import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { passOn } from './pass-on.mjs';
import { oneOf } from './settings.mjs';
import { finishOnTerm } from './shutdown.mjs';

const child = spawn(process.execPath, ['child.mjs'], { stdio: 'inherit' });
const cleanUp = oneOf('자식에게', process.argv[2], { leave: async () => {}, pass: () => passOn(child) });
const server = createServer().listen(3000);
finishOnTerm(server, 8_000, cleanUp);
