import { hashPassword } from './hash.mjs';

// --trace-event-categories로 실행해, 풀에 맡긴 시간과 풀이 실행한 시간이 기록에 어떻게 남는지 본다.
await Promise.all(Array.from({ length: 8 }, hashPassword));
