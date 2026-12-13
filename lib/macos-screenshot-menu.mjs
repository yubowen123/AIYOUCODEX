import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const SCREENSHOT_MENU_LABEL = 'com.yubowen.aiyoucodex-screenshot-menu';
const EXECUTABLE = 'AIYOUcodexScreenshotMenu';
const PROFILE = 'AIYOUcodex 截图';
const SWIFT_SOURCE = 'packaging/macos/ScreenshotMenu.swift';
export const PREBUILT_SCREENSHOT_MENU = 'runtime/macos-screenshot-menu/AIYOUcodexScreenshotMenu';

function escapeXml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function plist(content) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${content}
</dict></plist>
`;
}

export function screenshotMenuPlan({ launcherPath, launchAgentsDir, installDir, nodePath, logsDir }) {
  const label = SCREENSHOT_MENU_LABEL;
  const bundle = path.join(launcherPath, 'Contents', 'Helpers', `${PROFILE}.app`);
  const plistPath = path.join(launchAgentsDir, `${label}.plist`);
  const bridge = path.join(installDir, 'scripts', 'snow-shot-capture.mjs');
  const executable = path.join(bundle, 'Contents', 'MacOS', EXECUTABLE);
  const args = [executable, launcherPath, nodePath, bridge];
  const launchPlist = plist(`  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array>
${args.map(arg => `    <string>${escapeXml(arg)}</string>`).join('\n')}
  </array>
  <key>RunAtLoad</key><true/>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>StandardErrorPath</key><string>${escapeXml(path.join(logsDir, 'screenshot-menu.error.log'))}</string>`);
  return { label, bundle, executable, bridge, plistPath, launchPlist };
}

export async function buildScreenshotMenu(sourceRoot, destination, arch = process.arch) {
  const cpu = { arm64: 'arm64', x64: 'x86_64' }[arch];
  if (!cpu) throw new Error(`Unsupported Mac screenshot menu architecture: ${arch}`);
  const build = await mkdtemp(path.join(os.tmpdir(), 'aiyou-screenshot-build-'));
  try {
    await mkdir(path.dirname(destination), { recursive: true });
    await run('/usr/bin/xcrun', ['swiftc', '-O', '-target', `${cpu}-apple-macos13.0`,
      '-module-cache-path', path.join(build, 'modules'), path.join(sourceRoot, SWIFT_SOURCE), '-o', destination]);
  } finally {
    await rm(build, { recursive: true, force: true });
  }
}

export async function installScreenshotMenu(plan) {
  const menu = plan.screenshotMenu;
  try { await access(menu.bridge); }
  catch (error) { if (error.code === 'ENOENT') return { status: 'unavailable' }; throw error; }
  const binary = path.join(plan.installDir, PREBUILT_SCREENSHOT_MENU);
  const packaged = await access(binary, constants.X_OK).then(() => true, () => false);
  if (!packaged) {
    try { await run('/usr/bin/xcode-select', ['-p']); }
    catch { return { status: 'requires-swift' }; }
  }

  const parent = path.dirname(menu.bundle);
  await mkdir(parent, { recursive: true });
  const stage = await mkdtemp(path.join(parent, '.screenshot-menu-'));
  const bundle = path.join(stage, 'new.app');
  const previous = path.join(stage, 'previous.app');
  const executable = path.join(bundle, 'Contents', 'MacOS', EXECUTABLE);
  try {
    if (packaged) {
      await mkdir(path.dirname(executable), { recursive: true });
      await copyFile(binary, executable);
    } else {
      await buildScreenshotMenu(plan.installDir, executable);
    }
    await writeFile(path.join(bundle, 'Contents', 'Info.plist'), plist(`  <key>CFBundleIdentifier</key><string>${menu.label}</string>
  <key>CFBundleExecutable</key><string>${EXECUTABLE}</string>
  <key>CFBundleName</key><string>${PROFILE}</string>
  <key>CFBundleDisplayName</key><string>${PROFILE}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>`));
    await run('/usr/bin/codesign', ['--force', '--sign', '-', bundle]);
    let movedPrevious = false;
    try { await rename(menu.bundle, previous); movedPrevious = true; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    try { await rename(bundle, menu.bundle); }
    catch (error) {
      if (movedPrevious) await rename(previous, menu.bundle);
      throw error;
    }
    await mkdir(plan.launchAgentsDir, { recursive: true });
    await mkdir(plan.logsDir, { recursive: true });
    const stagedPlist = path.join(plan.launchAgentsDir, `.${menu.label}.${process.pid}.plist`);
    try {
      await writeFile(stagedPlist, menu.launchPlist, { mode: 0o644, flag: 'wx' });
      await rename(stagedPlist, menu.plistPath);
    } finally {
      await rm(stagedPlist, { force: true });
    }
    return { status: 'installed', plistPath: menu.plistPath };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
