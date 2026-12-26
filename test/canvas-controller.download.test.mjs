import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {downloadOwnedFile} from '../vendor/aiyou-canvas/aiyou/vendor/aiyouplus-canvas/public/download.js';
const MiB=1024*1024;

test('an owned export above 64 MiB is fetched in bounded ranges and yields the exact complete bytes',async t=>{
  const source=Buffer.alloc(65*MiB+257,0x5a);source.write('actual complete canvas export');source.write('the actual final bytes',source.length-22);
  const calls=[];
  const server=createServer((req,res)=>{
    assert.equal(req.url,'/aiyoucodex-dsh/canvas/file?path=fixture.mp4');calls.push({method:req.method,range:req.headers.range});
    res.setHeader('content-type','video/mp4');
    if(req.method==='HEAD'){res.setHeader('content-length',source.length);res.end();return;}
    const match=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');assert.ok(match);const start=Number(match[1]),end=Math.min(Number(match[2]),start+2*MiB-1,source.length-1);
    assert.ok(end-start+1<=2*MiB);res.writeHead(206,{'content-range':`bytes ${start}-${end}/${source.length}`,'content-length':end-start+1});res.end(source.subarray(start,end+1));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin=`http://127.0.0.1:${server.address().port}`,progress=[];
  const result=await downloadOwnedFile(origin+'/aiyoucodex-dsh/canvas/file?path=fixture.mp4',{origin,expectedBytes:source.length,onProgress:value=>progress.push(value)});
  assert.equal(result.bytes,source.length);assert.equal(result.blob.size,source.length);assert.equal(result.mimeType,'video/mp4');
  assert.equal(createHash('sha256').update(Buffer.from(await result.blob.arrayBuffer())).digest('hex'),createHash('sha256').update(source).digest('hex'));
  assert.equal(calls[0].method,'HEAD');assert.equal(calls.filter(row=>row.method==='GET').length,33);assert.equal(progress.at(-1).bytes,source.length);
});

test('truncated, changed or unbounded export responses never produce a complete download',async()=>{
  const origin='http://127.0.0.1:1234',url=origin+'/aiyoucodex-dsh/canvas/file?path=fixture.zip';
  for(const fixture of [
    {get:()=>new Response('abc',{status:200})},
    {get:()=>new Response('ab',{status:206,headers:{'content-range':'bytes 0-2/3'}})},
    {get:()=>new Response('abc',{status:206,headers:{'content-range':'bytes 1-3/3'}})},
    {get:()=>new Response('abc',{status:206,headers:{'content-range':'bytes 0-2/4'}})},
  ])await assert.rejects(downloadOwnedFile(url,{origin,fetchImpl:async(_url,options)=>options.method==='HEAD'?new Response(null,{headers:{'content-length':'3'}}):fixture.get()}));
  let requests=0;
  await assert.rejects(downloadOwnedFile(url,{origin,fetchImpl:async()=>{requests++;return new Response(null,{headers:{'content-length':String(513*MiB)}});}}),/上限/);
  assert.equal(requests,1,'Oversized exports fail before any partial GET');
});

test('a canceled export read stops without replaying export or returning a partial blob',async()=>{
  const origin='http://127.0.0.1:1234',abort=new AbortController(),calls=[];
  await assert.rejects(downloadOwnedFile(origin+'/aiyoucodex-dsh/canvas/file?path=fixture.zip',{origin,chunkBytes:2,signal:abort.signal,fetchImpl:async(_url,options)=>{calls.push(options.method||'GET');if(options.method==='HEAD')return new Response(null,{headers:{'content-length':'4'}});abort.abort();return new Response('ab',{status:206,headers:{'content-range':'bytes 0-1/4'}});}}),{name:'AbortError'});
  assert.deepEqual(calls,['HEAD','GET']);
});
