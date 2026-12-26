import { readBooks, readGlossary, readPrivateWords } from './content.mjs';
import { checkGlossary } from './glossary.mjs';
import { checkPage, checkRelated, findPrivateWords } from './schema.mjs';
import { findLiteralTerms } from './terms.mjs';

const words = readPrivateWords('.private-words');
if (!words.length) console.warn('주의: .private-words가 없어 비공개 낱말 검사를 건너뜀');
const books = readBooks('content');
const glossary = readGlossary('content');
const glossaryRaw = JSON.stringify(glossary);
const chapterProblems = books.flatMap((book) =>
  book.chapters.flatMap((chapter) =>
    [...checkPage(chapter, book), ...findPrivateWords(chapter.raw, words), ...findLiteralTerms(chapter.raw)].map((p) => `${book.slug}/${chapter.slug} ${p}`),
  ),
);
const glossaryProblems = [...checkGlossary(glossary, books), ...findPrivateWords(glossaryRaw, words), ...findLiteralTerms(glossaryRaw)];
const problems = [...chapterProblems, ...checkRelated(books), ...glossaryProblems.map((p) => `용어 사전 ${p}`)];

console.log(problems.length ? problems.join('\n') : '모든 장이 형식을 지킴');
process.exitCode = problems.length ? 1 : 0;
