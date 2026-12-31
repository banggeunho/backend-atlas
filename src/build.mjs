import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fingerprint, stampAssets } from './assets.mjs';
import { readBooks, readGlossary, readShelves, readTechniques } from './content.mjs';
import { indexPage } from './index-page.mjs';
import { drawPage, glossaryPage } from './page.mjs';
import { techniquesPage } from './technique-page.mjs';

const OUT = 'dist';
const books = readBooks('content');
const glossary = readGlossary('content');

const designFiles = readdirSync('src/client').filter((f) => /\.(css|mjs)$/.test(f)).sort().map((f) => join('src/client', f));
const imageFiles = books.flatMap((b) => b.images.map((f) => join('content', b.slug, 'images', f)));
const version = fingerprint([...designFiles, ...imageFiles].map((f) => readFileSync(f)));
const writePage = (path, html) => writeFileSync(join(OUT, path), stampAssets(html, version));

rmSync(OUT, { recursive: true, force: true });
cpSync('src/client', join(OUT, 'assets'), { recursive: true });
writePage('index.html', indexPage(books, readShelves('content')));
writePage('glossary.html', glossaryPage(glossary, books));
writePage('techniques.html', techniquesPage(readTechniques('content'), { glossary, books }));
for (const book of books) {
  mkdirSync(join(OUT, book.slug), { recursive: true });
  if (book.images.length) cpSync(join('content', book.slug, 'images'), join(OUT, book.slug, 'images'), { recursive: true });
  book.chapters.forEach((c) => writePage(join(book.slug, `${c.slug}.html`), drawPage(book, c, { glossary, books })));
}
console.log(`${books.flatMap((b) => b.chapters).length}장 생성`);
