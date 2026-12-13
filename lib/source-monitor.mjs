import { stat } from "node:fs/promises";

// A theme catalog can contain hundreds of megabytes of embedded media.
// Poll cheap file metadata and revalidate the source only on changes.
export function createSourceMonitor(files, validate, { now = Date.now, interval = 5000 } = {}) {
  let lastCheck = -Infinity, verifiedStamp, verifiedHash = null, pending;
  async function fingerprint() {
    return Promise.all(files.map(async file => {
      try {
        const info = await stat(file, { bigint: true });
        return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
      } catch (error) {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") return "missing";
        throw error;
      }
    })).then(values => values.join("|"));
  }
  async function check() {
    try {
      const stamp = await fingerprint();
      if (verifiedStamp === stamp) return verifiedHash;
      const candidate = await validate();
      if (stamp !== await fingerprint()) throw new Error("Renderer sources changed during validation");
      verifiedStamp = stamp;
      verifiedHash = candidate;
    } catch {
      // Keep working windows intact while a file is being edited.
      verifiedStamp = undefined;
      verifiedHash = null;
    }
    return verifiedHash;
  }
  return function expectedHash() {
    if (pending) return pending;
    if (now() - lastCheck < interval) return Promise.resolve(verifiedHash);
    lastCheck = now();
    pending = check().finally(() => { pending = null; });
    return pending;
  };
}
