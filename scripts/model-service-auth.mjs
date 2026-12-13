#!/usr/bin/env node
// Native provider auth command: output goes directly to the native credential
// pipe. Callers pass only a versioned reference, never a key or user prompt.
import {createModelServices} from '../lib/model-services/registry.mjs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

export async function writeModelServiceCredential({args = process.argv.slice(2),services = createModelServices(),output = process.stdout,errorOutput = process.stderr} = {}) {
  try {
    if (args.length !== 2 || args[0] !== '--ref' || !/^[A-Z][A-Z0-9_]{2,159}$/.test(args[1])) throw new Error();
    const key=await services.readCredential(args[1]);
    if (typeof key !== 'string' || !key || /[\r\n\0]/.test(key)) throw new Error();
    output.write(key+'\n');return 0;
  } catch {errorOutput.write('统一模型凭证不可用；没有切换凭证或通道。\n');return 1;}
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode=await writeModelServiceCredential();
