// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume's live documents (shared/rzlive.js): only the shared file and what the app makes next to
// it while saving can be listed, read or written; a Word-style save lands on the original.
// Run with: node shared/test/rzlive.js (needs openssl for a test certificate; skipped without it)
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');
const { LiveShare, volumeOf, MAX_SIDECAR_BYTES } = require('../rzlive.js');

const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'rzlive-'));
try {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(SP, 'k.pem'), '-out', path.join(SP, 'c.pem'), '-days', '2', '-subj', '/CN=t'], { stdio: 'ignore' });
} catch (_) {
  console.log('rzlive: skipped (no openssl)');
  process.exit(0);
}
assert.strictEqual(volumeOf('/x/Q3: plan*.docx'), 'Q3 plan (ReZume)');
const dir = path.join(SP, 'docs');
fs.mkdirSync(dir);
fs.writeFileSync(path.join(dir, 'Report.docx'), 'v1');
fs.writeFileSync(path.join(dir, 'secret.txt'), 'no');
const opts = { key: fs.readFileSync(path.join(SP, 'k.pem')), cert: fs.readFileSync(path.join(SP, 'c.pem')) };

(async () => {
 const ls=new LiveShare({tls:()=>opts});
 const info=await ls.share(path.join(dir,'Report.docx'));
 const req=(method,p,body,headers={})=>new Promise((res,rej)=>{const r=https.request({host:'127.0.0.1',port:info.port,method,path:p,headers,ca:opts.cert,checkServerIdentity:()=>undefined},(x)=>{let d='';x.on('data',c=>d+=c);x.on('end',()=>res({code:x.statusCode,d}))});r.on('error',rej);r.end(body)});
 const base='/'+info.token+'/'+encodeURIComponent(info.volume);
 let r=await req('PROPFIND',base+'/',null,{depth:'1'}); assert.strictEqual(r.code,207); assert(r.d.includes('Report.docx')); assert(!r.d.includes('secret'));
 assert.strictEqual((await req('GET',base+'/secret.txt')).code,404);
 assert.strictEqual((await req('PUT',base+'/secret.txt','x')).code,403);
 assert.strictEqual((await req('GET','/'+'0'.repeat(32)+'/x/Report.docx')).code,404);
 assert.strictEqual((await req('PROPFIND','/'+info.token+'/',null,{depth:'0'})).code,207);
 // Word-like save
 assert.strictEqual((await req('PUT',base+'/~$Report.docx','lock')).code,201);
 assert.strictEqual((await req('PUT',base+'/~WRD0001.tmp','v2')).code,201);
 assert.strictEqual((await req('MOVE',base+'/Report.docx',null,{destination:base+'/~WRL0002.tmp'})).code,201);
 assert.strictEqual((await req('MOVE',base+'/~WRD0001.tmp',null,{destination:base+'/Report.docx'})).code,201);
 assert.strictEqual((await req('DELETE',base+'/~WRL0002.tmp')).code,204);
 assert.strictEqual((await req('DELETE',base+'/~$Report.docx')).code,204);
 assert.strictEqual(fs.readFileSync(path.join(dir,'Report.docx'),'utf8'),'v2');
 assert.deepStrictEqual(fs.readdirSync(dir).sort(),['Report.docx','secret.txt']);
 assert.strictEqual((await req('MOVE',base+'/Report.docx',null,{destination:base+'/secret.txt'})).code,403);
 r=await req('GET',base+'/Report.docx',null,{range:'bytes=1-'}); assert.strictEqual(r.code,206); assert.strictEqual(r.d,'2');
 assert.strictEqual((await req('PUT',base+'/.DS_Store','x')).code,201); assert(!fs.existsSync(path.join(dir,'.DS_Store')));
 // Normal atomic overwrite PUT and 0-byte PUT work via staging temp file
 assert.strictEqual((await req('PUT', base + '/Report.docx', 'v2-updated')).code, 204);
 assert.strictEqual(fs.readFileSync(path.join(dir, 'Report.docx'), 'utf8'), 'v2-updated');
 assert.strictEqual((await req('PUT', base + '/Report.docx', 'v2')).code, 204);
 assert.strictEqual((await req('PUT', base + '/empty.lock', '')).code, 201);
 assert.strictEqual(fs.readFileSync(path.join(dir, 'empty.lock'), 'utf8'), '');
 assert.strictEqual((await req('DELETE', base + '/empty.lock')).code, 204);

 // Aborted PUT to live document leaves original file bytes intact and cleans up staging temp file
 await new Promise((resolve) => {
  const r = https.request({ host: '127.0.0.1', port: info.port, method: 'PUT', path: base + '/Report.docx', headers: { 'Content-Length': 100000 }, ca: opts.cert, checkServerIdentity: () => undefined });
  r.on('error', () => resolve());
  r.write('partial-corrupt-bytes');
  setTimeout(() => { r.destroy(); resolve(); }, 30);
 });
 await new Promise((r) => setTimeout(r, 80));
 assert.strictEqual(fs.readFileSync(path.join(dir, 'Report.docx'), 'utf8'), 'v2', 'aborted PUT must not truncate original file');
 assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['Report.docx', 'secret.txt'], 'staging temp file cleaned up after aborted PUT');

 // Dangling symlink in s.dir pointing outside s.dir: PUT, COPY, and MOVE must return 403 and never create the target
 const outside = path.join(SP, 'outside');
 fs.mkdirSync(outside);
 const pwned = path.join(outside, 'pwned');
 fs.symlinkSync(pwned, path.join(dir, 'link'));
 assert.strictEqual((await req('PUT', base + '/link', 'escaped')).code, 403, 'PUT to dangling symlink must return 403');
 assert.strictEqual(fs.existsSync(pwned), false, 'PUT must not create dangling symlink target outside s.dir');
 assert.strictEqual((await req('COPY', base + '/Report.docx', null, { destination: base + '/link' })).code, 403, 'COPY to dangling symlink must return 403');
 assert.strictEqual(fs.existsSync(pwned), false, 'COPY must not create dangling symlink target outside s.dir');
 assert.strictEqual((await req('MOVE', base + '/Report.docx', null, { destination: base + '/link' })).code, 403, 'MOVE to dangling symlink must return 403');
 assert.strictEqual(fs.existsSync(pwned), false, 'MOVE must not create dangling symlink target outside s.dir');
 assert.strictEqual(fs.readFileSync(path.join(dir, 'Report.docx'), 'utf8'), 'v2', 'original file still intact after refused MOVE');
 // Even if a file already tracked in s.made is replaced by a dangling symlink, PUT and COPY must reject it
 assert.strictEqual((await req('PUT', base + '/tracked.tmp', 'ok')).code, 201);
 fs.unlinkSync(path.join(dir, 'tracked.tmp'));
 const pwned2 = path.join(outside, 'pwned2');
 fs.symlinkSync(pwned2, path.join(dir, 'tracked.tmp'));
 assert.strictEqual((await req('PUT', base + '/tracked.tmp', 'escaped2')).code, 403, 'PUT to tracked dangling symlink must return 403');
 assert.strictEqual(fs.existsSync(pwned2), false, 'PUT must not write through tracked dangling symlink');
 assert.strictEqual((await req('COPY', base + '/Report.docx', null, { destination: base + '/tracked.tmp' })).code, 403, 'COPY to tracked dangling symlink must return 403');
 assert.strictEqual(fs.existsSync(pwned2), false, 'COPY must not write through tracked dangling symlink');
 fs.unlinkSync(path.join(dir, 'link'));
 fs.unlinkSync(path.join(dir, 'tracked.tmp'));

 // Oversized SIDECAR PUT returns 413 (both with Content-Length and chunked)
 const over = Buffer.alloc(MAX_SIDECAR_BYTES + 1, 0x41);
 assert.strictEqual((await req('PUT', base + '/.DS_Store', over)).code, 413, 'oversized sidecar with Content-Length returns 413');
 const chunkedCode = await new Promise((resolve, reject) => {
  const r = https.request({ host: '127.0.0.1', port: info.port, method: 'PUT', path: base + '/._Report.docx', headers: { 'Transfer-Encoding': 'chunked' }, ca: opts.cert, checkServerIdentity: () => undefined }, (x) => {
   x.resume();
   x.on('end', () => resolve(x.statusCode));
  });
  let settled = false;
  r.on('error', (e) => { if (!settled) reject(e); });
  r.on('response', () => { settled = true; });
  const chunk = Buffer.alloc(256 * 1024, 0x42);
  for (let i = 0; i < 5; i++) r.write(chunk);
  r.end();
 });
 assert.strictEqual(chunkedCode, 413, 'oversized chunked sidecar returns 413');
 assert.strictEqual((await req('GET', base + '/.DS_Store')).d, 'x', 'previous valid sidecar preserved after 413');

 // LiveShare.mount() rejects loopback, unspecified, and link-local IPv4 by default
 let mounterCalls = 0;
 const fakeMounter = {
  mount: async () => { mounterCalls++; return path.join(SP, 'mnt'); },
  unmount: async () => {},
  unmountSync: () => {},
 };
 const strictClient = new LiveShare({ tls: () => opts, mounter: fakeMounter });
 for (const badHosts of [['127.0.0.1'], ['127.0.1.1'], ['0.0.0.0'], ['169.254.169.254']]) {
  await assert.rejects(() => strictClient.mount({ ...info, hosts: badHosts }), /could not be reached/, 'mount rejects ' + badHosts[0]);
 }
 assert.strictEqual(mounterCalls, 0, 'mounter not called for rejected hosts');
 strictClient.stop();

 // With allowLoopback: true (tests only), 127.0.0.1 is allowed while 0.0.0.0 and 169.254.x.x remain rejected
 const testClient = new LiveShare({ tls: () => opts, mounter: fakeMounter, allowLoopback: true });
 for (const badHosts of [['0.0.0.0'], ['169.254.169.254']]) {
  await assert.rejects(() => testClient.mount({ ...info, hosts: badHosts }), /could not be reached/, 'allowLoopback still rejects ' + badHosts[0]);
 }
 const mountedPath = await testClient.mount({ ...info, hosts: ['127.0.0.1'] });
 assert.strictEqual(mountedPath, path.join(SP, 'mnt', 'Report.docx'));
 assert.strictEqual(mounterCalls, 1);
 testClient.stop();

 ls.stop();
 fs.rmSync(SP, { recursive: true, force: true });
 console.log('rzlive ok');
})().catch(e=>{console.error(e);process.exit(1)});
