import test from "node:test";
import assert from "node:assert/strict";
import { openAccountAuthorization } from "../lib/account-authorization.mjs";

const endpoint = "https://auth.openai.com/oauth/authorize";
const url = endpoint + "?response_type=code&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback"
  + "&scope=openid+profile%20email&state=fixture%26value%2B%3D&prompt=select_account";
const env = { SystemRoot: "D:\\Windows" };

function checkFailure(error) {
  assert.equal(error.code, "ACCOUNT_AUTHORIZATION_UNAVAILABLE");
  assert.equal(error.message, "无法打开官方授权页，请重试。");
  assert.equal(error.cause, undefined);
  assert.doesNotMatch(error.stack + JSON.stringify(error), /https:|fixture|state=/);
  return true;
}

for (const platform of ["darwin", "win32"]) {
  test(platform + " opens the original OAuth query as a single argument without a shell", async () => {
    const calls = [];
    const launch = async (...args) => { calls.push(args); return { stdout: url }; };
    assert.deepEqual(await openAccountAuthorization(url, { platform, env, launch }), { opened: true });
    assert.equal(calls.length, 1);
    const [command, args, options] = calls[0];
    if (platform === "darwin") {
      assert.equal(command, "/usr/bin/open");
      assert.deepEqual(args, [url]);
    } else {
      assert.equal(command, "D:\\Windows\\System32\\rundll32.exe");
      assert.deepEqual(args, ["D:\\Windows\\System32\\url.dll,FileProtocolHandler", url]);
    }
    assert.equal(options.shell, false);
    assert.ok(options.timeout > 0);
  });

  test(platform + " strips the launcher's command line and output on failure", async () => {
    const launch = async () => { throw Object.assign(new Error(url), { cmd: url, stderr: url }); };
    await assert.rejects(openAccountAuthorization(url, { platform, env, launch }), checkFailure);
  });
}

test("refuses unexpected origins, paths, malformed queries and unsupported platforms before launch", async () => {
  let calls = 0;
  const launch = async () => { calls++; };
  for (const invalid of [
    null, {}, new URL(url), endpoint, endpoint + "?", " " + url, url + "\n",
    url.replace("https:", "http:"), url.replace("auth.", "user:fixture@auth."),
    url.replace("auth.", "@auth."), url.replace(".com/", ".com.invalid/"),
    url.replace(".com/", ".com@evil.invalid/"), url.replace(".com/", ".com:8080/"),
    url.replace("/oauth/", "/other/%2e%2e/oauth/"), url.replace("/oauth/", "/oauth\\"),
    url.replace("/authorize", "/token"), url.replace("/authorize", "/authorize/other"),
    url + "#fragment", url + "%zz", url + "%0d%0a", url + '" & calc', url + "x".repeat(8192),
  ]) {
    await assert.rejects(openAccountAuthorization(invalid, { platform: "darwin", launch }), checkFailure);
  }
  await assert.rejects(openAccountAuthorization(url, { platform: "linux", launch }), checkFailure);
  assert.equal(calls, 0);
});

import { EventEmitter, once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

test("isolated browser gets a new profile each time and only one local redirect to the original URL",async t=>{
  const temp=await mkdtemp(path.join(tmpdir(),"aiyou-login-test-"));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const profiles=new Set();
  for(const platform of ["darwin","darwin","win32"]){
    const child=new EventEmitter();
    child.unref=()=>{};
    const started=once(child,"launched");
    const task=openAccountAuthorization(url,{isolated:true,platform,temp,env:{ProgramFiles:"C:\\Program Files"},
      exists:()=>true,start:(bin,args,opts)=>{child.emit("launched",bin,args,opts);return child;}});
    const [bin,args,opts]=await started;
    assert.ok(bin.endsWith(platform==="darwin"?"ego lite":"msedge.exe"));
    assert.equal(opts.shell,false);
    assert.ok(args.includes(platform==="darwin"?"--incognito":"--inprivate"));
    assert.ok(!args.join("").includes("fixture"));
    profiles.add(args[0]);
    const href=args.at(-1);
    assert.equal(new URL(href).hostname,"127.0.0.1");
    assert.equal((await fetch(href+"-invalid")).status,404);
    const res=await fetch(href,{redirect:"manual"});
    assert.equal(res.status,302);
    assert.equal(res.headers.get("location"),url);
    assert.equal(res.headers.get("cache-control"),"no-store");
    assert.deepEqual(await task,{opened:true,isolated:true});
    await assert.rejects(fetch(href));
    child.emit("close",0);
  }
  assert.equal(profiles.size,3);
  for(let i=0;i<50&&(await readdir(temp)).length;i++)await delay(10);
  assert.deepEqual(await readdir(temp),[]);
});

test("isolated launch cannot silently reuse the ordinary browser or expose OAuth errors",async()=>{
  const forbidden=()=>assert.fail("unexpected fallback");
  await assert.rejects(openAccountAuthorization(url,{platform:"darwin",isolated:true,exists:()=>false,launch:forbidden}),checkFailure);
  await assert.rejects(openAccountAuthorization(url,{platform:"darwin",isolated:true,exists:()=>true,launch:forbidden,start:()=>{throw Error(url)}}),checkFailure);
});
