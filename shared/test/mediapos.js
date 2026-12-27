// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node shared/test/mediapos.js
'use strict';

const assert = require('assert');
const { atTime, isVideo } = require('../mediapos.js');

const watchUrl = 'https://www.youtube.com/watch?v=abc';
for (const seconds of [0, 2, null, false, '']) {
  assert.strictEqual(atTime(watchUrl, seconds), 'https://www.youtube.com/watch?v=abc', `atTime with ${JSON.stringify(seconds)}`);
}

const timestampCases = [
  [watchUrl + '&t=45s', 0, watchUrl],
  [watchUrl + '&t=45s', null, watchUrl + '&t=45s'],
  [watchUrl, 3, 'https://www.youtube.com/watch?v=abc&t=3s'],
  [watchUrl, 10, 'https://www.youtube.com/watch?v=abc&t=10s'],
  [watchUrl, 10.5, 'https://www.youtube.com/watch?v=abc&t=10.5s'],
  ['https://youtube.com/watch?v=abc&t=1', 10, 'https://youtube.com/watch?v=abc&t=10s'],
  ['https://m.youtube.com/watch?v=abc', 10, 'https://m.youtube.com/watch?v=abc&t=10s'],
  ['https://youtu.be/abc', 10, 'https://youtu.be/abc?t=10s'],
  ['https://www.youtube.com/shorts/abc', 10, 'https://www.youtube.com/shorts/abc?t=10s'],
  ['https://youtube.com/live/xyz', 10, 'https://youtube.com/live/xyz?t=10s'],
  ['https://YouTube.com/watch?v=AbC', 10, 'https://youtube.com/watch?v=AbC&t=10s'],
  ['https://youtube.com/watch', 10, 'https://youtube.com/watch?t=10s'],
  ['http://youtube.com/watch?v=1', 10, 'http://youtube.com/watch?v=1&t=10s'],
  ['https://youtube.com/watchfoo', 10, 'https://youtube.com/watchfoo'],
  ['https://youtube.com/channel/abc', 10, 'https://youtube.com/channel/abc'],
  ['https://music.youtube.com/watch?v=abc', 10, 'https://music.youtube.com/watch?v=abc'],
  ['https://www.vimeo.com/123456', 10, 'https://www.vimeo.com/123456#t=10s'],
  ['https://vimeo.com/123?x=1#old', 10, 'https://vimeo.com/123?x=1#t=10s'],
  ['https://vimeo.com/123/abc', 10, 'https://vimeo.com/123/abc#t=10s'],
  ['https://vimeo.com/channels/staff', 10, 'https://vimeo.com/channels/staff'],
  ['https://www.twitch.tv/videos/99', 10, 'https://www.twitch.tv/videos/99?t=0h0m10s'],
  ['https://www.twitch.tv/videos/99', 3661, 'https://www.twitch.tv/videos/99?t=1h1m1s'],
  ['https://www.twitch.tv/videos/99', 3661.5, 'https://www.twitch.tv/videos/99?t=1h1m1.5s'],
  ['https://twitch.tv/shroud', 10, 'https://twitch.tv/shroud'],
  ['https://www.dailymotion.com/video/x1', 10, 'https://www.dailymotion.com/video/x1?start=10'],
  ['https://www.dailymotion.com/video/x1', 10.5, 'https://www.dailymotion.com/video/x1?start=10.5'],
  ['https://cdn.example/a.mp4?x=1', 10, 'https://cdn.example/a.mp4?x=1#t=10'],
  ['https://cdn.example/a.MP4', 10, 'https://cdn.example/a.MP4#t=10'],
  ['https://cdn.example/a.webm', 10, 'https://cdn.example/a.webm#t=10'],
  ['https://cdn.example/dir/clip.webm', 10, 'https://cdn.example/dir/clip.webm#t=10'],
  ['https://cdn.example/a.mov', 4, 'https://cdn.example/a.mov#t=4'],
  ['https://cdn.example/a.ogv', 4, 'https://cdn.example/a.ogv#t=4'],
  ['https://cdn.example/a.mkv', 4, 'https://cdn.example/a.mkv#t=4'],
  ['https://cdn.example/a.m4v', 4, 'https://cdn.example/a.m4v#t=4'],
  ['https://cdn.example/a.mp3', 10, 'https://cdn.example/a.mp3'],
  ['file:///tmp/a.mp4', 10, 'file:///tmp/a.mp4#t=10'],
  ['not a url', 10, 'not a url'],
  ['https://example.com/page', 10, 'https://example.com/page'],
];

for (const [url, seconds, expected] of timestampCases) {
  assert.strictEqual(atTime(url, seconds), expected, `atTime(${url}, ${seconds})`);
}

const videoUrls = [
  'https://www.youtube.com/watch?v=abc',
  'https://m.youtube.com/watch?v=abc',
  'https://youtu.be/abc',
  'https://www.youtube.com/shorts/abc',
  'https://youtube.com/live/xyz',
  'https://youtube.com/watch',
  'https://youtube.com/watchfoo',
  'http://youtube.com/watch?v=1',
  'https://www.vimeo.com/123',
  'https://vimeo.com/123/abc',
  'https://www.twitch.tv/videos/99',
  'https://www.dailymotion.com/video/x1',
  'https://cdn.example/a.mp4',
  'https://cdn.example/a.MP4?x=1',
  'https://cdn.example/dir/clip.webm',
  'https://cdn.example/a.mkv',
  'https://cdn.example/a.mov',
  'https://cdn.example/a.ogv',
  'https://cdn.example/a.m4v',
  'file:///tmp/a.mp4',
];

for (const url of videoUrls) {
  assert.strictEqual(isVideo(url), true, `isVideo(${url})`);
}

const otherUrls = [
  'https://youtube.com/channel/abc',
  'https://music.youtube.com/watch?v=abc',
  'https://vimeo.com/channels/staff',
  'https://twitch.tv/shroud',
  'https://youtube.com/shorts',
  'https://youtube.com/live',
  'https://dailymotion.com/video',
  'https://twitch.tv/videos',
  'https://cdn.example/a.mp3',
  'https://cdn.example/a.mp4.bak',
  'https://example.com/page',
  'not a url',
  '/a.mp4',
  '',
  null,
];

for (const url of otherUrls) {
  assert.strictEqual(isVideo(url), false, `isVideo(${JSON.stringify(url)})`);
}

console.log('mediapos: ok');
