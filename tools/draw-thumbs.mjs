// 영상 썸네일을 그린다. 여러 장을 한 화면에 그려 한 번에 찍고 잘라, 영상마다 브라우저를 켜지 않는다.
// 쓰기: node tools/draw-thumbs.mjs [영상 이름...]   이름이 없으면 모두 그린다. Chrome과 cwebp가 필요하다.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBooks, readVideos } from '../src/content.mjs';
import { drawThumbnail, SIZE, thumbnailSheet } from '../src/thumbnail.mjs';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = 'videos/thumbs';
const COLUMNS = 4;
const PER_SHEET = 40;

const books = new Map(readBooks('content').map((b) => [b.slug, b]));
const css = readFileSync('src/client/regions.css', 'utf8');
const wanted = process.argv.slice(2);
const videos = readVideos('videos').filter((v) => !wanted.length || wanted.includes(v.id));
const work = mkdtempSync(join(tmpdir(), 'thumbs-'));

const shoot = (sheet, html) => {
  const page = join(work, `${sheet}.html`);
  const image = join(work, `${sheet}.png`);
  writeFileSync(page, html);
  const height = SIZE.height * Math.ceil(PER_SHEET / COLUMNS);
  execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${join(work, 'profile')}`, '--virtual-time-budget=8000', `--window-size=${SIZE.width * COLUMNS},${height}`, `--screenshot=${image}`, `file://${page}`], { stdio: 'ignore' });
  return image;
};

const cut = (image, video, index) => {
  const x = (index % COLUMNS) * SIZE.width;
  const y = Math.floor(index / COLUMNS) * SIZE.height;
  execFileSync('cwebp', ['-quiet', '-q', '82', '-crop', x, y, SIZE.width, SIZE.height, image, '-o', join(OUT, `${video.id}.webp`)].map(String));
};

const drawSheet = (group, sheet) => {
  const image = shoot(sheet, thumbnailSheet(group.map((v) => drawThumbnail(v, books.get(v.chapter.split('/')[0]))), css));
  group.forEach((video, i) => cut(image, video, i));
};

mkdirSync(OUT, { recursive: true });
for (let at = 0; at < videos.length; at += PER_SHEET) drawSheet(videos.slice(at, at + PER_SHEET), at);
rmSync(work, { recursive: true, force: true, maxRetries: 5 });
console.log(`썸네일 ${videos.length}장`);
