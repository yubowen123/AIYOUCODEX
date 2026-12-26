const MiB=1024*1024;

/** Read an already completed, owned export. No generation/export operation is
 * retried here. Native CSP proxies transfer bounded ranges, never partial files
 * presented as a complete download. */
export async function downloadOwnedFile(value,{fetchImpl=globalThis.fetch,origin=globalThis.location?.origin,expectedBytes,chunkBytes=2*MiB,maxBytes=512*MiB,signal,onProgress}={}){
  if(typeof origin!=='string')throw Error('缺少当前画布来源');
  const url=new URL(value,origin);
  if(url.origin!==origin||!['http:','https:'].includes(url.protocol)||url.pathname!=='/aiyoucodex-dsh/canvas/file'||url.username||url.password)throw Error('只允许下载当前画布的真实导出文件');
  if(!Number.isSafeInteger(chunkBytes)||chunkBytes<=0||chunkBytes>2*MiB)throw Error('下载分块大小无效');
  if(!Number.isSafeInteger(maxBytes)||maxBytes<0)throw Error('下载大小上限无效');
  signal?.throwIfAborted();
  const head=await fetchImpl(url.href,{method:'HEAD',redirect:'error',signal});
  if(!head.ok)throw Error('读取导出文件信息失败：HTTP '+head.status);
  const rawSize=head.headers.get('content-length');
  if(rawSize===null||!/^\d+$/.test(rawSize))throw Error('导出文件未返回真实字节数，未开始下载');
  const total=Number(rawSize);
  if(!Number.isSafeInteger(total)||total<0)throw Error('导出文件字节数无效');
  if(total>maxBytes)throw Error('导出文件超过浏览器 '+Math.floor(maxBytes/MiB)+' MiB 下载上限；未下载部分文件，请使用本地导出目录中的完整文件');
  if(expectedBytes!==undefined&&(!Number.isSafeInteger(expectedBytes)||expectedBytes!==total))throw Error('导出文件长度与完成回执不一致，请重新核对实际导出');
  const chunks=[];let offset=0;
  const mimeType=head.headers.get('content-type')||'application/octet-stream';
  while(offset<total){
    signal?.throwIfAborted();
    const requestedEnd=Math.min(offset+chunkBytes,total)-1;
    const response=await fetchImpl(url.href,{headers:{Range:`bytes=${offset}-${requestedEnd}`},redirect:'error',signal});
    if(response.status!==206){await response.body?.cancel().catch(()=>{});throw Error('导出文件分块读取失败：需要 HTTP 206，实际 '+response.status);}
    const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range')||'');
    if(!range||Number(range[1])!==offset||Number(range[2])<offset||Number(range[2])>requestedEnd||Number(range[3])!==total){await response.body?.cancel().catch(()=>{});throw Error('导出文件分块范围不连续或长度已变化，未生成下载文件');}
    const length=Number(range[2])-offset+1,declared=response.headers.get('content-length');
    if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)!==length)){await response.body?.cancel().catch(()=>{});throw Error('导出文件分块长度无效，未生成下载文件');}
    const bytes=new Uint8Array(await response.arrayBuffer());
    if(bytes.byteLength!==length)throw Error('导出文件分块未读取完整，未生成下载文件');
    chunks.push(bytes);offset+=length;onProgress?.({bytes:offset,total});
  }
  signal?.throwIfAborted();
  const blob=new Blob(chunks,{type:mimeType});
  if(blob.size!==total)throw Error('导出文件总字节数不一致，未生成下载文件');
  return{blob,bytes:total,mimeType};
}
