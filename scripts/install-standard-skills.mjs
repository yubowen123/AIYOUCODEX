#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {installStandardSkills, uninstallStandardSkills} from '../lib/standard-skill-install.mjs';

const args = process.argv.slice(2);
if (args.some(flag => !['--uninstall', '--dry-run'].includes(flag))) throw new Error('Unsupported skill installation option');
const sync = args.includes('--uninstall') ? uninstallStandardSkills : installStandardSkills;
const result = await sync({
  bundleRoot: fileURLToPath(new URL('../', import.meta.url)),
  skillsHome: path.join(os.homedir(), '.agents', 'skills'),
  dryRun: args.includes('--dry-run'),
});
if (result.preserved.length) console.warn('Existing 3D preview skill preserved. Review .agents/skills/aiyou-previz.');
console.log(JSON.stringify(result));
