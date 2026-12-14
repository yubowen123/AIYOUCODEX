import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { modelState, translateText } from '../lib/screenshot-translation.mjs';

test('missing offline translator does not auto-download or echo private OCR text', async t => {
  const home = await mkdtemp(path.join(tmpdir(),'aiyou-ocr-'));
  t.after(() => rm(home,{recursive:true,force:true}));
  const script = fileURLToPath(new URL('../scripts/screenshot-translate.mjs',import.meta.url));
  const run = args => {
    const p = spawnSync(process.execPath,[script,...args],{
      env:{...process.env,HOME:home,USERPROFILE:home},encoding:'utf8',input:'fixture-123-private'
    });
    assert.equal(p.status,0,p.stderr);
    assert.doesNotMatch(p.stdout+p.stderr,/fixture-123-private/);
    return JSON.parse(p.stdout);
  };
  assert.equal(run(['--status']).state,'missing');
  assert.match(run(['--target','auto']).error,/安装/);
  assert.equal(run(['--target','zh','--install']).ok,false);
  assert.deepEqual(await readdir(home),[]);
});

test('reject empty, invalid and oversized selections without starting an inference process', async () => {
  for (const [text,target] of [['','en'],['1234','zh'],['Example','xx'],['a'.repeat(6001),'zh']]) {
    assert.equal((await translateText(text,target)).ok,false);
  }
});

test('opt-in local OPUS runtime preserves line breaks and switches direction', {
  skip:process.env.AIYOU_TEST_LOCAL_TRANSLATOR!=='1' && 'Needs locally installed models'
},async () => {
  assert.equal((await modelState()).state,'ready');
  const zh = await translateText('Please save the file.\n12345\nhttps://example.org','auto');
  assert.equal(zh.target,'zh');
  assert.match(zh.text,/文件.*\n12345\nhttps:\/\/example.org/u);
  assert.doesNotMatch(zh.text,/▁/);
  const en = await translateText('明天上午十点开会。','auto');
  assert.equal(en.target,'en');
  assert.match(en.text,/meeting/i);
  assert.doesNotMatch(en.text,/▁/);
});
