import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const MAX_ACCOUNT_PROFILES = 5;

export function accountProfilePaths({ platform = process.platform, home = os.homedir(), localAppData = process.env.LOCALAPPDATA } = {}) {
  const api = platform === "win32" ? path.win32 : path.posix;
  const dataRoot = platform === "win32"
    ? api.join(localAppData || api.join(home, "AppData", "Local"), "CodexSidebarEnhancer", "Data")
    : platform === "darwin"
      ? api.join(home, "Library", "Application Support", "Codex Sidebar Enhancer Data")
      : api.join(home, ".local", "share", "codex-sidebar-enhancer");
  return {
    dataRoot,
    profilesRoot: api.join(dataRoot, "Account Profiles"),
    registryPath: api.join(dataRoot, "account-profiles.json"),
    defaultCodexHome: api.join(home, ".codex"),
    defaultUserDataDir: platform === "darwin"
      ? api.join(home, "Library", "Application Support", "Codex")
      : platform === "win32"
        ? api.join(localAppData || api.join(home, "AppData", "Local"), "Codex")
        : api.join(home, ".config", "Codex"),
  };
}

// The Windows launcher uses the user's native profile even when a shell
// supplies a separate HOME. Keep worker discovery in the same directory.
export function profileStoreForEnvironment(env, platform = process.platform) {
  const home = platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE;
  return createAccountProfileStore({ platform, home: home || os.homedir(), localAppData: env.LOCALAPPDATA });
}

// Windows app-server and Node can use different spellings of the same drive
// or UNC path. Never reinterpret backslashes in a POSIX filename.
export function nativeProfilePath(file, platform = process.platform) {
  if (platform !== "win32") return file;
  return file.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\(?=[a-z]:\\)/i, "");
}

export function sameProfilePath(left, right, platform = process.platform) {
  const api = platform === "win32" ? path.win32 : path.posix;
  return api.relative(nativeProfilePath(left, platform), nativeProfilePath(right, platform)) === "";
}

// Preserve native startup for new installations. An existing independent
// login opts into the stdio adapter on the next normal launcher start.
export async function hasExecutionProfiles(env=process.env) {
  const store=profileStoreForEnvironment(env);
  if(!sameProfilePath(env.CODEX_HOME || store.paths.defaultCodexHome,store.paths.defaultCodexHome))return false;
  try {
    const state=await store.read();
    return state.activeId==='default' && state.profiles.length>1;
  } catch {return false;}
}

function profileDirectory(paths, id, platform) {
  const api = platform === "win32" ? path.win32 : path.posix;
  if (id === "default") return { codexHome: paths.defaultCodexHome, userDataDir: paths.defaultUserDataDir, enhancerDataRoot: paths.dataRoot };
  const root = api.join(paths.profilesRoot, id);
  return { codexHome: api.join(root, "codex-home"), userDataDir: api.join(root, "desktop-data"), enhancerDataRoot: api.join(root, "enhancer-data") };
}

function validateRegistry(raw) {
  if (!raw || raw.schemaVersion !== 1 || !Array.isArray(raw.profiles) || raw.profiles.length < 1 || raw.profiles.length > MAX_ACCOUNT_PROFILES) {
    throw new Error("账号配置无法读取，原数据未被覆盖。");
  }
  const ids = new Set();
  for (const profile of raw.profiles) {
    if (!profile || typeof profile.id !== "string" || !/^(?:default|account-[a-f0-9-]{36})$/u.test(profile.id)
      || ids.has(profile.id) || typeof profile.label !== "string" || !profile.label.trim() || profile.label.length > 40) {
      throw new Error("账号配置包含无效或重复的账号，原数据未被覆盖。");
    }
    ids.add(profile.id);
  }
  if (!ids.has("default") || !ids.has(raw.activeId)) throw new Error("账号配置的当前账号无效，原数据未被覆盖。");
  const choice = raw.executionSelection;
  if (choice !== undefined && (!/^[a-f0-9]{32}$/.test(choice?.baseId) ||
      (choice.currentId !== null && !/^[a-f0-9]{32}$/.test(choice.currentId)))) {
    throw new Error("执行账号选择无效，请检查本机账号配置。");
  }
  return raw;
}

