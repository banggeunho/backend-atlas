import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readBooks } from './content.mjs';
import { chapterPage, indexPage } from './page.mjs';

const OUT = 'dist';
const books = readBooks('content');

rmSync(OUT, { recursive: true, force: true });
cpSync('src/client', join(OUT, 'assets'), { recursive: true });
writeFileSync(join(OUT, 'index.html'), indexPage(books));
for (const book of books) {
  mkdirSync(join(OUT, book.slug), { recursive: true });
  book.chapters.forEach((c) => writeFileSync(join(OUT, book.slug, `${c.slug}.html`), chapterPage(book, c)));
}
console.log(`${books.flatMap((b) => b.chapters).length}장 생성`);
