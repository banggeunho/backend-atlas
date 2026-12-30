// 잰 값(result.json)을 실험 표의 줄로 바꾼다
import { readFileSync } from 'node:fs';

const { peakMiB, fileBytes } = JSON.parse(readFileSync(new URL('./result.json', import.meta.url), 'utf8'));
const line = (label, peak) => [label, peak === null ? '서버가 죽음' : '거절함', peak === null ? '512MB를 넘음' : `${peak}MB`];
export const T2 = () => [line('파일의 크기만 봄', peakMiB.file), line('펼치면서 셈, 50MB까지', peakMiB.stream), line('펼치기 전에 가로와 세로를 봄', peakMiB.header)];
export { fileBytes };
