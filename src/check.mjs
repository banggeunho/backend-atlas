import { readBooks, readPrivateWords } from './content.mjs';
import { checkChapter, findPrivateWords } from './schema.mjs';
import { findLiteralTerms } from './terms.mjs';

const words = readPrivateWords('.private-words');
if (!words.length) console.warn('주의: .private-words가 없어 비공개 낱말 검사를 건너뜀');
const problems = readBooks('content').flatMap((book) =>
  book.chapters.flatMap((chapter) =>
    [...checkChapter(chapter, book), ...findPrivateWords(chapter.raw, words), ...findLiteralTerms(chapter.raw)].map((p) => `${book.slug}/${chapter.slug} ${p}`),
  ),
);

console.log(problems.length ? problems.join('\n') : '모든 장이 형식을 지킴');
process.exitCode = problems.length ? 1 : 0;
