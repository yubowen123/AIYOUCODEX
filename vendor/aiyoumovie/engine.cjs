'use strict'
// AIYOUMOVIE desktop editor adapted for the AIYOUcodex workspace. See LICENSE.
// The timeline, edit diff, dependency scheduler and gestures come from AIYOUMOVIE.
const path=require('node:path')
const os=require('node:os')
const fs=require('node:fs/promises')
const {existsSync}=require('node:fs')
const {randomUUID,randomBytes}=require('node:crypto')
const {setTimeout:pause}=require('node:timers/promises')
const {promisify}=require('node:util')
const exec=promisify(require('node:child_process').execFile)
const {createLibrary,copy,listLooks,describeProject,manageTimeline,textValue,atomicWrite}=require('./editor.cjs')
const {endpoint,listen,tools}=require('./protocol.cjs')
const {createMedia,inspectMediaPaths}=require('./media.cjs')
const {reverseWindow,transitions}=require('./renderer/temporal.js')
const {applyColor}=require('./color.cjs')
const {createAudioLibrary,audioCredit}=require('./audio-library.cjs')
const win=process.platform==='win32'
const defaultRoot=path.join(os.homedir(),'.aiyoucodex','movie')
function binary(name){
  const filename=name+(win?'.exe':'')
  const dirs=[path.join(__dirname,'bin'),'/opt/homebrew/bin','/usr/local/bin','/usr/bin',
    path.join(process.env.ProgramFiles||'C:/Program Files','AIYOUMOVIE','resources','ffmpeg'),
    path.join(process.env.LOCALAPPDATA||os.homedir(),'AIYOUMOVIE','resources','ffmpeg')]
  return process.env['AIYOUMOVIE_'+name.toUpperCase()]||dirs.map(d=>path.join(d,filename)).find(p=>path.isAbsolute(p)&&existsSync(p))||filename
}
async function pick(multiple=false){
  try{
    const command=win?'powershell.exe':'/usr/bin/osascript'
    const args=win?['-NoProfile','-STA','-Command',
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.OpenFileDialog; $d.Multiselect=$'+multiple+'; if($d.ShowDialog() -eq "OK"){$d.FileNames}']:
      ['-e','set picked to choose file with prompt "AIYOUMOVIE" with multiple selections allowed',
        '-e','set paths to ""','-e','repeat with itemFile in picked','-e','set paths to paths & POSIX path of itemFile & linefeed','-e','end repeat','-e','return paths']
    const {stdout}=await exec(command,args,{windowsHide:true})
    return stdout.split(/\r?\n/).filter(Boolean).slice(0,multiple?256:1)
  }catch(e){if(String(e.stderr).includes('-128'))return [];throw Error('无法打开系统文件选择器。')}
}
function createEditor({root=defaultRoot,reveal=()=>{},choose=pick}={}){
  const projectDir=path.join(root,'Projects'), outputDir=path.join(root,'Exports')
  const library=createLibrary(projectDir)
  const media=createMedia({ffmpeg:binary('ffmpeg'),ffprobe:binary('ffprobe'),workDirectory:path.join(root,'Cache')})
  const audioLibrary=createAudioLibrary({directory:path.join(root,'Audio'),catalogPath:path.join(__dirname,'AudioCatalog.json'),fetchURL:fetch,probe:media.probe})
  const preferences=path.join(root,'settings.json'),descriptor=path.join(root,'codex-session.json')
  const plans=new Map(),planRuns=new Map(),previews=new Map(),handles=new Map(),assetPaths=new Map()
  const events=[]
  let settings={language:'zh',workers:6,speed:2,cursor:'arrow',follow:true,agentProvider:'codex'}
  let project,draftView,editBatch,renderTask,scope,undo=[],redo=[],tail=Promise.resolve(),disposed=false
  const serial=fn=>{const run=tail.then(fn);tail=run.catch(()=>{});return run}
  function send(name,data){
    const key=name.slice(6)
    if(key==='plans'||key==='exportProgress'||key==='project'&&data.isFinal) {
      const i=events.findIndex(e=>e[0]===key)
      if(i!==-1)events.splice(i,1)
    }
    events.push([key,data])
    if(events.length>80)events.shift()
  }
  function publishProject(isFinal=true){
    send('movie:project',{project:editorProject(draftView||project),isFinal,undo:!!undo.length,redo:!!redo.length})
  }
  function publishCards(){
    const visible=[...plans.values()].filter(p=>p.phase!=='planning').slice(-12)
    send('movie:plans',visible.map(({id,goal,phase,steps,message,progress})=>({id,goal,phase,steps,message,progress:progress&&{...progress}})))
  }
  function ensureProject(){if(disposed||!project)throw Error('请先在 AIYOUMOVIE 中打开工程。')}
  function ensureEditable(){ensureProject();if(editBatch)throw Error('正在执行剪辑计划。')}
  function tokenFor(file){const key=randomUUID();handles.set(key,file);return 'media/'+key}
  async function disconnect(){
    if(!scope)return
    const old=scope;scope=null;old.closed=true;old.server.close();old.server.closeAllConnections()
    const value=JSON.parse(await fs.readFile(descriptor,'utf8').catch(()=>'{}'))
    if(value.token===old.token)await fs.rm(descriptor,{force:true})
  }
  async function activate(next){
    if([...plans.values()].some(p=>p.draft)&&project?.id!==next?.id)throw Error('请先完成或取消当前草案。')
    if(disposed||editBatch||renderTask)throw Error('剪辑或导出尚未结束。')
    if(next?.id && project?.id===next.id&&scope)return editorProject(project)
    await disconnect()
    project=next;undo=[];redo=[];draftView=null
    plans.clear();handles.clear();previews.clear();assetPaths.clear();events.length=0
    if(next){
      const current={project:{id:next.id},provider:'codex',token:randomBytes(32).toString('hex')}
      current.server=endpoint(current,(id,name,args)=>serial(()=>{
        if(scope!==current||current.closed||project?.id!==id)throw Error('工程已更换。')
        return runTool(name,args)
      }))
      const url=await listen(current.server)
      scope=current
      const tmp=descriptor+'.'+randomUUID()
      try{
        await fs.writeFile(tmp,JSON.stringify({url,token:scope.token,projectId:project.id}),{mode:0o600})
        await fs.rename(tmp,descriptor)
      }catch(e){await disconnect();throw e}finally{await fs.rm(tmp,{force:true})}
    }
    publishProject();publishCards()
    return editorProject(project)
  }
  function editorProject(value) {
    if (!value) return null
    const { speechCaptions, luts, coverId, ...visible } = value
    return { ...visible, luts:luts?.map(({id,name}) => ({id,name})), lookOptions:listLooks(value) }
  }

  async function update(projectCopy, recordUndo = true) {
    const previous = project
    projectCopy.title = previous.title
    if (previous.coverId) projectCopy.coverId = previous.coverId
    else delete projectCopy.coverId
    projectCopy.revision = previous.revision + 1
    projectCopy.updatedAt = Date.now()
    await library.save(projectCopy)
    project = projectCopy
    if (recordUndo) {
      undo = [...undo.slice(-15), previous]
      redo = []
    }
    publishProject()
  }

  async function importMediaPaths(paths, projectId) {
    ensureEditable()
    if (project.id !== projectId) throw Error('The active project changed.')
    const imported = await inspectMediaPaths(paths, media.probe)
    return serial(async () => {
      ensureEditable()
      if (project.id !== projectId) throw Error('The active project changed.')
      const next = copy(project)
      const results = []
      for (const item of imported) {
        if (item.failed) { results.push(item); continue }
        const knownAsset = next.assets.find(a => a.path === item.filename)
        if (knownAsset) { results.push({ id: knownAsset.id }); continue }
        const asset = { ...item.probe, id: randomUUID(), name: path.basename(item.filename), path: item.filename }
        next.assets.push(asset)
        results.push({ id: asset.id })
      }
      if (next.assets.length !== project.assets.length) await update(next)
      return results
    })
  }

  async function previewMedia({assetId,clipId}) {
    ensureProject()
    const activeId = project.id
    const view = draftView || project
    const clip = clipId && view.clips.find(item => item.id === clipId && item.assetId === assetId)
    const grade = clip?.grade
    const asset = view.assets.find(a => a.id === assetId)
    if (!asset) throw Error('Media not found.')
    const reverse = clip?.reversed ? reverseWindow(clip, transitions(view), asset.duration) : null
    if (clip?.reversed && !reverse) throw Error('The reversed clip lies outside the source media.')
    const audioOnly = Boolean(reverse && clip.kind === 'audio')
    const cache = assetId+'|'+JSON.stringify([grade || null, reverse, audioOnly])
    if (!previews.has(cache)) previews.set(cache, (async () => {
      try {
        const result = await media.preview(asset.path, asset, { grade, luts:view.luts, reverse, audioOnly })
        if (project?.id !== activeId || project.assets.find(a => a.id === assetId)?.path !== asset.path) {
          throw Error('The active media changed.')
        }
        const url = tokenFor(result.path)
        assetPaths.set(cache, url.split('/').at(-1))
        return { url, origin:result.origin || 0 }
      } catch (error) {
        if (project?.id === activeId && project.assets.find(a => a.id === assetId)?.path === asset.path) previews.delete(cache)
        throw error
      }
    })())
    return previews.get(cache)
  }

  function previewColor({clipId}) {
    ensureProject()
    const view = draftView || project
    const clip = view.clips.find(item => item.id === clipId && ['title','solid'].includes(item.kind))
    if (!clip) throw Error('Clip not found.')
    return applyColor(clip.grade, view.luts, clip.color || (clip.kind === 'title' ? '#ffffff' : '#263443'))
  }

  async function actualExport(snapshot, output, job) {
    job.signal.throwIfAborted()
    renderTask = job
    const { signal } = job
    send('movie:exportProgress', { phase: 'running', progress: 0 })
    try {
      const result = await media.render(snapshot, output, {
        signal, onProgress: progress => send('movie:exportProgress', { phase: 'running', progress })
      })
      send('movie:exportProgress', { phase: 'finished', path: output })
      return { ...result, path: output }
    } catch (error) {
      send('movie:exportProgress', signal.aborted ? { phase:'cancelled' } : { phase:'failed', message:error.message })
      throw error
    } finally {
      renderTask = undefined
    }
  }

  function planDescription(method, clip, projectCopy, removed = false) {
    const lane = projectCopy.tracks.find(t => t.id === clip?.trackId)?.name
    const translated = {
      add_clip: ['放入素材', 'Place media'], add_title: ['放入标题', 'Place title'], add_solid: ['放入色块', 'Place solid'],
      split_clip: ['切割', 'Split'], move_clip: ['移动', 'Move'], trim_clip: ['修剪', 'Trim'],
      delete_clips: ['移除或补齐间隙', 'Delete or close gap'], set_captions: ['放入字幕', 'Place subtitle'],
      set_audio: ['调节音频', 'Adjust audio'], set_track: ['调整轨道', 'Adjust track'],
      import_lut: ['导入 LUT','Import LUT'], set_grade: ['调整色彩','Color grade'],
      set_speed: ['调整速度','Set speed'], set_speed_ramp: ['设置变速曲线','Set speed ramp'],
      set_transition: ['配置转场','Set transition'],
      add_track: ['添加轨道', 'Add track'], set_sequence: ['调整画面规格', 'Adjust sequence']
    }
    const words = removed ? ['移除片段','Remove clip'] : (translated[method] ?? ['剪辑','Edit'])
    const label = words[settings.language === 'en' ? 1 : 0]
    return clip ? label + ' · ' + [lane, clip.start.toFixed(2) + 's', clip.text?.slice(0, 36)].filter(Boolean).join(' · ') : label
  }

  function editsBetween(before, after, method) {
    const audioImport = method === 'import_audio_asset' && before.assets.length !== after.assets.length
    const gradeImport = (before.luts?.length || 0) !== (after.luts?.length || 0)
    const structural = ['set_sequence','set_track','add_track'].includes(method) || gradeImport || audioImport ||
      JSON.stringify(before.captionStyle) !== JSON.stringify(after.captionStyle) ||
      before.tracks.find(t => t.kind==='caption')?.hidden !== after.tracks.find(t => t.kind==='caption')?.hidden
    const steps = []
    if (structural) {
      const label = audioImport
        ? (settings.language === 'zh' ? '导入音频' : 'Import audio') + ' · ' + after.assets.at(-1).name
        : planDescription(gradeImport ? 'import_lut' : method,null,after)
      steps.push({ method, barrier:true, label, structure:{
        tracks:after.tracks, width:after.width, height:after.height, fps:after.fps, luts:after.luts, captionStyle:after.captionStyle,
        ...(audioImport && { assets:after.assets }) } })
    }
    const old = new Map(before.clips.map(c => [c.id, c]))
    const now = new Map(after.clips.map(c => [c.id, c]))
    return steps.concat([...new Set([...old.keys(), ...now.keys()])].flatMap(clipId => {
      const previous = old.get(clipId)
      const clip = now.get(clipId)
      if (JSON.stringify(previous) === JSON.stringify(clip)) return []
      const target = clip || previous
      return [{ method, clip, previous, id: clipId, trackId: target.trackId, time: target.start,
        assetId: target.assetId, kind: target.kind, key: target.linkId || clipId,
        label: planDescription(method, target, after, !clip) }]
    }))
  }

  async function stageEdit(plan, method, args) {
    const next = copy(plan.draft)
    const result = await applyEdit(next, method, args)
    return recordPlanEdit(plan,method,next,result)
  }

  function recordPlanEdit(plan, method, next, result) {
    const tasks = editsBetween(plan.draft,next,method)
    if (plan.tasks.length + tasks.length > 2000) throw Error('The plan is too large.')
    plan.draft = next
    plan.tasks.push(...tasks)
    plan.steps.push(...tasks.map(task => task.label))
    publishCards()
    return { ...result, plan_id:plan.id, state:'draft', steps:plan.steps.length }
  }

  function schedule(tasks, concurrency) {
    const last = new Map()
    let barrier = -1
    return tasks.map((task, index) => {
      const resource = task.key ?? 'structure'
      const needs = new Set()
      if (barrier >= 0) needs.add(barrier)
      if (last.has(resource)) needs.add(last.get(resource))
      if (task.barrier) {
        for (const previous of last.values()) needs.add(previous)
        last.clear()
        barrier = index
      }
      last.set(resource, index)
      return { ...task, index, needs: [...needs], concurrency }
    })
  }

  function stageTask(target, task) {
    if (task.barrier) {
      Object.assign(target, copy(task.structure))
    } else {
      const index = target.clips.findIndex(c => c.id === task.id)
      if (index < 0 && task.clip) target.clips.push(copy(task.clip))
      if (index >= 0 && task.clip) target.clips[index] = copy(task.clip)
      if (index >= 0 && !task.clip) target.clips.splice(index, 1)
    }
  }

  function releaseTimeline(run) {
    if (editBatch !== run) return
    draftView = undefined
    editBatch = undefined
    send('movie:execution', false)
    publishProject()
  }

  async function executePlan(run) {
    const { plan, control, projectId } = run
    const executionSettings = { ...settings }
    editBatch = run
    draftView = copy(project)
    plan.phase = 'executing'
    plan.progress = { completed: 0, total: plan.tasks.length + plan.exports.length, activities: [] }
    const active = new Map()
    const complete = new Set()
    const tasks = schedule(plan.tasks, executionSettings.workers)
    const todo = [...tasks]
    const available = Array.from({ length: executionSettings.workers }, (_, i) => i)
    const running = new Set()
    let failure
    let committed = false
    const outputs = []
    const emitProgress = () => {
      plan.progress.activities = [...active.values()].map(t => t.label)
      publishCards()
    }
    const runTask = async (task, worker) => {
      active.set(worker, task)
      emitProgress()
      const wait = (task.kind === 'caption' ? 850 : task.method === 'add_clip' ? 1040 : 900) / executionSettings.speed
      const gesture = { id:task.id, method:task.method, kind:task.kind, assetId:task.assetId,
        trackId:task.trackId, time:task.time, label:task.label, worker, style:executionSettings.cursor, duration:wait }
      send('movie:gesture',{...gesture,phase:'begin'})
      await pause(Math.round(wait * .78), undefined, { signal: control.signal })
      stageTask(draftView, task)
      publishProject(false)
      send('movie:gesture',{...gesture,phase:'land'})
      await pause(Math.round(wait * .22), undefined, { signal: control.signal })
      complete.add(task.index)
      plan.progress.completed += 1
    }
    try {


      send('movie:execution', true)
      emitProgress()
      while (todo.length || running.size) {
        if (control.signal.aborted) throw (failure || control.signal.reason)
        const nextIndex = todo.findIndex(t => t.needs.every(key => complete.has(key)))
        if (available.length && nextIndex >= 0) {
          const [task] = todo.splice(nextIndex, 1)
          const worker = available.shift()
          const job = runTask(task, worker).catch(error => {
            failure = error
            control.abort(error)
          }).finally(() => {
            available.push(worker)
            active.delete(worker)
            running.delete(job)
            send('movie:gesture', { worker, phase: 'end' })
            emitProgress()
          })
          running.add(job)
        } else {
          if (!running.size) throw Error('The edit steps could not be scheduled.')
          await Promise.race(running)
        }
      }
      const snapshot = await serial(async () => {
        if (control.signal.aborted) throw (failure || control.signal.reason)
        if (project?.id !== projectId || project.revision !== plan.revision) throw Error('The timeline changed. Plan again.')
        draftView = undefined
        if (plan.tasks.length) await update(plan.draft)
        committed = plan.tasks.length > 0
        const snapshot = copy(project)
        releaseTimeline(run)
        return snapshot
      })
      for (const name of plan.exports) {
        if (control.signal.aborted) throw control.signal.reason
        outputs.push(await exportPlan(snapshot, name, control))
        plan.progress.completed += 1
        emitProgress()
      }
      plan.phase = 'finished'
      plan.message = (settings.language === 'zh' ? '已完成 ' + plan.steps.length + ' 步' : 'Completed ' + plan.steps.length + ' steps') +
        (outputs.length ? '\n' + outputs.map(output => output.path).join('\n') : '')
      plan.result = { committed, outputs }
    } catch (error) {
      control.abort()
      await Promise.allSettled(running)
      plan.phase = 'failed'
      plan.message = (committed && settings.language === 'zh' ? '剪辑已保存。' : committed ? 'The edit was saved. ' : '') +
        (error?.name === 'AbortError' ? (settings.language === 'zh' ? '已停止。' : 'Stopped.') : (error?.message || 'Editing stopped.'))
      if (outputs.length) plan.message += '\n' + outputs.map(output => output.path).join('\n')
      plan.result = { committed, outputs, error:plan.message }
    } finally {
      plan.draft = undefined
      delete plan.tasks
      delete plan.exports
      releaseTimeline(run)
      publishCards()
      planRuns.delete(plan.id)
    }
  }

  async function editHistory(isUndo) {
    return serial(async () => {
      ensureEditable()
      const from = isUndo ? undo : redo
      const to = isUndo ? redo : undo
      if (!from.length) return
      const current = project
      await update(copy(from.at(-1)), false)
      from.pop()
      to.push(current)
      publishProject()
    })
  }
  async function libraryAudioAsset(record, english) {
    const metadata = record.media ?? await media.probe(record.path)
    if (metadata.kind !== 'audio') throw Error('The library file is not playable audio.')
    return { ...metadata, id:randomUUID(), path:record.path,
      name:(!english && record.item.titleZh) || record.item.title, audioLibrary:audioCredit(record.item) }
  }

  function addLibraryAudio(target, asset) {
    const known = target.assets.find(existing => existing.path === asset.path)
    if (known) return {asset:known, added:false}
    target.assets.push(asset)
    return {asset, added:true}
  }

  async function acquireLibraryAudio({ ids, addToProject }) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 120 || ids.some(id => typeof id !== 'string' || id.length > 160)) {
      throw Error('Select up to 120 audio items.')
    }
    if (addToProject) ensureEditable()
    const activeId = project?.id
    const english = settings.language === 'en'
    const acquired = await Promise.all([...new Set(ids)].map(async id => {
      try {
        const record = await audioLibrary.download(id)
        return { id, ...(addToProject && { asset:await libraryAudioAsset(record,english) }) }
      } catch (error) { return { id, failed:error.message } }
    }))
    let added = 0
    let importError
    if (addToProject && acquired.some(item => item.asset)) {
      try {
        await serial(async () => {
          ensureEditable()
          if (project.id !== activeId) throw Error(english ? 'The project was switched. Audio remains in Downloads.' : '工程已切换，下载的音频仍可在「已下载」中找到。')
          const next = copy(project)
          for (const item of acquired) if (item.asset && addLibraryAudio(next,item.asset).added) added++
          if (added) await update(next)
        })
      } catch (error) { added = 0; importError = error.message }
    }
    return { results:acquired.map(({id,failed}) => ({id,failed})), added, importError }
  }

  function stopLibraryPreview() {
    audioPreviewSequence++
    if (audioPreviewHandle) handles.delete(audioPreviewHandle)
    audioPreviewHandle = undefined
  }

  async function previewLibraryAudio({ id }) {
    ensureProject()
    stopLibraryPreview()
    const sequence = audioPreviewSequence
    const record = await audioLibrary.preview(id)
    const playable = await media.preview(record.path,record.media)
    if (sequence !== audioPreviewSequence) return null
    const url = tokenFor(playable.path)
    audioPreviewHandle = url.split('/').at(-1)
    return {url}
  }

  let audioPreviewSequence=0,audioPreviewHandle
  async function applyEdit(next,method,args){
    if(method==='import_lut'||(method==='set_grade'&&path.isAbsolute(args.look||'')))throw Error('请使用编辑器导入 LUT。')
    return manageTimeline(next,method,args)
  }
  async function exportPlan(snapshot,name,control){
    if(renderTask)throw Error('已有导出任务。')
    await fs.mkdir(outputDir,{recursive:true})
    const filename=String(name||snapshot.title).replace(/[^a-z0-9\u4e00-\u9fff_-]/gi,'_').slice(0,60)
    return actualExport(snapshot,path.join(outputDir,filename+'-'+Date.now()+'.mp4'),control)
  }
  const report=plan=>({plan_id:plan.id,state:plan.phase,steps:plan.steps.length,progress:plan.progress,result:plan.result})
  function cancel(plan){
    if(plan.phase==='executing'){planRuns.get(plan.id)?.control.abort();return}
    if(!['planning','awaiting_confirmation'].includes(plan.phase))throw Error('当前计划已结束。')
    plan.phase='cancelled';plan.draft=null;plan.tasks=[];plan.exports=[];publishCards()
  }
  async function runTool(name,args={}){
    ensureProject()
    const plan=plans.get(args.plan_id)
    if(args.plan_id&&!plan)throw Error('计划已失效。')
    const view=plan?.draft||project
    switch(name){
      case 'get_project':return describeProject(view)
      case 'list_media':return {assets:view.assets.map(({id,name,kind,duration,width,height,fps,hasAudio})=>({asset_id:id,name,kind,duration,width,height,fps,has_audio:hasAudio}))}
      case 'list_looks':return listLooks(view)
      case 'get_edit_plan_status':return report(plan)
      case 'discard_edit_plan':cancel(plan);return report(plan)
      case 'begin_edit_plan':{
        ensureEditable()
        const goal=textValue(args.goal,300)
        if(!goal)throw Error('请说明剪辑目标。')
        if([...plans.values()].filter(p=>p.draft).length>=4)throw Error('请先处理已有草案。')
        while(plans.size>=16)plans.delete([...plans.values()].find(p=>!p.draft).id)
        const id=randomBytes(16).toString('hex')
        const next={id,goal,phase:'planning',revision:project.revision,draft:copy(project),steps:[],tasks:[],exports:[]}
        plans.set(id,next)
        return report(next)
      }
    }
    ensureEditable()
    if(plan?.phase!=='planning'||plan.revision!==project.revision)throw Error('请根据当前时间线重新规划。')
    if(name==='submit_edit_plan'){
      if(!plan.steps.length)throw Error('计划还没有步骤。')
      if([...plans.values()].some(p=>p.phase==='awaiting_confirmation'))throw Error('请先确认现有计划。')
      plan.phase='awaiting_confirmation'
      publishCards()
      reveal()
      return {...report(plan),message:'等待在 AIYOUcodex 内确认。'}
    }
    if(name==='export'){
      if(plan.exports.length)throw Error('一个计划只能导出一次。')
      plan.exports.push(textValue(args.name,60)||project.title)
      plan.steps.push('导出 MP4 · '+plan.exports[0])
      return report(plan)
    }
    if(!tools.some(t=>t.name===name))throw Error('未知工具。')
    return stageEdit(plan,name,args)
  }
  // Human action on the embedded review card. Deliberately absent from MCP.
  function review({id,action}){
    const plan=plans.get(id)
    if(!plan)throw Error('计划已失效。')
    if(action==='cancel'){cancel(plan);return report(plan)}
    ensureEditable()
    if(action!=='execute'||plan.phase!=='awaiting_confirmation'||renderTask)throw Error('此计划未就绪。')
    if(project.revision!==plan.revision)throw Error('时间线已修改，请取消旧计划并重新规划。')
    const run={plan,projectId:project.id,control:new AbortController()}
    planRuns.set(id,run)
    run.work=executePlan(run)
    return report(plan)
  }
  function sanitize(s){
    return {language:s.language==='en'?'en':'zh',agentProvider:'codex',workers:Math.max(1,Math.min(12,Math.round(s.workers)||6)),
      speed:[1,1.5,2,5].includes(+s.speed)?+s.speed:2,cursor:['arrow','compact','crosshair'].includes(s.cursor)?s.cursor:'arrow',follow:s.follow!==false}
  }
  const ready=fs.mkdir(root,{recursive:true,mode:0o700}).then(async()=>{
    try{settings=sanitize(JSON.parse(await fs.readFile(preferences,'utf8')))}catch{}
  })
  async function call(name,args={}){
    await ready
    if(disposed)throw Error('编辑器已关闭。')
    switch(name){
      case 'events':return events.splice(0)
      case 'session':publishCards();return editorProject(project)
      case 'getSettings':return settings
      case 'saveSettings':settings=sanitize(args);await atomicWrite(preferences,settings);return settings
      case 'listProjects':return library.list()
      case 'projectCover':return null
      case 'createProject':return serial(async()=>activate(await library.create(args.name)))
      case 'openProject':return serial(async()=>activate(await library.open(args.id)))
      case 'pickProject':{
        const [file]=await choose()
        if(!file)return
        if(!/\.aiyoumovie$/i.test(file))throw Error('请选择 .aiyoumovie 工程文件。')
        return serial(async()=>activate(await library.importFile(file)))
      }
      case 'saveProjectCopy':return serial(async()=>{
        ensureEditable()
        const next=copy(project)
        next.id=randomUUID();next.title+=' · 副本';next.updatedAt=Date.now()
        await library.save(next);return activate(next)
      })
      case 'renameProject':return serial(async()=>{
        const next=await library.open(args.id)
        const title=textValue(args.name,120)
        if(!title)throw Error('请输入名称。')
        next.title=title;await library.save(next)
        if(project?.id===next.id){project.title=title;publishProject()}
        return true
      })
      case 'projectHome':return serial(()=>activate(null))
      case 'edit':return serial(async()=>{
        ensureEditable()
        const next=copy(project)
        const result=await applyEdit(next,args.method,args.args||{})
        await update(next);return result
      })
      case 'undo':case 'redo':return editHistory(name==='undo')
      case 'review':return serial(()=>review(args))
      case 'previewMedia':return previewMedia(args)
      case 'previewColor':return previewColor(args)
      case 'searchAudioLibrary':return audioLibrary.search(args)
      case 'acquireLibraryAudio':return acquireLibraryAudio(args)
      case 'previewLibraryAudio':return previewLibraryAudio(args)
      case 'stopLibraryPreview':return stopLibraryPreview()
      case 'importMedia':{
        ensureEditable();const id=project.id
        const selected=await choose(true)
        return selected.length?importMediaPaths(selected,id):[]
      }
      case 'pickLut':{
        ensureEditable();const id=project.id
        const [file]=await choose()
        if(!file)return
        if(!/\.cube$/i.test(file)||(await fs.stat(file)).size>9*1024*1024)throw Error('请选择有效的 .cube 文件。')
        const cubeText=await fs.readFile(file,'utf8')
        return serial(async()=>{
          ensureEditable();if(project.id!==id)throw Error('工程已切换。')
          const next=copy(project)
          const result=manageTimeline(next,'import_lut',{filename:file,cubeText})
          if(args.clipId)manageTimeline(next,'set_grade',{clip_ids:[args.clipId],look:result.look,enabled:true})
          await update(next);return result
        })
      }
      case 'exportVideo':ensureEditable();return exportPlan(copy(project),project.title,new AbortController())
      case 'cancelExport':renderTask?.abort();return
      case 'exportFolder':return exec(win?'explorer.exe':'/usr/bin/open',[outputDir]).then(()=>true)
      case 'hideAgent':case 'agentBounds':return
      default:throw Error('当前内嵌版暂不支持该操作。')
    }
  }
  async function request({route,method,headers={},body}){
    const reply=(data,mime,status=200,extra={})=>({body:data,status,headers:{'content-type':mime,'cache-control':'no-store','x-content-type-options':'nosniff',...extra}})
    const pathname=route.split('?')[0]
    if(method==='POST'&&pathname==='/rpc'){
      let message
      try{
        const payload=JSON.parse(String(body))
        const value=await call(payload.name,payload.args)
        message={value}
      }catch(error){message={error:error.code==='ENOENT'?'未找到文件或 FFmpeg / FFprobe，请检查本机媒体工具。':error.message}}
      return reply(Buffer.from(JSON.stringify(message)),'application/json')
    }
    if(method!=='GET'&&method!=='HEAD')return reply(Buffer.alloc(0),'text/plain',405)
    const key=pathname.slice(7)
    if(pathname.startsWith('/media/')&&handles.has(key)){
      const file=handles.get(key)
      const handle=await fs.open(file)
      try{
        const {size}=await handle.stat()
        const range=/^bytes=(\d+)-(\d*)$/i.exec(headers.Range||headers.range||'')
        const start=Number(range?.[1]||0)
        const end=Math.min(size-1,Number(range?.[2]||size-1),start+1024*1024-1)
        if(start>end||!Number.isSafeInteger(start))return reply(Buffer.alloc(0),'text/plain',416)
        const data=Buffer.alloc(method==='HEAD'?0:end-start+1)
        if(data.length)await handle.read(data,0,data.length,start)
        const partial=!!range||end<size-1
        const type={'.mp4':'video/mp4','.m4a':'audio/mp4','.mp3':'audio/mpeg','.wav':'audio/wav','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'}[path.extname(file).toLowerCase()]||'application/octet-stream'
        return reply(data,type,partial?206:200,{'accept-ranges':'bytes','content-length':String(end-start+1),...(partial?{'content-range':'bytes '+start+'-'+end+'/'+size}:{})})
      }finally{await handle.close()}
    }
    const file=pathname==='/'?'index.html':pathname.slice(1)
    if(!['index.html','app.js','host.js','temporal.js','style.css','brand.png'].includes(file))return reply(Buffer.alloc(0),'text/plain',404)
    const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.png':'image/png'}[path.extname(file)]
    return reply(await fs.readFile(path.join(__dirname,'renderer',file)),mime)
  }
  async function dispose(){
    disposed=true
    for(const run of planRuns.values())run.control.abort()
    renderTask?.abort()
    await Promise.allSettled([...planRuns.values()].map(run=>run.work))
    await tail
    await disconnect()
    events.length=0;handles.clear();plans.clear();previews.clear();project=null;undo=[];redo=[]
  }
  return {request,call,dispose,trim(){handles.clear();previews.clear();assetPaths.clear();events.length=0},get busy(){return !!(editBatch||renderTask||[...plans.values()].some(p=>p.draft))},get active(){return !!project}}
}
module.exports={createEditor}
