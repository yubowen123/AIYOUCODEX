import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const worker = fileURLToPath(new URL('../scripts/screenshot-translate.py', import.meta.url));
const windows = process.platform === 'win32';
const root = path.join(homedir(), '.aiyou', 'screenshot-translation');
const manifest = path.join(root, 'current.json');
const winBin = name => path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', name + '.exe');
const tar = windows ? winBin('tar') : '/usr/bin/tar';
const options = {windowsHide:true, timeout:300_000, maxBuffer:1024 * 1024};
const models = {
  en_zh: '433e7c4f034d87fbe2353161e05f18646d7999452f801a4e1f0378522b9850ab',
  zh_en: '62e7af5a3a48b530e47b7b3e5c78c2de79073ecd815750d2bf3ab35b4a67da2d',
};
// Standard uv wheels, pinned so bootstrapping never executes an unverified download.
const bootstrap = {
  'darwin-arm64': ['0d/a2/664a338aefe009f6e38e47455ee2f64a21da7ad431dbcaf8b45d8b1a2b7a/uv-0.9.26-py3-none-macosx_11_0_arm64.whl','1b012e6c4dfe767f818cbb6f47d02c207c9b0c82fee69a5de6d26ffb26a3ef3c'],
  'darwin-x64': ['a5/8b/68ac5825a615a8697e324f52ac0b92feb47a0ec36a63759c5f2931f0c3a0/uv-0.9.26-py3-none-macosx_10_12_x86_64.whl','b815e3b26eeed00e00f831343daba7a9d99c1506883c189453bb4d215f54faac'],
  'win32-x64': ['07/5d/eb80c6eff2a9f7d5cf35ec84fda323b74aa0054145db28baf72d35a7a301/uv-0.9.26-py3-none-win_amd64.whl','0315fc321f5644b12118f9928086513363ed9b29d74d99f1539fda1b6b5478ab'],
};
const cpu = process.platform + '-' + process.arch;
const python = dir => path.join(dir, 'venv', windows ? 'Scripts/python.exe' : 'bin/python');
const settings = '「设置 → 外观与布局 → 截屏与快捷键」';
const ready = {state:'ready', message:'OPUS-MT · 截图和文字均在本机处理。'};
let progress = null;
let installing = null;

async function installedFolder() {
  try {
    const {id, version, platform} = JSON.parse(await readFile(manifest, 'utf8'));
    if (version !== '1.9.1' || platform !== cpu || !/^[0-9a-f-]{36}$/.test(id)) return null;
    const dir = path.join(root, id);
    await Promise.all([python(dir), worker, ...Object.keys(models).flatMap(pair =>
      ['model/model.bin','model/config.json','model/shared_vocabulary.json','sentencepiece.model']
        .map(file => path.join(dir, 'translate-' + pair + '-1_9', file)))].map(file => access(file)));
    return dir;
  } catch { return null; }
}

export async function modelState() {
  if (progress) return progress;
  if (await installedFolder()) return ready;
  return {state:'missing',message:'中英双向模型约 140 MB，首次安装可能还需下载运行环境。'};
}

// No shell, OCR text in stdin only. Neither output nor input is logged or cached.
async function infer(dir, text, target) {
  const job = run(python(dir), ['-I', '-B', worker, dir, target],
    {windowsHide:true,timeout:45_000,maxBuffer:512 * 1024,killSignal:'SIGKILL'});
  job.child.stdin?.on('error', () => {});
  job.child.stdin?.end(text, 'utf8');
  const {stdout} = await job;
  const result = JSON.parse(stdout);
  if (!result?.ok || typeof result.text !== 'string' || !result.text.trim() ||
      !['en','zh'].includes(result.target) || (target !== 'auto' && result.target !== target)) {
    throw new Error('Invalid local translation');
  }
  return {ok:true,text:result.text,target:result.target};
}

export async function translateText(raw, target) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return {ok:false,error:'未识别到文字，请重新框选清晰的文字。'};
  if (!['auto','zh','en'].includes(target)) return {ok:false,error:'仅支持中文或英文。'};
  if (text.length > 6000 || text.split('\n').length > 200) return {ok:false,error:'文字过长，请分段框选翻译。'};
  if (!/[A-Za-z\u3400-\u9fff]/u.test(text)) return {ok:false,error:'请选取包含中文或英文的区域。'};
  const dir = await installedFolder();
  if (!dir) return {ok:false,error:'请在' + settings + '安装中英离线翻译模型。'};
  try {
    return await infer(dir, text, target);
  } catch (error) {
    if (error.killed) return {ok:false,error:'翻译耗时较长，请缩小选区后重试。'};
    return {ok:false,error:'本地翻译失败，请在' + settings + '检查模型。'};
  }
}

