/** One private response port per export. Only the parent can resolve the destination canvas. */
const MAX_BYTES = 128 * 1024 * 1024;
// Covers the host request, cold canvas startup and media persistence deadlines.
const EXPORT_TIMEOUT = 120_000;
const extensions = new Map([['image/png', 'png'], ['video/mp4', 'mp4'], ['video/webm', 'webm']]);

// Some Chromium privacy settings redact ancestorOrigins. In that case use
// only the source of the parent's existing, session-scoped tools handshake.
let handshakeOrigin = '';
export function rememberCanvasHost(event: MessageEvent): void {
  if (event.source === window.parent && window.parent !== window) handshakeOrigin = event.origin;
}

function canvasHost() {
  const params = new URLSearchParams(window.location.search);
  const threadId = params.get('sessionId');
  // The asset proxy pins the exact frame URL. Chromium exposes the direct parent's
  // origin even though the iframe's referrer policy is no-referrer.
  const parentOrigin = window.location.ancestorOrigins?.[0];
  const origin = parentOrigin && parentOrigin !== 'null' ? parentOrigin : handshakeOrigin;
  const expected = params.get('hostOrigin');
  if (window.parent === window || !threadId || !origin || (expected && origin !== expected)
    || !(origin === 'app://-' || /^https:\/\/[^/?#]+$/i.test(origin) || /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(origin))) {
    throw new Error('请从 AIYOUcodex 左侧栏重新打开 3D 预演台');
  }
  return { origin, threadId };
}

export function sendToCanvas(blob: Blob, projectName: string, stem: string): Promise<string> {
  const { origin, threadId } = canvasHost();
  const extension = extensions.get(blob.type);
  if (!extension || !blob.size) throw new Error('没有可导出的图片或视频');
  if (blob.size > MAX_BYTES) throw new Error('素材超过 128 MiB，请缩短视频或下载到本地');
  const requestId = crypto.randomUUID();
  const name = `${stem}.${extension}`;
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    function finish() {
      clearTimeout(timer);
      port1.close();
    }
    const timer = setTimeout(() => {
      finish();
      reject(new Error('画布长时间未确认，请先查看画布，避免重复添加'));
    }, EXPORT_TIMEOUT);
    port1.onmessage = ({ data }) => {
      finish();
      if (data?.ok === true && (data.requestId === undefined || data.requestId === requestId)) {
        resolve(typeof data.projectName === 'string' ? data.projectName : '');
      } else {
        reject(new Error(typeof data?.error === 'string' && data.error ? data.error : '画布未确认保存，请检查后重试'));
      }
    };
    port1.onmessageerror = () => {
      finish();
      reject(new Error('无法读取画布的保存结果'));
    };
    try {
      // Blob is structured-cloned without converting the movie to a base64 string.
      window.parent.postMessage({ type: 'aiyou.previz.canvas', threadId, requestId, projectName, name, blob }, origin, [port2]);
    } catch (error) {
      finish();
      port2.close();
      reject(error);
    }
  });
}
