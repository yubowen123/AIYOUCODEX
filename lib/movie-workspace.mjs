// Load the editor engine only on the first explicit open. The editor shares the project's
// existing scoped CDP transport. No Electron window or web server for the UI.
export function createMovieWorkspace(client,bridge){
  let editor,proxy
  const reveal=()=>client.evaluate('window.__aiyouOpenChatCut__?.open?.()').catch(()=>{})
  async function close(){
    const old=editor,route=proxy
    editor=proxy=null
    if(route)await bridge.disposeProxy(route).catch(()=>{})
    await old?.dispose()
  }
  async function request({action}){
    if(action==='movie-idle'){
      if(editor?.busy)return {released:false}
      if(editor?.active){
        // Keep the small project endpoint available to Codex while the
        // timeline, media elements and decoded buffers leave the renderer.
        if(proxy)await bridge.disposeProxy(proxy).catch(()=>{})
        proxy=null
        editor.trim()
      }else await close()
      return {released:true}
    }
    if(action!=='movie-open')throw Error('未知操作')
    if(!editor){
      const {createEditor}=await import('../vendor/aiyoumovie/engine.cjs')
      editor=createEditor({reveal})
    }
    proxy=await bridge.setupProxy(bridge.generation,{kind:'openchatcut',origin:'aiyoumovie:embedded',requestScoped:editor.request})
    if(!proxy)throw Error('工作区连接中断')
    return {url:proxy.embedUrl}
  }
  return {request,close}
}