async function download(url, archive, sha) {
  await run(windows ? winBin('curl') : '/usr/bin/curl', [
    '-q','--fail','--silent','--show-error','--location','--proto','=https','--proto-redir','=https',
    '--retry','2','--connect-timeout','15','--max-time','240','--max-filesize','100000000',
    '--output',archive,url
  ], {...options, timeout:750_000});
  const h = createHash('sha256');
  for await (const chunk of createReadStream(archive)) h.update(chunk);
  if (h.digest('hex') !== sha) throw new Error('Model checksum mismatch');
}

async function installRuntime(dir, temp) {
  const [file, sha] = bootstrap[cpu];
  const archive = path.join(temp, 'uv.zip');
  await download('https://files.pythonhosted.org/packages/' + file, archive, sha);
  const exe = 'uv-0.9.26.data/scripts/' + (windows ? 'uv.exe' : 'uv');
  await run(tar, ['-xf',archive,'-C',temp,exe], options);
  const uv = path.join(temp,exe);
  if (!windows) await chmod(uv,0o700);
  // Install into the final folder (venvs are not relocatable). Publish only after both models work.
  const uvOptions = {...options,env:{...process.env,UV_NO_PROGRESS:'1',UV_NO_CONFIG:'1'}};
  await run(uv,['venv','--python','3.12',path.join(dir,'venv')],uvOptions);
  await run(uv,['pip','install','--python',python(dir),'--only-binary',':all:','--no-deps',
    '--default-index','https://pypi.org/simple','ctranslate2==4.6.0','sentencepiece==0.2.1',
    'numpy==2.2.6','PyYAML==6.0.2','setuptools==80.9.0'],uvOptions);
}

async function provision() {
  if (await installedFolder()) return;
  if (!bootstrap[cpu]) throw new Error('Unsupported model runtime');
  const id = randomUUID();
  const dir = path.join(root,id), temp = path.join(dir,'downloads');
  await mkdir(temp,{recursive:true,mode:0o700});
  try {
    await installRuntime(dir,temp);
    for (const [pair,sha] of Object.entries(models)) {
      progress = {state:'installing',message:'正在下载并校验' + (pair === 'en_zh' ? '英译中' : '中译英') + '模型…'};
      const name = 'translate-' + pair + '-1_9';
      const archive = path.join(temp,name + '.argosmodel');
      await download('https://argos-net.com/v1/' + name + '.argosmodel',archive,sha);
      await run(tar,['-xf',archive,'-C',dir,...['metadata.json','README.md','sentencepiece.model','model'].map(f => name + '/' + f)],options);
    }
    progress = {state:'installing',message:'正在验证中英双向翻译…'};
    const zh = await infer(dir,'Please save the file before closing the window.','zh');
    const en = await infer(dir,'明天上午十点开会。','en');
    if (!/[\u3400-\u9fff]/u.test(zh.text) || !/[a-z]+/i.test(en.text)) throw new Error('Invalid translation');
    const pending = path.join(temp, 'current.json');
    await writeFile(pending, JSON.stringify({version:'1.9.1',platform:cpu,id}), {mode:0o600});
    await rename(pending,manifest);
  } catch (error) {
    await rm(dir,{recursive:true,force:true}).catch(() => {});
    throw error;
  } finally {
    await rm(temp,{recursive:true,force:true}).catch(() => {});
  }
}

export function installModel() {
  if (!installing) {
    progress = {state:'installing',message:'正在准备离线翻译环境…'};
    installing = provision().then(() => {progress = null;}, () => {
      const stage = progress?.message || '安装模型';
      progress = {state:'error',message:bootstrap[cpu] ? stage.replace(/^正在|…$/g,'') + '失败，请检查网络和可用空间后重试。' : '当前系统架构暂不支持离线中英模型。'};
    }).finally(() => { installing = null; });
  }
  return installing;
}

export async function translationSettings(install = false) {
  if (install) void installModel();
  return modelState();
}
