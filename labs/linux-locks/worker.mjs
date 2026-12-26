import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { makeLines } from './events.mjs';
import { STRATEGIES } from './strategies.mjs';

const CHECK_EVERY = 100;
const [START, STOP] = [0, 1];
const { strategy, id, shared, control } = workerData;
const lines = makeLines();

const status = () => readFileSync('/proc/thread-self/status', 'utf8');
const switches = (kind) => Number(status().match(new RegExp(`^${kind}_ctxt_switches:\\s+(\\d+)`, 'm'))[1]);

const recorder = STRATEGIES[strategy](shared, { id, send: (batch) => parentPort.postMessage({ batch }) });

const runUntil = (stopped) => {
  let done = 0;
  while (!stopped()) {
    for (let i = 0; i < CHECK_EVERY; i += 1) recorder.record(lines[(done + i) % lines.length]);
    done += CHECK_EVERY;
  }
  recorder.finish();
  return done;
};

parentPort.postMessage({ ready: true });
Atomics.wait(control, START, 0);
const before = switches('voluntary');
const done = runUntil(() => Atomics.load(control, STOP) === 1);
parentPort.postMessage({ done, slept: switches('voluntary') - before, waits: recorder.waits?.() ?? 0 });