export function createAccountProfileStore({ platform = process.platform, home = os.homedir(), localAppData = process.env.LOCALAPPDATA, now = () => new Date().toISOString() } = {}) {
  const paths = accountProfilePaths({ platform, home, localAppData });
  const api = platform === "win32" ? path.win32 : path.posix;
  let pending = Promise.resolve();
  async function read() {
    try { return validateRegistry(JSON.parse(await readFile(paths.registryPath, "utf8"))); }
    catch (error) {
      if (error?.code !== "ENOENT") throw error;
      return { schemaVersion: 1, version: 0, activeId: "default", profiles: [{ id: "default", label: "当前账号", createdAt: null }] };
    }
  }
  async function save(state) {
    validateRegistry(state);
    await mkdir(paths.dataRoot, { recursive: true, mode: 0o700 });
    const temp = `${paths.registryPath}.${randomUUID()}.tmp`;
    await writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    await rename(temp, paths.registryPath);
  }
  function serialize(work) {
    const next = pending.then(work, work);
    pending = next.catch(() => {});
    return next;
  }
  function describe(state) {
    return { schemaVersion: state.schemaVersion, version: state.version, activeId: state.activeId,
      ...(state.standaloneExecution===true ? {standaloneExecution:true} : {}),
      ...(state.executionSelection ? {executionSelection:state.executionSelection} : {}),
      profiles: state.profiles.map((profile) => ({ ...profile, ...profileDirectory(paths, profile.id, platform) })) };
  }
  return {
    paths,
    async read() { return describe(await read()); },
    async add({ expectedActiveId } = {}) { return serialize(async () => {
      const state = await read();
      if (expectedActiveId !== state.activeId) throw new Error("当前账号已变化，请刷新后重试。");
      if (state.profiles.length >= MAX_ACCOUNT_PROFILES) throw new Error("最多可添加 5 个账号。");
      const id = `account-${randomUUID()}`;
      const profile = { id, label: `账号 ${state.profiles.length + 1} · 待登录`, createdAt: now() };
      const dirs = profileDirectory(paths, id, platform);
      for (const dir of Object.values(dirs)) await mkdir(dir, { recursive: true, mode: 0o700 });
      state.profiles.push(profile);
      state.version += 1;
      await save(state);
      return { profile: { ...profile, ...dirs }, state: describe(state) };
    }); },
    // Only opaque workspace identities, independent of the desktop profile.
    async rememberExecution(baseId, currentId, {expectedCurrentId, expectedVersion} = {}) { return serialize(async () => {
      const state = await read();
      if (state.activeId !== "default") throw new Error("桌面账号已变化。");
      const saved = state.executionSelection;
      if (expectedCurrentId !== undefined && (state.version !== expectedVersion ||
          (saved?.baseId === baseId ? saved.currentId : baseId) !== expectedCurrentId))
        throw new Error("执行账号已变化，未自动切换。");
      if (saved?.baseId === baseId && saved.currentId === currentId) return;
      state.executionSelection = {baseId, currentId};
      await save(state);
    }); },
    async markStandaloneExecution() { return serialize(async () => {
      const state = await read();
      if (state.standaloneExecution) return;
      if (state.activeId !== "default") throw new Error("桌面账号已变化。");
      state.standaloneExecution = true;
      state.version++;
      await save(state);
    }); },
    async activate({ id, expectedActiveId } = {}) { return serialize(async () => {
      const state = await read();
      if (state.activeId !== expectedActiveId) throw new Error("当前账号已变化，请刷新后重试。");
      if (!state.profiles.some((profile) => profile.id === id)) throw new Error("目标账号不存在，请刷新后重试。");
      if (id === state.activeId) return describe(state);
      state.activeId = id;
      state.version += 1;
      await save(state);
      return describe(state);
    }); },
    async rename({ id, label } = {}) { return serialize(async () => {
      if (typeof label !== "string" || !label.trim() || label.trim().length > 40) throw new Error("账号名称需要 1–40 个字符。");
      const state = await read();
      const profile = state.profiles.find((item) => item.id === id);
      if (!profile) throw new Error("目标账号不存在。");
      profile.label = label.trim();
      state.version += 1;
      await save(state);
      return describe(state);
    }); },
    environmentFor(profile, base = process.env) {
      const directories = profileDirectory(paths, profile.id, platform);
      const env = { ...base, CODEX_HOME: directories.codexHome, AIYOUCODEX_PROFILE_ID: profile.id,
        AIYOUCODEX_USER_DATA_DIR: directories.userDataDir };
      if (profile.id !== "default") {
        const scoped = directories.enhancerDataRoot;
        Object.assign(env, {
          CODEX_SIDEBAR_TASKBOARD_DATA_DIR: api.join(scoped, "Taskboard"),
          CODEX_SIDEBAR_MANAGED_SHORTCUTS_PATH: api.join(scoped, "managed-shortcuts.json"),
          AIYOUCODEX_EFFICIENCY_DIR: api.join(scoped, "efficiency"),
          AIYOUCODEX_ASSET_CONSOLE_STATE_ROOT: api.join(scoped, "Asset Console"),
        });
      }
      return env;
    },
  };
}
