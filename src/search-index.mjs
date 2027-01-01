import { plain } from './text.mjs';
import { clock } from './videos.mjs';
import { termId } from './glossary.mjs';

export const chapterHint = (book, chapter) => chapter.symptom ?? book.outline.find((o) => o.slug === chapter.slug)?.topic ?? '';

const chapterWords = (chapter) => (chapter.concepts ?? chapter.terms).map((c) => c.term);

const chapterEntry = (book) => (chapter) => ({
  kind: '장',
  title: plain(chapter.title),
  about: plain(chapterHint(book, chapter)),
  href: `${book.slug}/${chapter.slug}.html`,
  words: plain([book.title, ...chapterWords(chapter)].join(' ')),
});

const videoEntry = (v) => ({ kind: '영상', title: v.title, about: clock(v.seconds), href: `videos/${v.id}.html`, words: v.figures.map((f) => f.label).join(' ') });

const techniqueEntry = (t) => ({ kind: '기법', title: t.name, about: plain(t.when), href: `techniques.html#${t.id}`, words: [t.original, ...t.keywords].join(' ') });

const termEntry = (e) => ({ kind: '용어', title: plain(e.term), about: plain(e.is), href: `glossary.html#${termId(e)}`, words: '' });

export const searchIndex = ({ books, videos, techniques, glossary }) => [
  ...books.flatMap((b) => b.chapters.map(chapterEntry(b))),
  ...videos.map(videoEntry),
  ...techniques.map(techniqueEntry),
  ...glossary.map(termEntry),
];
