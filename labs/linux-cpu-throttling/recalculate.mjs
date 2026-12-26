// 조회 없이 재계산만 보낸다. 사용법: node recalculate.mjs <서버> <초>
import { RECALCULATE_EVERY_MS, sendEvery } from './load.mjs';
import { createGet, waitReady } from './request.mjs';
import { positiveInteger } from './settings.mjs';

const [host, seconds] = process.argv.slice(2);
const get = createGet(host);
await waitReady(get);
await sendEvery(get, '/recalculate', RECALCULATE_EVERY_MS, positiveInteger('초', seconds));
