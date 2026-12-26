// observe.sh가 들여다볼 부하를 만든다.
import { measure } from './bench.mjs';
import { oneOf, positiveInteger } from './settings.mjs';
import { STRATEGIES } from './strategies.mjs';

const strategy = oneOf('방법', process.argv[2], Object.keys(STRATEGIES));
const threads = positiveInteger('스레드', process.argv[3]);
await measure({ strategy, threads, ms: 15000 });
