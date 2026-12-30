import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readBooks, readGlossary, readShelves, readTechniques } from './content.mjs';
import { indexPage } from './index-page.mjs';
import { chapterPage, glossaryPage } from './page.mjs';
import { techniquesPage } from './technique-page.mjs';

const OUT = 'dist';
const books = readBooks('content');
const glossary = readGlossary('content');

rmSync(OUT, { recursive: true, force: true });
cpSync('src/client', join(OUT, 'assets'), { recursive: true });
writeFileSync(join(OUT, 'index.html'), indexPage(books, readShelves('content')));
writeFileSync(join(OUT, 'glossary.html'), glossaryPage(glossary, books));
writeFileSync(join(OUT, 'techniques.html'), techniquesPage(readTechniques('content'), { glossary, books }));
for (const book of books) {
  mkdirSync(join(OUT, book.slug), { recursive: true });
  book.chapters.forEach((c) => writeFileSync(join(OUT, book.slug, `${c.slug}.html`), chapterPage(book, c, { glossary, books })));
}
console.log(`${books.flatMap((b) => b.chapters).length}장 생성`);
