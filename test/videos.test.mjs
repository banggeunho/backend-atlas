import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBooks, readVideos } from '../src/content.mjs';
import { checkVideos, clock, inBookOrder, videosOf } from '../src/videos.mjs';

const books = [
  { slug: 'kafka', chapters: [{ slug: '01-order' }, { slug: '02-lag' }] },
  { slug: 'redis', chapters: [{ slug: '01-cache' }] },
];
const figure = { value: '6시간', label: '기다린 시간', tone: 'bad' };
const video = (id, chapter, seconds = 60) => ({ id, title: '제목', seconds, chapter, figures: [figure, figure], scenes: [{ at: 0, lines: ['말'] }] });

test('형식을 지킨 영상에는 지적이 없다', () => assert.deepEqual(checkVideos([video('a', 'kafka/01-order')], books), []));

test('없는 장, 모자란 값, 없는 색, 차례가 어긋난 장면을 찾는다', () => {
  const broken = {
    ...video('b', 'kafka/09-none'),
    figures: [{ ...figure, tone: 'pink' }],
    scenes: [{ at: 20, lines: ['말'] }, { at: 10, lines: [] }],
  };
  assert.deepEqual(checkVideos([broken], books), [
    'b chapter: 없는 장 kafka/09-none',
    'b figures: 1개, 2~2개여야 함',
    'b figures[0].tone: 없는 색 pink',
    'b scenes[1].lines: 0개, 1~20개여야 함',
    'b scenes[1].at: 시각 10이 차례에 맞지 않음',
  ]);
});

test('한 장의 영상은 긴 것부터, 전체는 책의 차례로 놓는다', () => {
  const videos = [video('c', 'redis/01-cache'), video('short', 'kafka/02-lag', 40), video('long', 'kafka/02-lag', 200), video('a', 'kafka/01-order')];
  assert.deepEqual(videosOf(videos, 'kafka/02-lag').map((v) => v.id), ['long', 'short']);
  assert.deepEqual(inBookOrder(videos, books).map((v) => v.id), ['a', 'long', 'short', 'c']);
});

test('길이는 분과 초로 적는다', () => assert.deepEqual([0, 9.6, 199].map(clock), ['0:00', '0:09', '3:19']));

test('실제 영상은 모두 형식을 지킨다', () => assert.deepEqual(checkVideos(readVideos('videos'), readBooks('content')), []));
