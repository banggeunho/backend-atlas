// 원고에 실은 설정과 SQL을 그대로 실행하려고 코드 조각을 제목으로 꺼낸다.
import { readFileSync } from 'node:fs';

export const chapter = JSON.parse(readFileSync(new URL('../../content/postgresql/11-recovery.json', import.meta.url), 'utf8'));
export const blocks = chapter.sections.flatMap((x) => x.blocks);
export const code = (title) => blocks.find((x) => x.code?.title === title).code.source;
