// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume's file finding (shared/docfind.js): browsers' file: addresses, titles with Store apps'
// marks and media file names.
// Run with: node shared/test/docfind.js
'use strict';

const assert = require('assert');
const d = require('../docfind.js');

// Browsers showing a local file.
assert.strictEqual(d.fileUrlPath('file:///C:/Users/me/My%20Docs/a.pdf', 'win32'), 'C:\\Users\\me\\My Docs\\a.pdf');
assert.strictEqual(d.fileUrlPath('file:///C:/Users/me/My Docs/a.pdf', 'win32'), 'C:\\Users\\me\\My Docs\\a.pdf'); // Chrome shows spaces as they are
assert.strictEqual(d.fileUrlPath('C:/Users/me/a.pdf', 'win32'), 'C:\\Users\\me\\a.pdf'); // Edge, unedited
assert.strictEqual(d.fileUrlPath('file://server/share/a.pdf', 'win32'), '\\\\server\\share\\a.pdf');
assert.strictEqual(d.fileUrlPath('file:///Users/me/R%C3%A9sum%C3%A9.pdf', 'darwin'), '/Users/me/Résumé.pdf');
assert.strictEqual(d.fileUrlPath('file:///home/me/a.pdf', 'linux'), '/home/me/a.pdf');
assert.strictEqual(d.fileUrlPath('https://example.com/a.pdf', 'linux'), '');
assert.strictEqual(d.fileUrlPath('C:/x.pdf', 'linux'), '');
assert.strictEqual(d.fileUrlPath('', 'win32'), '');

// Joiners belong to the file name, unlike surrounding direction marks.
assert.deepStrictEqual(d.titleNames('\u200eA\u200cB\u200dC.pdf\u200e - Viewer'), ['A\u200cB\u200dC.pdf']);
// Titles.
assert.strictEqual(d.clean('\u200eIMG_0042.jpg\u200e - Photos'), 'IMG_0042.jpg - Photos');
assert.deepStrictEqual(d.titleNames('\u200eIMG_0042.jpg\u200e - Photos'), ['IMG_0042.jpg']);
assert.deepStrictEqual(d.titleNames('movie.2024.1080p.mkv - PotPlayer'), ['movie.2024.1080p.mkv']);
assert.deepStrictEqual(d.titleNames('PotPlayer - clip.mp4'), ['clip.mp4']);
assert.deepStrictEqual(d.titleNames('*notes.txt - Mousepad'), ['notes.txt']);
assert.deepStrictEqual(d.titleNames('google.com - Google Chrome'), []);
assert.deepStrictEqual(d.titleNames('VLC media player'), []);
assert.ok(d.MEDIA.test('a.PDF') && d.MEDIA.test('b.mkv') && d.MEDIA.test('c.heic') && !d.MEDIA.test('index.js'));

console.log('docfind: ok');
