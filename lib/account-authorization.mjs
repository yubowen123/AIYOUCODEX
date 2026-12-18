import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFile, spawn } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const runFile = promisify(execFile);
const endpoint = "https://auth.openai.com/oauth/authorize?";
const unavailable = () => Object.assign(new Error("无法打开官方授权页，请重试。"), {
  code: "ACCOUNT_AUTHORIZATION_UNAVAILABLE",
});

function isAuthorizationUrl(url) {
  // Check the literal endpoint before any URL normalization can remove userinfo or dot segments.
  if (typeof url !== "string" || url.length > 8192 || !url.startsWith(endpoint)) return false;
  const query = url.slice(endpoint.length);
  return query.length > 0 && !/[^A-Za-z0-9._~!$&'()*+,;=:@/?%-]|%(?![0-9a-f]{2})|%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(query);
}

export async function openAccountAuthorization(url, options = {}) {
  const { platform = process.platform, env = process.env, launch = runFile } = options;
  if (!isAuthorizationUrl(url)) throw unavailable();

  const settings = { shell: false, timeout: 8000, maxBuffer: 64 * 1024, windowsHide: true };
  try {
    if (options.isolated === true) {
      await isolatedWindow(url, platform, env, options);
      return { opened: true, isolated: true };
    }
    if (platform === "darwin") {
      await launch("/usr/bin/open", [url], settings);
    } else if (platform === "win32") {
      const system = path.win32.join(env.SystemRoot || "C:\\Windows", "System32");
      // Keep the full query in one argument and bypass cmd.exe's interpretation of & and %.
      await launch(path.win32.join(system, "rundll32.exe"),
        [path.win32.join(system, "url.dll") + ",FileProtocolHandler", url], settings);
    } else {
      throw unavailable();
    }
  } catch {
    // execFile errors can contain the command line, stdout and stderr.
    throw unavailable();
  }
  return { opened: true };
}

// Real browser, separate temporary profile per attempt. Do not inherit a
// previous private window's cookies. Never accept executable paths from the UI.
function browserFor(platform, env, exists) {
  if (platform === "darwin") {
    return ["/Applications/ego lite.app/Contents/MacOS/ego lite",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"].find(exists);
  }
  if (platform !== "win32") return;
  for (const root of [env["ProgramFiles(x86)"], env.ProgramFiles].filter(Boolean)) {
    for (const app of ["Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe"]) {
      const binary = path.win32.join(root, app);
      if (exists(binary)) return binary;
    }
  }
}

async function isolatedWindow(url, platform, env, { exists = existsSync, start = spawn, temp = tmpdir() }) {
  const binary = browserFor(platform, env, exists);
  if (!binary) throw unavailable();
  const folder = await mkdtemp(path.join(temp, "aiyou-login-"));
  const cleanup = () => rm(folder, { recursive: true, force: true, maxRetries: 4 }).catch(() => {});
  // Keep the OAuth query off the long-lived browser command line. This listener
  // only redirects one local navigation. Codex owns the actual login callback.
  const server = createServer();
  let child, timer;
  try {
    await new Promise((resolve, reject) => {
      const route = "/" + randomUUID();
      let consumed = false;
      server.on("request", (req, res) => {
        if (consumed || req.method !== "GET" || req.url !== route ||
            req.headers.host !== "127.0.0.1:" + server.address()?.port) {
          res.writeHead(404).end();
          return;
        }
        consumed = true;
        res.once("finish", resolve);
        res.writeHead(302, { Location: url, "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer", Connection: "close" }).end();
      });
      timer = setTimeout(() => reject(unavailable()), 9500);
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const args = ["--user-data-dir=" + folder, "--no-first-run", "--no-default-browser-check",
          /msedge\.exe$|Microsoft Edge$/i.test(binary) ? "--inprivate" : "--incognito",
          "--new-window", "http://127.0.0.1:" + server.address().port + route];
        try {
          child = start(binary, args, { shell: false, stdio: "ignore", detached: true });
          child.once("error", reject);
          child.once("close", () => { void cleanup(); reject(unavailable()); });
          child.unref();
        } catch (error) { reject(error); }
      });
    });
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
    if (!child) await cleanup();
  }
}
