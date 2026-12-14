// This command is a private stdin/stdout pipe for the two native editors.
import { installModel, modelState, translateText } from '../lib/screenshot-translation.mjs';

const args = process.argv.slice(2);
async function run() {
  if (args.length === 1 && args[0] === '--install') {
    await installModel();
    return modelState();
  }
  if (args.length === 1 && args[0] === '--status') return modelState();
  if (args.length !== 2 || args[0] !== '--target' || !['auto', 'en', 'zh'].includes(args[1])) {
    return {ok:false, error:'请选择自动、中译英或英译中。'};
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 65536) return {ok:false, error:'文字过长，请缩小选区后重试。'};
    chunks.push(chunk);
  }
  return translateText(Buffer.concat(chunks).toString('utf8'), args[1]);
}
try {
  process.stdout.write(JSON.stringify(await run()));
} catch {
  process.stdout.write(JSON.stringify({ok:false, error:'离线翻译不可用，请在「设置 → 外观与布局 → 截屏与快捷键」检查模型。'}));
  process.exitCode = 1;
}
