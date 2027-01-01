import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fingerprint, stampAssets } from './assets.mjs';
import { bookPage } from './book-page.mjs';
import { readBooks, readGlossary, readShelves, readTechniques, readVideos } from './content.mjs';
import { indexPage } from './index-page.mjs';
import { drawPage, glossaryPage } from './page.mjs';
import { searchIndex } from './search-index.mjs';
import { techniquesPage } from './technique-page.mjs';
import { videoPage, videosPage } from './video-page.mjs';

const OUT = 'dist';
const books = readBooks('content');
const glossary = readGlossary('content');
const shelves = readShelves('content');
const techniques = readTechniques('content');
const videos = readVideos('videos');

const designFiles = readdirSync('src/client').filter((f) => /\.(css|mjs)$/.test(f)).sort().map((f) => join('src/client', f));
const imageFiles = books.flatMap((b) => b.images.map((f) => join('content', b.slug, 'images', f)));
const thumbFiles = videos.map((v) => join('videos/thumbs', `${v.id}.webp`));
const version = fingerprint([...designFiles, ...imageFiles, ...thumbFiles].map((f) => readFileSync(f)));
const writePage = (path, html) => writeFileSync(join(OUT, path), stampAssets(html, version));

rmSync(OUT, { recursive: true, force: true });
cpSync('src/client', join(OUT, 'assets'), { recursive: true });
writePage('index.html', indexPage(books, shelves, videos));
writePage('glossary.html', glossaryPage(glossary, books));
writePage('techniques.html', techniquesPage(techniques, { glossary, books }));
writeFileSync(join(OUT, 'search.json'), JSON.stringify(searchIndex({ books, videos, techniques: techniques.techniques, glossary })));
writePage('videos.html', videosPage(videos, { books, shelves }));
cpSync('videos/thumbs', join(OUT, 'videos/thumbs'), { recursive: true });
videos.forEach((v) => writePage(join('videos', `${v.id}.html`), videoPage(v, { videos, books })));
for (const book of books) {
  mkdirSync(join(OUT, book.slug), { recursive: true });
  if (book.images.length) cpSync(join('content', book.slug, 'images'), join(OUT, book.slug, 'images'), { recursive: true });
  writePage(join(book.slug, 'index.html'), bookPage(book, { videos, shelf: shelves.find((s) => s.id === book.shelf) }));
  book.chapters.forEach((c) => writePage(join(book.slug, `${c.slug}.html`), drawPage(book, c, { glossary, books, videos })));
}
console.log(`${books.flatMap((b) => b.chapters).length}장, 영상 ${videos.length}편 생성`);
