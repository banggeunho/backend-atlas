// 값을 고르게 흩는 해시. 같은 값은 어디서 돌려도 같은 수가 된다.
import { createHash } from 'node:crypto';

export const hash = (value) => createHash('md5').update(String(value)).digest().readUInt32BE(0);
