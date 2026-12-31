// unit.test.mjs가 자식 프로세스로 띄우는 작은 프로그램.
import { stopAt, tell } from './worker.mjs';

await stopAt('before-commit');
tell('done', 'ok');
process.disconnect?.();
