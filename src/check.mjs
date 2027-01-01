import { readBooks, readGlossary, readPrivateWords, readShelves, readTechniques, readVideos } from './content.mjs';
import { checkGlossary } from './glossary.mjs';
import { checkPage, checkRelated, findPrivateWords } from './schema.mjs';
import { checkShelves } from './shelves.mjs';
import { checkTechniques } from './techniques.mjs';
import { findLiteralTerms } from './terms.mjs';
import { checkVideos } from './videos.mjs';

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
const techniques = readTechniques('content');
const techniquesRaw = JSON.stringify(techniques);
// 찾기용 낱말에는 독자가 칠 법한 직역도 적으므로 용어 검사에서 뺀다.
const shownTechniques = JSON.stringify(techniques, (key, value) => (key === 'keywords' ? undefined : value));
const techniqueProblems = [...checkTechniques(techniques, books), ...findPrivateWords(techniquesRaw, words), ...findLiteralTerms(shownTechniques)];
const videos = readVideos('videos');
const shelves = readShelves('content');
const shelvesRaw = JSON.stringify(shelves);
const shelfProblems = [...checkShelves(shelves, books, videos), ...findPrivateWords(shelvesRaw, words), ...findLiteralTerms(shelvesRaw)];
const videosRaw = JSON.stringify(videos);
// 대본은 들리는 말을 그대로 적어야 하므로 용어 검사에서 뺀다.
const shownVideos = JSON.stringify(videos.map(({ title, figures }) => [title, figures]));
const videoProblems = [...checkVideos(videos, books), ...findPrivateWords(videosRaw, words), ...findLiteralTerms(shownVideos)];
const problems = [
  ...chapterProblems,
  ...checkRelated(books),
  ...glossaryProblems.map((p) => `용어 사전 ${p}`),
  ...techniqueProblems.map((p) => `기법 모음 ${p}`),
  ...shelfProblems.map((p) => `첫 화면 묶음 ${p}`),
  ...videoProblems.map((p) => `영상 ${p}`),
];

console.log(problems.length ? problems.join('\n') : '모든 장이 형식을 지킴');
process.exitCode = problems.length ? 1 : 0;
