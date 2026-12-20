'use strict'
const $ = id => document.getElementById(id)
const temporal = globalThis.MovieTemporal
const labels = {
  projects: ['项目','Projects'], projectsDescription: ['新建或打开已有工程，编辑会自动保存。','Create or open a project. Edits are saved automatically.'],
  newProject: ['新建项目','New Project'], openProject: ['打开项目文件','Open Project File'], saveCopy: ['另存工程','Save Project Copy'], noProjects: ['还没有工程。','No projects yet.'],
  unavailable: ['文件暂不可用','File unavailable'], projectName: ['项目名称','Project name'],
  projectActions: ['项目操作','Project actions'], renameProject: ['重命名','Rename'], setProjectCover: ['设置封面','Set Cover'],
  resetProjectCover: ['恢复自动封面','Restore Automatic Cover'], deleteProject: ['删除项目','Delete Project'],
  agent: ['Agent','Agent'], export: ['导出','Export'], media: ['素材','Media'], import: ['导入','Import'], searchMedia: ['搜索素材','Search media'],
  audioBgm: ['BGM','BGM'], audioSfx: ['音效','SFX'], audioViews: ['素材库分类','Library views'],
  audioQuery: ['搜索标题、情绪或音效','Search title, mood, or sound'], audioSearch: ['搜索','Search'],
  audioSource: ['音频来源','Audio source'], audioCatalog: ['精选库','Curated'], audioCommons: ['维基共享','Wikimedia'], audioDownloaded: ['已下载','Downloaded'],
  audioCategory: ['分类','Category'], audioAll: ['全部分类','All categories'], audioMore: ['加载更多','Load more'],
  audioDownload: ['下载','Download'], audioImport: ['导入素材','Add to media'], audioPreview: ['试听','Preview'],
  audioCredit: ['复制署名','Copy credit'], audioSourcePage: ['原始来源','Source page'], audioCopied: ['已复制署名','Attribution copied'],
  audioProcessing: ['正在下载所选音频…','Downloading selected audio…'],
  audioSearchWait: ['正在搜索音频…','Searching audio…'], audioEnterQuery: ['输入关键词搜索维基共享音频','Enter keywords to search Wikimedia Commons'],
  audioNotFound: ['没有匹配的音频','No matching audio'], audioPreviewFailed: ['无法播放该音频','Unable to play this audio'],
  audioPreviewWait: ['正在准备试听…','Preparing audio preview…'], audioSelectionLimit: ['一次最多选择 120 首音频','Select up to 120 audio items at a time'],
  audioDownloadFailed: ['下载失败','Download failed'],
  program: ['节目','Program'], source: ['源素材','Source'], sequence: ['序列','Sequence'], noMedia: ['导入本地视频、图片或音频。','Import local video, image, or audio.'],
  blankProgram: ['把素材拖到时间轴开始剪辑','Drag media to the timeline to start editing'], blankSource: ['从素材库选择素材','Select a library asset'],
  previewImport: ['导入素材','Import Media'], previewImportHint: ['拖入视频、音频或图片','Drop video, audio or images here'],
  loadingMedia: ['正在准备预览…','Preparing preview…'], previewFailed: ['无法预览。可在素材属性中重新链接文件。','Preview unavailable. Relink the asset in its properties.'],
  audioSelected: ['音频素材','Audio source'], saved: ['已自动保存','Autosaved'], editing: ['Agent 正在剪辑','Agent is editing'], play: ['播放','Play'], pause: ['暂停','Pause'],
  undo: ['撤销','Undo'], redo: ['重做','Redo'], split: ['切割','Split'], delete: ['删除','Delete'], title: ['标题','Title'], caption: ['字幕','Caption'],
  videoTrack: ['+ 视频轨','+ Video Track'], audioTrack: ['+ 音轨','+ Audio Track'], fit: ['适应','Fit'],
  toggleInspector: ['属性','Inspector'],
  closeAgent: ['收起 Agent','Close Agent'],
  cancelDownload: ['取消下载','Cancel Download'],
  exportCancelled: ['导出已取消','Export cancelled'],
  expand: ['放大','Expand'], restore: ['还原','Restore'], settings: ['设置','Settings'], language: ['界面语言','Interface language'],
  signOut: ['退出账号','Sign out'],
  closeSettings: ['关闭设置','Close Settings'], settingsGeneral: ['常规','General'], settingsAccount: ['账号','Account'],
  settingsSkills: ['默认剪辑 Skills','Default editing Skills'],
  settingsSkillsHelp: ['从官方服务检查和更新默认剪辑 Skills。','Check for default editing Skills from the release service.'],
  updateDefaultSkills: ['更新 Skills','Update Skills'], updatingDefaultSkills: ['正在更新 Skills…','Updating Skills…'],
  skillsRefreshRelease: ['Skills 版本','Skills release'], skillsRefreshCache: ['已缓存，打开工程后使用。','Cached for the next project.'],
  skillsRefreshInstalled: ['已更新','Updated'], skillsRefreshPresent: ['已是最新','Already current'],
  skillsRefreshUnavailable: ['暂不可用','Unavailable'],
  settingsUpdates: ['软件更新','Software Updates'], settingsVersion: ['当前版本','Installed version'],
  checkApplicationUpdate: ['检查更新','Check for Updates'], checkingApplicationUpdate: ['正在检查更新…','Checking for updates…'],
  installApplicationUpdate: ['下载并安装','Download and Install'], downloadingApplicationUpdate: ['正在下载更新','Downloading update'],
  applicationUpdateAvailable: ['可更新到','Update available'],
  applicationUpToDate: ['已是最新版本。','You’re up to date.'],
  applicationInstallerOpened: ['已启动安装程序。','Installer opened.'],
  applicationUpdateUnavailable: ['此平台暂不支持应用内更新。','In-app updates are unavailable on this platform.'],
  cursorStyle: ['光标样式','Cursor style'], arrow: ['彩色箭头','Color arrow'], compact: ['精简箭头','Compact arrow'], crosshair: ['十字准星','Crosshair'],
  workers: ['并行光标数','Concurrent cursors'], speed: ['执行速度','Execution speed'], follow: ['时间轴跟随','Follow timeline'],
  apply: ['应用','Apply'], cancel: ['取消','Cancel'], exportFolder: ['打开导出目录','Open Exports'], exportComplete: ['已导出','Exported'], exporting: ['正在导出','Exporting'],
  width: ['宽度','Width'], height: ['高度','Height'], fps: ['帧率','Frame rate'], start: ['开始时间（秒）','Start (s)'],
  end: ['结束时间（秒）','End (s)'], duration: ['时长（秒）','Duration (s)'], text: ['文字','Text'],
  gain: ['音量（dB）','Gain (dB)'], fadeIn: ['淡入（秒）','Fade in (s)'], fadeOut: ['淡出（秒）','Fade out (s)'],
  editAudio: ['应用音量与淡变','Apply Gain and Fades'], editTiming: ['应用时间','Apply Timing'], addToTimeline: ['放到播放头','Add at Playhead'],
  relink: ['重新链接','Relink'], create: ['创建','Create'], video: ['视频','Video'], image: ['图片','Image'], audio: ['音频','Audio'],
  clip: ['片段','Clip'], solid: ['色块','Solid'], muted: ['静音','Mute'], hidden: ['隐藏','Hide'], locked: ['锁定','Lock'],
  importFailed: ['未能导入','Could not import'],
  importLimit: ['一次最多可拖入 256 个素材文件。','Drop up to 256 media files at a time.'],
  skillAdded: ['已导入 Skill，可在 DSH 输入区选择','Skill imported. Select it in the DSH composer.'],
  speechLanguage: ['语音转写语言','Speech recognition language'], detectSpeech: ['自动识别','Auto-detect'],
  transcript: ['语音转写','Transcribe Speech'], transcribing: ['正在转写','Transcribing'],
  downloadingSpeech: ['正在下载离线语音模型','Downloading the offline speech model'],
  noSpeech: ['未识别到语音','No speech detected'], autoCaptions: ['语音转字幕','Speech to Captions'],
  correctCaption: ['校正字幕','Correct Caption'], captionStyle: ['字幕样式','Caption Style'], captionSize: ['字号（1080p）','Size (1080p)'],
  captionPosition: ['垂直位置（0–1）','Vertical Position (0–1)'], wordHighlight: ['逐字高亮','Word Highlight'],
  grade: ['调色','Color Grade'], look: ['色彩预设 / LUT','Look / LUT'], noLook: ['无','None'],
  loadLut: ['载入 .cube LUT','Load .cube LUT'], exposure:['曝光（档）','Exposure (stops)'], contrast:['对比度','Contrast'],
  saturation:['饱和度','Saturation'], temperature:['色温','Temperature'], tint:['色调','Tint'],
  shadows:['阴影','Shadows'], midtones:['中间调','Midtones'], highlights:['高光','Highlights'], intensity:['预设强度','Look Intensity'],
  gradeEnable:['启用调色','Enable Grade'], speedRamp:['变速曲线','Speed Ramp'], clipSpeed:['播放倍率','Playback Speed'],
  centerSpeed:['中心倍率','Center Speed'], aroundSpeed:['前后倍率','Outer Speed'], rampFrom:['进入中心倍率（源秒）','Reach Center Speed (source s)'],
  rampTo:['离开中心倍率（源秒）','Leave Center Speed (source s)'], ease:['缓动时长（源秒）','Ease (source s)'],
  applyRamp:['应用曲线','Apply Ramp'], removeRamp:['移除曲线','Remove Ramp'],
  transition:['转场','Transition'], dissolve:['叠化','Dissolve'], dipToBlack:['淡黑','Dip to Black'], wipe:['擦除','Wipe'],
  transitionDuration:['时长（秒）','Duration (s)'],
  failed: ['操作失败','Operation failed']
}
let settings = { language: 'zh', workers: 6, speed: 2, cursor: 'arrow', follow: true, agentProvider: 'codex' }
let settingsOverview
let settingsDshStatus
let settingsSkillResult
let importedSkillName
let settingsAppOffer
let settingsAppProgress = 0
let settingsInstallerOpened = false
const settingsTasks = new Set()
const settingsErrors = new Map()
let current, sourceAsset, selectedClip, clipDrag, navAt = 0
let followAt = -Infinity
let mode = 'program'
let position = 0
let playing = false
let playTime = 0
let playFrom = 0
let busy = false
let zoom = 48
let noticeTimer
let action
let projectListGeneration = 0
let coverObserver
let pendingCovers = []
let coversInFlight = 0
let hasUndo = false
let hasRedo = false
let editorReady = false
let transitionCache
let projectedTransitions = []
let speaking = false
const audioCategories = {
  suspense:['悬疑','Suspense'], action:['动作','Action'], sad:['悲伤','Sad'], romance:['温情','Warm'],
  comedy:['轻喜剧','Comedy'], ambient:['氛围','Ambient'], uplifting:['振奋','Uplifting'],
  transition:['转场','Transition'], impact:['冲击','Impact'], foley:['拟音','Foley'],
  interface:['界面','Interface'], sting:['提示音','Sting'], ambience:['环境音','Ambience']
}
const audioView = { kind:'media', items:[], categories:[], selected:new Set(), failures:new Map(), generation:0,
  previewRequest:0, status:'', busy:false, searching:false, next:null }
const rows = new Map()
const previewCache = new Map()
const visual = new Map()
const gestures = new Map()
const glowTimers = new Map()
const inspectorSections = new Set(['grade','speedRamp','transition'])
const colors = ['#7ed5f5','#ffb381','#89e4b0','#f8c768','#efa7e1','#c4b2ff','#7bd8d3','#ff9f9e','#aeeb76','#f5be90','#99bdf8','#e7db74','#a7efcf','#f3b1b1','#d2b5ff','#f2dfae']
const pxLeft = 86
const clamp = (n, lo, hi) => Math.min(Math.max(n, lo), hi)
const t = key => labels[key]?.[settings.language === 'en' ? 1 : 0] ?? key
const call = (name, args) => window.movie.call(name, args)
const end = clip => clip.start + clip.duration
const total = () => mode === 'source' ? (sourceAsset?.duration || (sourceAsset?.kind === 'image' ? 5 : 0))
  : current?.clips.reduce((value, clip) => Math.max(value, end(clip)), 0) || 0
const frame = seconds => Math.round(seconds * current.fps) / current.fps
const byId = id => current?.assets.find(asset => asset.id === id)
const picked = () => current?.clips.find(clip => clip.id === selectedClip)
const isEditing = () => !$('editor').hidden
const display = (tag, className, value = '') => {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.textContent = value
  return node
}

const errorMessage = error => String(error?.message || error || t('failed')).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
const report = error => notify(errorMessage(error))
function notify(message) {
  const box = $('notice')
  box.textContent = message
  box.hidden = false
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { box.hidden = true }, 5800)
}
function listen(id, event, run) {
  $(id).addEventListener(event, e => {
    Promise.resolve().then(() => run(e)).catch(report)
  })
}
function drawerBounds() {}
function localize() {
  document.documentElement.lang = settings.language === 'zh' ? 'zh-Hans' : 'en'
  document.querySelectorAll('[data-i]').forEach(element => { element.textContent = t(element.dataset.i) })
  document.querySelectorAll('[data-placeholder]').forEach(element => { element.placeholder = t(element.dataset.placeholder) })
  $('closeSettings').setAttribute('aria-label', t('closeSettings'))
  for (const id of ['libraryViews','audioQuery','audioSource','audioCategory','audioPlayer']) {
    $(id).setAttribute('aria-label', t(id === 'libraryViews' ? 'audioViews' : id === 'audioPlayer' ? 'audioPreview' : id))
  }
  if (audioView.kind !== 'media') {
    drawAudioCategories()
    drawAudioResults()
  }
  if (isEditing()) return Promise.resolve(redraw())
  else return list()
}

function showHome() {
  pause()
  if (audioView.kind !== 'media') void switchLibrary('media')
  $('codexPlan').hidden = true
  $('home').hidden = false
  $('editor').hidden = true
  document.querySelector('.toolbar').hidden = $('home').hidden === false
  $('showProjects').hidden = true
  $('saveCopy').hidden = true
  $('exportVideo').hidden = true
  $('toggleAgent').hidden = true
  $('projectName').textContent = ''
  $('saveState').textContent = ''
  document.title = 'AIYOUMOVIE'
  return list()
}

function loadQueuedCovers() {
  while (coversInFlight < 2 && pendingCovers.length) {
    const { id, card, artwork } = pendingCovers.shift()
    if (!card.isConnected || $('home').hidden) continue
    coversInFlight++
    call('projectCover', { id }).then(url => {
      if (!url || !card.isConnected || $('home').hidden) return
      const image = display('img','')
      image.alt = ''
      image.decoding = 'async'
      image.addEventListener('load',() => artwork.classList.add('has-image'),{once:true})
      image.addEventListener('error',() => image.remove(),{once:true})
      image.src = url
      artwork.append(image)
    }).catch(() => { /* Keep the neutral placeholder if the source is unavailable. */ }).finally(() => {
      coversInFlight--
      loadQueuedCovers()
    })
  }
}

function addProjectMenu(card, entry) {
  const trigger = display('button','project-menu-trigger','⋯')
  trigger.type = 'button'
  trigger.title = t('projectActions')
  trigger.setAttribute('aria-label', t('projectActions') + ' · ' + entry.title)
  trigger.setAttribute('aria-expanded','false')

  const menu = display('div','project-menu')
  menu.id = 'project-actions-' + entry.id
  menu.setAttribute('popover','auto')
  trigger.setAttribute('popovertarget',menu.id)
  menu.addEventListener('toggle',event => {
    const shown = event.newState === 'open'
    trigger.setAttribute('aria-expanded',String(shown))
    if (!shown) return
    const bounds = trigger.getBoundingClientRect()
    const { width, height } = menu.getBoundingClientRect()
    menu.style.left = Math.max(8,Math.min(innerWidth - width - 8,bounds.right - width)) + 'px'
    menu.style.top = Math.max(8,bounds.bottom + height + 14 < innerHeight ? bounds.bottom + 6 : bounds.top - height - 6) + 'px'
    menu.querySelector('button')?.focus()
  })
  function item(label, run, disabled = false) {
    const button = display('button','',t(label))
    button.type = 'button'
    button.disabled = disabled
    button.addEventListener('click',() => {
      menu.hidePopover()
      trigger.focus()
      Promise.resolve().then(run).catch(report)
    })
    menu.append(button)
  }
  item('renameProject',() => showInput('renameProject',[['projectName','text',entry.title]],async data => {
    if (await call('renameProject',{id:entry.id,name:data.projectName})) await list()
  }))
  card.append(trigger,menu)
}

async function list() {
  const generation = ++projectListGeneration
  const projects = await call('listProjects')
  if ($('home').hidden || generation !== projectListGeneration) return
  const listView = $('projectList')
  coverObserver?.disconnect()
  pendingCovers = []
  coverObserver = new IntersectionObserver(records => {
    if (generation !== projectListGeneration || $('home').hidden) return
    for (const record of records) {
      if (!record.isIntersecting) continue
      const card = record.target
      coverObserver.unobserve(card)
      pendingCovers.push({ id:card.dataset.projectId, card, artwork:card.querySelector('.project-cover') })
    }
    loadQueuedCovers()
  },{ root:$('home'), rootMargin:'96px 0px', threshold:0 })
  listView.replaceChildren()
  if (!projects.length) listView.append(display('div','empty',t('noProjects')))
  for (const entry of projects) {
    const card = display('article','project-card')
    card.dataset.projectId = entry.id
    const open = display('button','project-open')
    open.type = 'button'
    open.disabled = !!entry.unavailable
    open.title = entry.title
    open.setAttribute('aria-label',entry.title)
    const artwork = display('span','project-cover')
    const film = display('span','project-film')
    film.setAttribute('aria-hidden','true')
    artwork.append(film)
    const date = entry.updatedAt ? new Date(entry.updatedAt).toLocaleString(document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' }) : ''
    const details = display('span','project-details')
    details.append(display('strong','',entry.title),display('span','project-stat',entry.unavailable ? t('unavailable') : date))
    open.append(artwork,details)
    open.addEventListener('click',() => call('openProject',{ id:entry.id }).then(activate).catch(report))
    card.append(open)
    if (!entry.unavailable) addProjectMenu(card,entry)
    listView.append(card)
    if (!entry.unavailable) coverObserver.observe(card)
  }
}

function activate(project) {
  if (!project) return
  pause()
  if (project.id !== current?.id || !isEditing()) {
    const inspectorToggle = $('showInspectorPanel')
    if (inspectorToggle) inspectorToggle.checked = false
    if (audioView.kind !== 'media') void switchLibrary('media')
    position = 0
    selectedClip = undefined
    sourceAsset = undefined
    previewCache.clear()
    clearVisual()
  }
  current = project
  mode = 'program'
  coverObserver?.disconnect()
  pendingCovers = []
  $('home').hidden = true
  $('editor').hidden = false
  document.querySelector('.toolbar').hidden = $('home').hidden === false
  $('showProjects').hidden = false
  $('saveCopy').hidden = false
  $('toggleAgent').hidden = false
  $('exportVideo').hidden = false
  $('timeline').scrollTo(0, 0)
  redraw()
}

function formatTime(seconds, frames = false) {
  const whole = Math.max(0, Math.floor(seconds))
  const mins = String(Math.floor(whole / 60)).padStart(2,'0')
  const secs = String(whole % 60).padStart(2,'0')
  if (!frames) return mins + ':' + secs
  return mins + ':' + secs + ':' + String(Math.floor((seconds - whole) * (current?.fps || 30))).padStart(2,'0')
}
function clipName(clip) {
  return byId(clip.assetId)?.name || clip.text || t(clip.kind) || t('clip')
}

function drawLibrary() {
  const results = $('assetList')
  const query = $('searchMedia').value.toLowerCase()
  results.replaceChildren()
  const assets = current.assets.filter(asset => asset.name.toLowerCase().includes(query))
  if (!assets.length && !query) results.append(display('p','empty',t('noMedia')))
  for (const asset of assets) {
    const row = display('div','asset' + (asset.id === sourceAsset?.id ? ' active' : ''))
    row.dataset.asset = asset.id
    row.draggable = !busy
    row.tabIndex = 0
    row.role = 'button'
    row.title = asset.name
    const info = display('div')
    info.append(display('strong','',asset.name), display('small','',t(asset.kind) + (asset.duration > 0 ? ' · ' + formatTime(asset.duration) : '')))
    row.append(display('span','asset-mark',{video:'▷',audio:'♫',image:'▧'}[asset.kind]),info)
    const inspect = () => { sourceAsset = asset; selectedClip = undefined; changeMode('source'); drawLibrary(); drawInspector() }
    row.addEventListener('click', inspect)
    row.addEventListener('keydown', event => {
      if (['Enter',' '].includes(event.key)) { event.preventDefault(); inspect() }
    })
    row.addEventListener('dragstart', event => {
      if (busy) { event.preventDefault(); return }
      event.dataTransfer.setData('application/x-aiyoumovie-asset', asset.id)
      event.dataTransfer.effectAllowed = 'copy'
    })
    results.append(row)
  }
}

function stopLibraryPlayback() {
  audioView.previewRequest++
  const player = $('audioPlayer')
  player.pause()
  player.removeAttribute('src')
  player.hidden = true
  player.load()
  void call('stopLibraryPreview').catch(report)
}

function switchLibrary(kind) {
  if (audioView.kind === kind) return
  if (audioView.kind !== 'media') stopLibraryPlayback()
  audioView.kind = kind
  audioView.generation++
  audioView.items = []
  audioView.categories = []
  audioView.selected.clear()
  audioView.failures.clear()
  audioView.status = ''
  audioView.next = null
  audioView.searching = false
  for (const view of ['media','bgm','sfx']) $(view + 'Tab').setAttribute('aria-pressed',view === kind)
  const showMedia = kind === 'media'
  for (const id of ['assetList','mediaSearchFooter','importMedia']) $(id).hidden = !showMedia
  $('audioPanel').hidden = showMedia
  if (showMedia) {
    if (current) drawLibrary()
    return
  }
  $('audioQuery').value = ''
  $('audioSource').value = 'catalog'
  drawAudioCategories()
  return loadLibraryAudio()
}

function drawAudioCategories() {
  const field = $('audioCategory')
  const value = field.value
  const all = display('option','',t('audioAll'))
  all.value = ''
  field.replaceChildren(all)
  for (const category of audioView.categories) {
    const option = display('option','',audioCategories[category]?.[settings.language === 'en' ? 1 : 0] || category)
    option.value = category
    field.append(option)
  }
  field.value = audioView.categories.includes(value) ? value : ''
  field.hidden = $('audioSource').value === 'commons' || !audioView.categories.length
}

function audioToolbar() {
  const empty = !audioView.selected.size
  $('audioDownload').disabled = audioView.busy || empty
  $('audioImport').disabled = audioView.busy || busy || empty
  $('audioMore').disabled = audioView.searching
  $('audioMore').hidden = audioView.next === null
  $('audioStatus').textContent = audioView.busy ? t('audioProcessing') : t(audioView.status)
}

async function loadLibraryAudio(append = false) {
  if (audioView.kind === 'media' || (append && (audioView.searching || audioView.next === null))) return
  const generation = ++audioView.generation
  const source = $('audioSource').value
  const query = append ? audioView.query : $('audioQuery').value.trim()
  const category = source === 'commons' ? '' : $('audioCategory').value
  if (!append) audioView.query = query
  const offset = append ? audioView.next : 0
  if (!append) {
    audioView.items = []
    audioView.selected.clear()
    audioView.failures.clear()
    audioView.next = null
    $('audioResults').scrollTop = 0
  }
  const needsQuery = source === 'commons' && !query
  audioView.searching = !needsQuery
  audioView.status = needsQuery ? 'audioEnterQuery' : 'audioSearchWait'
  drawAudioResults()
  if (needsQuery) {
    drawAudioCategories()
    return
  }
  try {
    const result = await call('searchAudioLibrary',{ kind:audioView.kind,query,source,category,offset })
    if (generation !== audioView.generation) return
    const existing = new Set(audioView.items.map(item => item.id))
    audioView.items.push(...result.items.filter(item => !existing.has(item.id)))
    audioView.categories = result.categories || []
    audioView.next = result.nextOffset
    audioView.status = audioView.items.length ? '' : 'audioNotFound'
    drawAudioCategories()
  } catch (error) {
    if (generation !== audioView.generation) return
    audioView.status = 'failed'
    report(error)
  } finally {
    if (generation === audioView.generation) {
      audioView.searching = false
      drawAudioResults()
    }
  }
}

async function listenToLibraryAudio(id) {
  const request = ++audioView.previewRequest
  const player = $('audioPlayer')
  player.pause()
  player.removeAttribute('src')
  player.hidden = true
  audioView.status = 'audioPreviewWait'
  audioToolbar()
  try {
    const result = await call('previewLibraryAudio',{id})
    if (request !== audioView.previewRequest || !result) return
    player.src = result.url
    player.hidden = false
    audioView.status = ''
    await player.play()
  } catch {
    if (request === audioView.previewRequest) audioView.status = 'audioPreviewFailed'
  } finally {
    if (request === audioView.previewRequest) audioToolbar()
  }
}

async function copyLibraryCredit(args) {
  await call('useLibraryAudioCredit',args)
  notify(t('audioCopied'))
}

function drawAudioResults() {
  const list = $('audioRows')
  list.replaceChildren()
  for (const item of audioView.items) {
    const row = display('li','audio-item')
    const checkbox = display('input')
    checkbox.type = 'checkbox'
    const title = (settings.language !== 'en' && item.titleZh) || item.title
    checkbox.checked = audioView.selected.has(item.id)
    checkbox.setAttribute('aria-label',title)
    checkbox.addEventListener('change',() => {
      if (checkbox.checked && audioView.selected.size >= 120) {
        checkbox.checked = false
        notify(t('audioSelectionLimit'))
        return
      }
      if (checkbox.checked) audioView.selected.add(item.id)
      else audioView.selected.delete(item.id)
      audioToolbar()
    })
    const info = display('div','audio-info')
    const head = display('strong','',title)
    head.title = title
    const summary = [item.author,item.license,item.duration > 0 ? formatTime(item.duration) : '',
      item.downloaded ? t('audioDownloaded') : ''].filter(Boolean).join(' · ')
    const detail = display('small','',summary)
    detail.title = [item.source,summary,item.attribution].filter(Boolean).join(' · ')
    if (audioView.failures.has(item.id)) {
      detail.textContent += ' · ' + t('audioDownloadFailed')
      detail.title += '\n' + audioView.failures.get(item.id)
    }
    const controls = display('div','audio-item-actions')
    for (const [label,run] of [
      ['audioPreview',() => listenToLibraryAudio(item.id)],
      ['audioCredit',() => copyLibraryCredit({id:item.id})],
      ['audioSourcePage',() => call('useLibraryAudioCredit',{id:item.id,action:'source'})]
    ]) {
      const button = display('button','',t(label))
      button.title = t(label)
      button.addEventListener('click',() => { void run().catch(report) })
      controls.append(button)
    }
    info.append(head,detail,controls)
    row.append(checkbox,info)
    list.append(row)
  }
  audioToolbar()
}

async function collectLibraryAudio(addToProject) {
  if (audioView.busy || !audioView.selected.size || (addToProject && busy)) return
  const kind = audioView.kind
  const generation = audioView.generation
  audioView.busy = true
  audioToolbar()
  try {
    const batch = await call('acquireLibraryAudio',{ids:[...audioView.selected],addToProject})
    if (kind === audioView.kind && generation === audioView.generation) {
      for (const result of batch.results) {
        const item = audioView.items.find(entry => entry.id === result.id)
        if (result.failed) {
          audioView.failures.set(result.id,result.failed)
        } else {
          audioView.failures.delete(result.id)
          if (!batch.importError) audioView.selected.delete(result.id)
          if (item) item.downloaded = true
        }
      }
    }
    const failed = batch.results.filter(result => result.failed).length
    const ready = batch.results.length - failed
    const summary = settings.language === 'en'
      ? ready + ' available' + (addToProject ? ' · ' + batch.added + ' added' : '') + (failed ? ' · ' + failed + ' failed' : '')
      : ready + ' 项已下载' + (addToProject ? ' · 已导入 ' + batch.added + ' 项' : '') + (failed ? ' · ' + failed + ' 项失败' : '')
    if (generation === audioView.generation) audioView.status = batch.importError || summary
    else notify(batch.importError || summary)
  } finally {
    audioView.busy = false
    drawAudioResults()
  }
}

function manual(method, args = {}) {
  if (busy) return
  return call('edit', { method, args })
}

function drawInspector() {
  const area = $('inspectorFields')
  const clip = picked()
  area.replaceChildren()
  const field = (name, value, properties = {}) => {
    const input = display('input')
    input.type = 'number'
    input.value = value
    input.step = properties.step || 'any'
    input.disabled = busy
    if (properties.min !== undefined) input.min = properties.min
    if (properties.max !== undefined) input.max = properties.max
    input.id = 'inspector-' + name
    const label = display('label','',t(name))
    label.htmlFor = input.id
    const parent = properties.parent || area
    parent.append(label,input)
    return input
  }
  let group = area
  const section = key => {
    const details = display('details','effect-section')
    details.open = inspectorSections.has(key)
    details.append(display('summary','',t(key)))
    details.addEventListener('toggle',() => details.open ? inspectorSections.add(key) : inspectorSections.delete(key))
    area.append(details)
    group = details
    return details
  }
  const selectField = (name, options, selected) => {
    const control = display('select')
    control.id = 'inspector-' + name
    const label = display('label','',t(name))
    label.htmlFor = control.id
    control.disabled = busy
    for (const [value,title] of options) {
      const item = display('option','',title)
      item.value = value
      control.append(item)
    }
    control.value = selected
    group.append(label,control)
    return control
  }
  const switchField = (name,on) => {
    const label = display('label','switch-field')
    const input = display('input')
    input.type = 'checkbox'
    input.disabled = busy
    input.checked = !!on
    label.append(input,display('span','',t(name)))
    group.append(label)
    return input
  }
  const apply = (label, operation) => {
    const control = display('button','',t(label))
    control.disabled = busy
    control.addEventListener('click', () => Promise.resolve().then(operation).catch(report))
    const wrapper = display('div','field-actions')
    wrapper.append(control)
    group.append(wrapper)
  }
  if (clip) {
    $('inspectorHeader').textContent = t('clip')
    area.append(display('p','field-name',clipName(clip)))
    if (!clip.generatedCaption) {
      const head = field('start', clip.start.toFixed(3), {min:0})
      const tail = field('end', end(clip).toFixed(3), {min:0})
      apply('editTiming', () => manual('trim_clip', { clip_id:clip.id, start:Number(head.value), end:Number(tail.value) }))
    }
    if (clip.kind === 'audio' || clip.kind === 'video') {
      const gain = field('gain',clip.gainDB || 0,{min:-60,max:12})
      const fadeIn = field('fadeIn',clip.fadeIn || 0,{min:0})
      const fadeOut = field('fadeOut',clip.fadeOut || 0,{min:0})
      apply('editAudio', () => manual('set_audio', { clip_id: clip.id, gain_db: Number(gain.value), fade_in: Number(fadeIn.value), fade_out: Number(fadeOut.value) }))
      if (byId(clip.assetId)?.hasAudio || byId(clip.assetId)?.kind === 'audio') {
        apply('autoCaptions', () => manual('set_captions',{clip_ids:[clip.id]}))
      }
      const speedControls = section('speedRamp')
      const addTiming = (name,value,min=.05,max=100) => field(name,value,{min,max,parent:speedControls})
      const now = addTiming('clipSpeed',clip.speed || 1)
      apply('apply',() => manual('set_speed',{clip_id:clip.id,speed:Number(now.value)}))
      const start = clip.sourceStart || 0
      const length = temporal.sourceLength(clip)
      const center = addTiming('centerSpeed',clip.ramp ? clip.speed : .5)
      const around = addTiming('aroundSpeed',clip.ramp?.startSpeed || clip.ramp?.endSpeed || 1)
      const from = addTiming('rampFrom',Number((clip.ramp?.inTo ?? (start + length*.3)).toFixed(3)),start,start+length)
      const to = addTiming('rampTo',Number((clip.ramp?.outFrom ?? (start + length*.7)).toFixed(3)),start,start+length)
      const ease = addTiming('ease',Number(Math.max(.04,clip.ramp
        ? Math.max(clip.ramp.inTo-clip.ramp.inFrom,clip.ramp.outTo-clip.ramp.outFrom) : Math.min(.4,length*.23)).toFixed(3)),.04,86400)
      const graph = speedPlot(clip)
      speedControls.append(graph)
      apply('applyRamp',() => manual('set_speed_ramp',{clip_id:clip.id,speed:Number(center.value),
        around:Number(around.value),from:Number(from.value),to:Number(to.value),ease:Number(ease.value)}))
      if (clip.ramp) apply('removeRamp',() => manual('set_speed_ramp',{clip_id:clip.id,remove:true}))
    }
    if (['video','image','solid','title'].includes(clip.kind)) {
      const gradeSection = section('grade')
      const old = clip.grade || {}
      const options = [['none',t('noLook')], ...(current.lookOptions || []).map(item => [item.look,item.name])]
      if (old.look && !options.some(([key]) => key === old.look)) options.push([old.look,old.look])
      const look = selectField('look',options,old.look || 'none')
      apply('loadLut',() => call('pickLut',{clipId:clip.id}))
      const controls = [
        ['intensity','lookIntensity','look_intensity',0,1,1], ['exposure','exposure','exposure',-2,2,0],
        ['contrast','contrast','contrast',-50,50,0], ['saturation','saturation','saturation',-100,100,0],
        ['temperature','temperature','temperature',-50,50,0], ['tint','tint','tint',-50,50,0],
        ['shadows','shadowsLevel','shadows_level',-100,100,0], ['midtones','midtonesLevel','midtones_level',-100,100,0],
        ['highlights','highlightsLevel','highlights_level',-100,100,0]
      ].map(([label,key,argument,min,max,fallback]) => [argument,field(label,old[key] ?? fallback,{min,max,parent:gradeSection})])
      const enabled = switchField('gradeEnable',!old.off)
      apply('apply',() => manual('set_grade',{clip_ids:[clip.id],look:look.value,enabled:enabled.checked,
        ...Object.fromEntries(controls.map(([key,input]) => [key,Number(input.value)]))}))
    }
    if (['video','image','solid'].includes(clip.kind)) {
      const transitionSection = section('transition')
      const kind = selectField('transition',['none','dissolve','dipToBlack','wipe'].map(name => [name,t(name === 'none' ? 'noLook' : name)]),
        clip.transitionIn?.kind || 'none')
      const amount = field('transitionDuration',clip.transitionIn?.duration || .5,{min:.02,max:30,parent:transitionSection})
      apply('apply',() => manual('set_transition',{clip_id:clip.id,kind:kind.value,duration:Number(amount.value)}))
    }
    if (clip.kind === 'caption') {
      apply('correctCaption',() => showInput('correctCaption',[['text','textarea',clip.text]], data =>
        manual('set_captions',{edit:[{clip_id:clip.id,text:data.text}]})))
      const caption = section('captionStyle')
      const size = field('captionSize',current.captionStyle?.size ?? 64,{min:28,max:140,parent:caption})
      const position = field('captionPosition',current.captionStyle?.position ?? .78,{min:.1,max:.95,parent:caption})
      const highlight = switchField('wordHighlight',current.captionStyle?.highlight)
      apply('apply',() => manual('set_captions',{size:Number(size.value),position:Number(position.value),highlight:highlight.checked}))
    }
  } else if (sourceAsset && mode === 'source') {
    $('inspectorHeader').textContent = t('source')
    area.append(display('p','field-name',sourceAsset.name))
    if (sourceAsset.duration > 0) area.append(display('p','',formatTime(sourceAsset.duration, true)))
    apply('addToTimeline', () => {
      const at = position
      changeMode('program')
      return manual('add_clip', { asset_id: sourceAsset.id, start: at })
    })
    apply('relink', async () => {
      await call('relink', sourceAsset.id)
      for (const key of previewCache.keys()) if (key.startsWith(sourceAsset.id + '|')) previewCache.delete(key)
    clearVisual()
      drawViewer()
    })
    if (sourceAsset.audioLibrary) {
      const {author,license} = sourceAsset.audioLibrary
      area.append(display('p','field-name',author + ' · ' + license))
      apply('audioCredit', () => copyLibraryCredit({assetId:sourceAsset.id}))
      apply('audioSourcePage', () => call('useLibraryAudioCredit',{assetId:sourceAsset.id,action:'source'}))
    }
  } else {
    $('inspectorHeader').textContent = t('sequence')
    const width = field('width',current.width,{min:64,max:7680,step:2})
    const height = field('height',current.height,{min:64,max:7680,step:2})
    const fps = field('fps',current.fps,{min:1,max:120})
    apply('apply', () => manual('set_sequence', { width: Number(width.value), height: Number(height.value), fps: Number(fps.value) }))
  }
}

function screenTime(clientX) {
  const rect = $('timeline').getBoundingClientRect()
  return frame(Math.max(0, (clientX - rect.left + $('timeline').scrollLeft - pxLeft) / zoom))
}

function speedPlot(clip) {
  const ns = 'http://www.w3.org/2000/svg'
  const plot = document.createElementNS(ns,'svg')
  plot.setAttribute('viewBox','0 0 152 44')
  plot.setAttribute('class','speed-plot')
  plot.setAttribute('role','img')
  plot.setAttribute('aria-label',t('speedRamp'))
  const curve = document.createElementNS(ns,'polyline')
  const source = clip.sourceStart || 0
  const length = temporal.sourceLength(clip)
  const points = Array.from({length:37},(_,i) => Math.log2(temporal.speedAt(clip,source+length*i/36)))
  const min = Math.min(-1,...points)
  const max = Math.max(1,...points)
  curve.setAttribute('points',points.map((value,i) => (4+i*4)+','+(39-34*(value-min)/(max-min))).join(' '))
  plot.append(curve)
  return plot
}

function tracksInOrder() {
  return [...current.tracks.filter(t => t.kind === 'caption'),
    ...current.tracks.filter(t => t.kind === 'video').reverse(),
    ...current.tracks.filter(t => t.kind === 'audio')]
}

function drawTimeline() {
  const world = $('timelineWorld')
  const scroll = $('timeline')
  const far = Math.max(18, current.clips.reduce((acc, clip) => Math.max(acc, end(clip)), 0) + 8,
    ...[...gestures.values()].map(gesture => (gesture.task.time || 0) + 10))
  const width = Math.max(scroll.clientWidth, pxLeft + Math.ceil(far * zoom))
  world.style.width = width + 'px'
  const ruler = $('ruler')
  ruler.replaceChildren(display('div','track-rail',''))
  const secondsPerTick = [1,2,5,10,20,30,60,120,300,600,1200].find(value => value * zoom >= 48) || 1800
  const visibleStart = Math.floor(Math.max(0,scroll.scrollLeft / zoom - 4) / secondsPerTick) * secondsPerTick
  const viewEnd = Math.min((width - pxLeft) / zoom, (scroll.scrollLeft + scroll.clientWidth) / zoom + secondsPerTick * 2)
  for (let second = visibleStart; second <= viewEnd; second += secondsPerTick) {
    const tick = display('div','tick')
    tick.style.left = pxLeft + second * zoom + 'px'
    tick.append(display('span','',formatTime(second)))
    ruler.append(tick)
  }
  const laneList = $('lanes')
  laneList.replaceChildren()
  rows.clear()
  for (const lane of tracksInOrder()) {
    const row = display('div','lane' + (lane.locked ? ' blocked' : ''))
    row.dataset.kind = lane.kind
    row.dataset.track = lane.id
    rows.set(lane.id,row)
    const rail = display('div','track-rail')
    rail.append(display('span','track-label',lane.name))
    const sw = lane.kind === 'audio' ? 'muted' : 'hidden'
    for (const [property,key,sign] of [[sw,sw,lane.kind === 'audio' ? 'M' : '◉'],['locked','locked','▫']]) {
      const btn = display('button',lane[property] ? 'on' : '',sign)
      btn.title = t(key)
      btn.setAttribute('aria-label',t(key) + ' ' + lane.name)
      btn.disabled = busy
      btn.addEventListener('click', () => manual('set_track',{ track:lane.id, [property]: !lane[property] })?.catch(report))
      rail.append(btn)
    }
    row.append(rail)
    row.addEventListener('dragover', event => {
      const assetDrop = event.dataTransfer.types.includes('application/x-aiyoumovie-asset')
      const clipDrop = event.dataTransfer.types.includes('application/x-aiyoumovie-clip')
      if (busy || lane.locked || (!assetDrop && !clipDrop)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = assetDrop ? 'copy' : 'move'
      row.classList.add('drop')
    })
    row.addEventListener('dragleave', event => {
      if (!row.contains(event.relatedTarget)) row.classList.remove('drop')
    })
    row.addEventListener('drop', event => {
      row.classList.remove('drop')
      if (busy || lane.locked) return
      event.preventDefault()
      const asset = event.dataTransfer.getData('application/x-aiyoumovie-asset')
      const clip = event.dataTransfer.getData('application/x-aiyoumovie-clip')
      const start = Math.max(0,screenTime(event.clientX) - (clip && clipDrag?.id === clip ? clipDrag.offset : 0))
      if (asset) {
        changeMode('program')
        void manual('add_clip',{ asset_id:asset, track:lane.id, start })?.catch(report)
      } else if (clip) void manual('move_clip',{ clip_id:clip, track:lane.id, start })?.catch(report)
    })
    row.addEventListener('click', event => {
      if (event.target !== row) return
      selectedClip = undefined
      changeMode('program',false)
      seek(screenTime(event.clientX))
      drawTimeline()
      drawInspector()
    })
    for (const clip of current.clips.filter(clip => clip.trackId === lane.id)) {
      const button = display('button','clip' + (clip.id === selectedClip ? ' selected' : ''),clipName(clip))
      button.dataset.kind = clip.kind
      button.dataset.clip = clip.id
      button.title = clipName(clip) + ' · ' + formatTime(clip.start, true)
      button.style.left = pxLeft + clip.start * zoom + 'px'
      button.style.width = Math.max(4,clip.duration * zoom) + 'px'
      button.draggable = !busy && !lane.locked && !clip.generatedCaption
      if (clip.transitionIn) {
        button.classList.add('has-transition')
        button.setAttribute('aria-label',clipName(clip)+' · '+t(clip.transitionIn.kind))
      }
      if (clip.ramp) button.classList.add('has-ramp')
      button.addEventListener('click', event => {
        event.stopPropagation()
        selectedClip = clip.id
        changeMode('program',false)
        drawTimeline()
        drawInspector()
        syncButtons()
      })
      button.addEventListener('dragstart', event => {
        if (busy) { event.preventDefault(); return }
        clipDrag = { id: clip.id, offset: (event.clientX - button.getBoundingClientRect().left) / zoom }
        event.dataTransfer.setData('application/x-aiyoumovie-clip',clip.id)
        event.dataTransfer.effectAllowed = 'move'
      })
      button.addEventListener('dragend', () => { clipDrag = undefined })
      row.append(button)
    }
    laneList.append(row)
  }
  $('playhead').style.left = pxLeft + position * zoom + 'px'
}

function appearance(clip) {
  const grade = clip.grade && !clip.grade.off ? clip.grade : null
  return grade || clip.reversed ? JSON.stringify([grade, clip.reverseRange, clip.reversed ? clip.kind : null]) : ''
}

function loadPreview(asset, clip) {
  const key = asset.id + '|' + appearance(clip)
  if (!previewCache.has(key)) {
    const query = call('previewMedia',{assetId:asset.id,clipId:appearance(clip) ? clip.id : undefined})
    previewCache.set(key,query)
    query.catch(() => previewCache.delete(key))
  }
  return previewCache.get(key)
}

function clearVisual() {
  for (const layer of visual.values()) {
    layer.node.pause?.()
    layer.node.remove()
  }
  visual.clear()
}
function sequenceLayers() {
  if (mode === 'source') {
    if (!sourceAsset) return []
    return [{ assetId: sourceAsset.id, id: 'source', kind: sourceAsset.kind, start: 0, duration: total(), trackId: 'source' }]
  }
  const order = new Map(current.tracks.map((lane,index) => [lane.id,index]))
  const tracks = new Map(current.tracks.map(lane => [lane.id,lane]))
  if (current !== transitionCache) {
    transitionCache = current
    projectedTransitions = temporal.transitions(current)
  }
  const active = projectedTransitions.filter(edge => position >= edge.start && position < edge.end)
  return current.clips.filter(clip => {
    const lane = tracks.get(clip.trackId)
    return lane && !lane.hidden && (position >= clip.start && position < end(clip) ||
      active.some(edge => edge.fromId === clip.id && position >= edge.cut && edge.kind !== 'dipToBlack'
        || edge.toId === clip.id && position < edge.cut && edge.kind !== 'dipToBlack'))
  }).map(clip => ({...clip, transitionEdges:active.filter(edge => edge.fromId === clip.id || edge.toId === clip.id),
    reverseRange:clip.reversed ? temporal.reverseWindow(clip, projectedTransitions, byId(clip.assetId)?.duration) : undefined})).sort((a,b) => {
    if (a.kind === 'caption' && b.kind !== 'caption') return 1
    if (b.kind === 'caption' && a.kind !== 'caption') return -1
    return order.get(a.trackId) - order.get(b.trackId) || a.start-b.start
  })
}

function initWords(node, clip, highlight) {
  const cues = clip.wordTimings
  if (!highlight || !cues?.length) {
    node.textContent = clip.text || ''
    return undefined
  }
  const phrase = clip.text || ''
  const parts = []
  const spans = []
  let offset = 0
  for (const cue of cues) {
    const word = cue.text.trim()
    const found = phrase.indexOf(word,offset)
    if (!word || found < 0) continue
    if (found > offset) parts.push(document.createTextNode(phrase.slice(offset,found)))
    const item = display('span','',word)
    spans.push({item,start:cue.start,end:cue.end})
    parts.push(item)
    offset = found+word.length
  }
  parts.push(document.createTextNode(phrase.slice(offset)))
  const line = display('div')
  line.append(...parts)
  node.replaceChildren(line)
  return spans
}

function syncLayer(layer, clip, index) {
  const node = layer.node
  node.style.zIndex = String(index)
  let opacity = 1
  let wipe = 1
  let freezeIn = false
  for (const edge of clip.transitionEdges || []) {
    const incoming = edge.toId === clip.id
    if (edge.kind === 'dipToBlack') {
      if (incoming && position >= edge.cut) opacity *= clamp((position-edge.cut)/(edge.end-edge.cut),0,1)
      if (!incoming && position < edge.cut) opacity *= 1-clamp((position-edge.start)/(edge.cut-edge.start),0,1)
    } else if (incoming) {
      const p = clamp((position-edge.start)/(edge.end-edge.start),0,1)
      if (edge.kind === 'dissolve') opacity *= p
      if (edge.kind === 'wipe') wipe = Math.min(wipe,p*p*(3-2*p))
      if (edge.freezeIn && position < edge.cut) freezeIn = true
    }
  }
  node.style.opacity = opacity
  node.style.clipPath = wipe >= 1 ? '' : 'inset(0 '+((1-wipe)*100)+'% 0 0)'
  if (['caption','title','solid'].includes(clip.kind)) {
    if (clip.kind === 'caption') {
      const style = current.captionStyle
      node.style.setProperty('--caption-y',(style?.position ?? .78)*100+'%')
      const base = style?.shortSide ? Math.min($('viewer').clientHeight, $('viewer').clientWidth) : $('viewer').clientHeight
      node.style.fontSize = Math.max(8,(style?.size ?? 64)/1080 * base)+'px'
      node.style.color = style?.textColor || '#ffffff'
      node.style.setProperty('--caption-highlight', style?.highlightColor || '#efc473')
      node.style.webkitTextStroke = style?.outline === false ? '0' : '1px ' + (style?.outlineColor || '#000000')
      const key = clip.text+JSON.stringify([style?.highlight,clip.wordTimings])
      if (layer.textKey !== key) {
        layer.words = initWords(node,clip,style?.highlight)
        layer.textKey = key
      }
      for (const word of layer.words || []) word.item.classList.toggle('spoken',position >= clip.start+word.start && position < clip.start+word.end)
    } else {
      node.textContent = clip.text || ''
      const color = layer.gradedColor || clip.color || (clip.kind === 'title' ? '#ffffff' : '#263443')
      if (clip.kind === 'solid') node.style.background = color
      else node.style.color = color
    }
    return
  }
  if (!('currentTime' in node)) return
  const track = current.tracks.find(lane => lane.id === clip.trackId)
  const delta = Math.max(0, position - clip.start)
  const offset = freezeIn ? 0 : position-clip.start
  const mediaDuration = byId(clip.assetId)?.duration
  const logicalTime = clamp(temporal.sourceAt(clip,offset),0,mediaDuration || Infinity)
  const target = Math.max(0, logicalTime - (layer.origin || 0))
  const solo = mode === 'program' && current.tracks.some(lane => lane.solo && !lane.muted &&
    (lane.kind === 'audio' || lane.kind === 'video'))
  node.muted = track?.muted || solo && !track?.solo || clip.embeddedAudio === false || position < clip.start || position >= end(clip)
  const fade = Math.min(1, clip.fadeIn > 0 ? delta / clip.fadeIn : 1,
    clip.fadeOut > 0 ? Math.max(0, end(clip)-position) / clip.fadeOut : 1)
  node.volume = clamp(Math.pow(10, ((track?.gainDB || 0) + (clip.gainDB || 0))/20) * fade, 0, 1)
  node.playbackRate = clamp(temporal.speedAt(clip,logicalTime),.0625,16)
  if (node.readyState > 0 && Math.abs(node.currentTime - target) > (playing ? .17 : .012)) node.currentTime = Math.min(target, node.duration || target)
  if (playing && !freezeIn && layer.ready && node.paused && !layer.playing) {
    layer.playing = true
    node.play().catch(() => {}).finally(() => { layer.playing = false })
  }
  if (!playing || freezeIn) node.pause()
}

function drawViewer() {
  if (!current || !isEditing()) return
  const available = sequenceLayers()
  for (const [key, layer] of visual) {
    if (!available.some(clip => clip.id === key && clip.assetId === layer.assetId && appearance(clip) === layer.appearance)) {
      layer.node.pause?.()
      layer.node.remove()
      visual.delete(key)
    }
  }

  for (const [index, clip] of available.entries()) {
    let layer = visual.get(clip.id)
    if (!layer) {
      const text = ['caption','title'].includes(clip.kind)
      const file = byId(clip.assetId)
      const type = ({video:'video',audio:'audio',image:'img'})[clip.kind] || 'div'
      const node = display(type,'viewer-layer' + (text ? ' text-layer' : '') + (clip.kind === 'caption' ? ' caption-layer' : ''))
      if (type === 'video') node.playsInline = true
      if (['video','audio'].includes(type)) node.preload = 'auto'
      if (type === 'audio') node.hidden = true
      $('picture').append(node)
      layer = { node, ready: !file, assetId: clip.assetId, appearance:appearance(clip) }
      visual.set(clip.id,layer)
      if (file) {
        const localLayer = layer
        loadPreview(file,clip).then(({ url, origin }) => {
          if (visual.get(clip.id) === localLayer) {
            node.src = url
            localLayer.origin = origin
            localLayer.ready = true
            if (type === 'img') node.addEventListener('load',drawViewer,{once:true})
            else node.addEventListener('loadedmetadata',drawViewer,{once:true})
            drawViewer()
          }
        }).catch(() => { localLayer.failed = true; drawViewer() })
        node.addEventListener('error', () => { localLayer.failed = true; drawViewer() },{once:true})
      } else if (appearance(clip) && (clip.kind === 'solid' || clip.kind === 'title')) {
        const localLayer = layer
        call('previewColor',{clipId:clip.id}).then(value => {
          if (visual.get(clip.id) === localLayer) {
            localLayer.gradedColor = value
            drawViewer()
          }
        }).catch(report)
      }
    }
    syncLayer(layer,clip,index)
  }
  const visible = available.filter(clip => clip.kind !== 'audio')
  const pending = visible.some(clip => !visual.get(clip.id)?.ready)
  const failed = visible.some(clip => visual.get(clip.id)?.failed)
  const placeholder = $('viewerEmpty')
  const hint = failed ? 'previewFailed' : pending ? 'loadingMedia'
    : !visible.length && mode === 'source' ? (sourceAsset ? 'audioSelected' : 'blankSource')
    : !visible.length && !current.clips.length ? 'blankProgram' : ''
  const offerImport = hint === 'blankProgram' && !current.assets.length
  $('viewerImport').hidden = !offerImport || busy
  placeholder.hidden = !hint || offerImport
  placeholder.textContent = hint ? t(hint) : ''
  $('viewerLabel').textContent = mode === 'source' ? sourceAsset?.name || '' : current.width + ' × ' + current.height + ' · ' + current.fps + ' fps'
  const area = $('viewerShell').getBoundingClientRect()
  const sourceNode = mode === 'source' ? visual.get('source')?.node : undefined
  const sourceWidth = sourceNode?.videoWidth || sourceNode?.naturalWidth || sourceAsset?.width
  const sourceHeight = sourceNode?.videoHeight || sourceNode?.naturalHeight || sourceAsset?.height
  const ratio = mode === 'source' && sourceWidth && sourceHeight ? sourceWidth / sourceHeight : current.width / current.height
  const width = Math.max(1,Math.min(area.width - 28, (area.height - 12) * ratio))
  $('viewer').style.width = width + 'px'
  $('viewer').style.height = (width / ratio) + 'px'
  $('timecode').textContent = formatTime(position,true)
  $('totalTime').textContent = formatTime(total(),true)
  if (mode === 'program') $('playhead').style.left = pxLeft + position * zoom + 'px'
}

function seek(seconds, byUser = true) {
  if (byUser) navAt = performance.now()
  position = clamp(seconds,0,Math.max(0,total()))
  if (playing) { playFrom = position; playTime = performance.now() }
  drawViewer()
}
function tick(now) {
  if (!playing) return
  position = playFrom + (now-playTime)/1000
  if (position >= total()) { position = total(); pause(); drawViewer(); return }
  drawViewer()
  requestAnimationFrame(tick)
}
function pause() {
  playing = false
  for (const layer of visual.values()) layer.node.pause?.()
  $('play').textContent = t('play')
}
function togglePlayback() {
  if (playing) { pause(); return }
  if (total() <= 0 || mode === 'source' && sourceAsset?.kind === 'image') return
  if (position >= total()) position = 0
  playing = true
  playFrom = position
  playTime = performance.now()
  $('play').textContent = t('pause')
  drawViewer()
  requestAnimationFrame(tick)
}
function changeMode(next, reset = true) {
  if (mode !== next) {
    pause()
    mode = next
    if (reset) position = 0
    clearVisual()
  }
  $('switchProgram').classList.toggle('selected',mode === 'program')
  $('switchSource').classList.toggle('selected',mode === 'source')
  drawViewer()
  drawInspector()
}

function syncButtons() {
  const disabled = {
    showProjects:busy, importMedia:busy, importFromViewer:busy, exportVideo:busy || !current?.clips.length,
    undo:busy || !hasUndo, redo:busy || !hasRedo, split:busy || !picked() || picked().generatedCaption, deleteClip:busy || !picked(),
    title:busy, caption:busy, videoTrack:busy, audioTrack:busy
  }
  disabled.autoCaptions = busy || speaking || !current?.clips.some(clip => clip.assetId && (byId(clip.assetId)?.hasAudio || clip.kind === 'audio'))
  Object.entries(disabled).forEach(([key, value]) => { $(key).disabled = value })
  audioToolbar()
}

async function showTranscript(asset) {
  if (speaking) return
  const projectId = current?.id
  const result = await call('transcript',{asset_id:asset.id,words:false})
  if (!isEditing() || current?.id !== projectId || !byId(asset.id)) return
  const lines = $('transcriptLines')
  lines.replaceChildren()
  if (!result.segments.length) lines.append(display('p','empty',t('noSpeech')))
  for (const item of result.segments) {
    const row = display('button','transcript-row')
    row.append(display('time','',formatTime(item.start,true)),display('span','',item.text))
    row.addEventListener('click',() => {
      $('transcriptPanel').close()
      sourceAsset = byId(asset.id)
      changeMode('source')
      seek(item.start)
    })
    lines.append(row)
  }
  $('transcriptPanel').showModal()
  drawerBounds()
}
function redraw() {
  if (!current || !isEditing()) return
  $('projectName').textContent = current.title
  document.title = current.title + ' — AIYOUMOVIE'
  $('saveState').textContent = t(busy ? 'editing' : 'saved')
  drawLibrary()
  drawInspector()
  drawTimeline()
  drawViewer()
  syncButtons()
  $('play').textContent = t(playing ? 'pause' : 'play')
}

function showInput(heading, fields, callback, buttonKey = 'apply') {
  const form = $('inputFields')
  $('inputHeading').textContent = t(heading)
  $('inputApply').textContent = t(buttonKey)
  form.replaceChildren()
  for (const [name,type,value] of fields) {
    const label = display('label','',t(name))
    const control = display(type === 'textarea' ? 'textarea' : 'input')
    if (type !== 'textarea') control.type = type
    if (type === 'number') { control.step = 'any'; control.min = 0 }
    control.name = name
    control.id = 'dialog-' + name
    control.value = value ?? ''
    control.required = true
    label.htmlFor = control.id
    form.append(label,control)
  }
  action = callback
  $('inputDialog').showModal()
  drawerBounds()
  form.querySelector('input, textarea')?.focus()
}
async function submitInput() {
  if (!action || !$('inputForm').reportValidity()) return
  const reply = action
  const data = Object.fromEntries(new FormData($('inputForm')))
  action = undefined
  $('inputDialog').close()
  await reply(data)
}

function gesturePosition(task) {
  const area = $('timeline').getBoundingClientRect()
  const row = rows.get(task.trackId)?.getBoundingClientRect()
  const desired = pxLeft + (task.time || 0) * zoom
  return {
    x: clamp(area.left + desired - $('timeline').scrollLeft + 6,area.left + pxLeft + 7,area.right - 18),
    y: clamp(row ? row.top + row.height / 2 : $('timelineSection').getBoundingClientRect().top + 18,
      area.top + 17, area.bottom - 13)
  }
}
function followGesture(task) {
  const now = performance.now()
  if (!settings.follow || now - navAt < 1700 || now - followAt < 280 || !task.trackId) return
  const timeline = $('timeline')
  const desired = pxLeft + (task.time || 0) * zoom
  const outX = desired - timeline.scrollLeft < pxLeft + 10 || desired - timeline.scrollLeft > timeline.clientWidth - 60
  const row = rows.get(task.trackId)
  const beforeX = timeline.scrollLeft
  const beforeY = timeline.scrollTop
  if (outX) {
    timeline.scrollLeft = Math.max(0,desired - timeline.clientWidth * .53)
  }
  if (row && (row.offsetTop + row.offsetHeight < timeline.scrollTop + 30 ||
      row.offsetTop + 65 > timeline.scrollTop + timeline.clientHeight)) timeline.scrollTop = Math.max(0,row.offsetTop - timeline.clientHeight * .4)
  if (timeline.scrollLeft !== beforeX || timeline.scrollTop !== beforeY) {
    // Multiple out-of-view workers can start in the same frame. Give the previous pan time to land.
    followAt = now
  }
}
function transform(point) { return 'translate(' + point.x + 'px,' + point.y + 'px)' }
function drawGesture(task) {
  if (task.phase === 'end') {
    gestures.get(task.worker)?.node.remove()
    gestures.delete(task.worker)
    return
  }
  const color = colors[task.worker % colors.length]
  if (task.phase === 'begin') {
    const node = display('div','cursor ' + task.style)
    node.style.setProperty('--cursor-color',color)
    node.append(display('div','cursor-point'),display('div','cursor-tag',task.label))
    gestures.set(task.worker,{ node, task })
    $('crew').append(node)
    drawTimeline()
    followGesture(task)
    const target = gesturePosition(task)
    const asset = [...$('assetList').querySelectorAll('[data-asset]')].find(row => row.dataset.asset === task.assetId)?.getBoundingClientRect()
    const from = task.method === 'add_clip' && asset?.width > 0 ? {x:asset.left+22,y:asset.top+15}
      : {x:target.x - Math.min(90,30 + task.worker*8), y:target.y - 23}
    node.style.transform = transform(target)
    node.animate([
      {transform:transform(from),opacity:.35},{transform:transform(from),opacity:1,offset:.12},
      {transform:transform(target),opacity:1}
    ],{duration:task.duration*.78,easing:'cubic-bezier(.25,.82,.35,1)'})
  } else if (task.phase === 'land') {
    const record = gestures.get(task.worker)
    if (!record) return
    const target = gesturePosition(task)
    record.node.style.transform = transform(target)
    const clip = [...$('lanes').querySelectorAll('[data-clip]')].find(item => item.dataset.clip === task.id)
    if (clip) {
      clip.style.setProperty('--cursor-color',color)
      clip.classList.add('glow')
      clearTimeout(glowTimers.get(task.id))
      glowTimers.set(task.id,setTimeout(() => { clip.classList.remove('glow'); glowTimers.delete(task.id) },320))
    }
    const flash = display('div','target-flash')
    flash.style.setProperty('--cursor-color',color)
    flash.style.left = target.x + 'px'
    flash.style.top = target.y + 'px'
    $('crew').append(flash)
    setTimeout(() => flash.remove(),360)
  }
}

listen('showProjects','click',async()=>{ await call('projectHome'); await showHome() })
listen('newProject','click',() => showInput('newProject',[['projectName','text','']],
  async data => activate(await call('createProject',{name:data.projectName})),'create'))
listen('openFile','click',async () => activate(await call('pickProject')))
listen('saveCopy','click',async () => {
  const filename = await call('saveProjectCopy')
  if (filename) activate(filename)
})
listen('inputApply','click',submitInput)
listen('inputForm','submit',event => {
  if (event.submitter?.value !== 'cancel') { event.preventDefault(); return submitInput() }
})
listen('inputDialog','close',() => { action = undefined; drawerBounds() })
function reportImportFailures(result) {
  const failed = result.filter(item => item.failed).map(item => item.failed)
  if (failed.length) notify(t('importFailed') + '\n' + failed.join('\n'))
}
async function importLocalMedia() {
  reportImportFailures(await call('importMedia'))
}
const hasDroppedFiles = event => event.dataTransfer?.types.includes('Files') === true
const canImportDrop = event => Boolean(current && isEditing() && !busy &&
  event.target instanceof Element && event.target.closest('.editing') && !document.querySelector(':modal'))
window.addEventListener('dragover', event => {
  if (!hasDroppedFiles(event)) return
  event.preventDefault()
  event.dataTransfer.dropEffect = canImportDrop(event) ? 'copy' : 'none'
})
window.addEventListener('drop', event => {
  if (!hasDroppedFiles(event)) return
  event.preventDefault()
  if (!canImportDrop(event)) return
  if (event.dataTransfer.files.length > 256) return notify(t('importLimit'))
  const input = [...event.dataTransfer.files]
  if (!input.length) return
  const projectId = current.id
  window.movie.importDroppedMedia(input, projectId).then(result => {
    if (!isEditing() || current?.id !== projectId) return
    if (result.some(item => item.id)) switchLibrary('media')
    reportImportFailures(result)
  }).catch(report)
})
listen('importMedia','click',importLocalMedia)
listen('importFromViewer','click',importLocalMedia)
listen('searchMedia','input',drawLibrary)
for (const kind of ['media','bgm','sfx']) listen(kind + 'Tab','click',() => switchLibrary(kind))
listen('audioSearchForm','submit',event => { event.preventDefault(); return loadLibraryAudio() })
listen('audioSource','change',() => {
  audioView.categories = []
  drawAudioCategories()
  return loadLibraryAudio()
})
listen('audioCategory','change',() => loadLibraryAudio())
listen('audioMore','click',() => loadLibraryAudio(true))
listen('audioDownload','click',() => collectLibraryAudio(false))
listen('audioImport','click',() => collectLibraryAudio(true))
listen('audioPlayer','error',() => {
  if (!$('audioPlayer').hidden) {
    audioView.status = 'audioPreviewFailed'
    audioToolbar()
  }
})
listen('switchProgram','click',() => changeMode('program'))
listen('switchSource','click',() => changeMode('source'))
listen('play','click',togglePlayback)
listen('goStart','click',() => seek(0))
listen('goEnd','click',() => seek(total()))
listen('split','click',() => picked() && manual('split_clip',{clip_id:selectedClip,at:position}))
listen('deleteClip','click',() => picked() && manual('delete_clips',{clip_ids:[selectedClip]}))
listen('undo','click',() => call('undo'))
listen('redo','click',() => call('redo'))
listen('videoTrack','click',() => manual('add_track',{kind:'video'}))
listen('audioTrack','click',() => manual('add_track',{kind:'audio'}))
listen('title','click',() => showInput('title',[['text','textarea',''],['duration','number',3]],
  data => manual('add_title',{text:data.text,start:position,duration:Number(data.duration)})))
listen('caption','click',() => showInput('caption',[['text','textarea',''],['start','number',position.toFixed(3)],['end','number',(position+2).toFixed(3)]],
  data => manual('set_captions',{append:true,cues:[{text:data.text,start:Number(data.start),end:Number(data.end)}]})))
listen('autoCaptions','click',() => {
  const clip = picked()
  return manual('set_captions',clip?.assetId && ['audio','video'].includes(clip.kind) ? {clip_ids:[clip.id]} : {})
})
listen('cancelSpeech','click',() => call('cancelSpeech'))
listen('transcriptPanel','close',drawerBounds)
listen('fitTimeline','click',() => {
  navAt = performance.now()
  zoom = clamp(Math.floor(($('timeline').clientWidth-pxLeft-32)/Math.max(2,total())),4,240)
  $('zoom').value = zoom
  $('timeline').scrollLeft = 0
  drawTimeline()
})
listen('zoom','input',() => {
  navAt = performance.now()
  const at = $('timeline').scrollLeft / zoom
  zoom = Number($('zoom').value)
  drawTimeline()
  $('timeline').scrollLeft = at * zoom
})
const ruler = $('ruler')
ruler.addEventListener('pointerdown', event => {
  if (event.button !== 0) return
  ruler.setPointerCapture(event.pointerId)
  changeMode('program',false)
  seek(screenTime(event.clientX))
})
ruler.addEventListener('pointermove', event => {
  if (ruler.hasPointerCapture(event.pointerId)) seek(screenTime(event.clientX))
})
$('timeline').addEventListener('wheel', () => { navAt = performance.now() },{passive:true})
let lastScroll = 0
$('timeline').addEventListener('scroll', () => {
  if (!current || !isEditing() || Math.abs($('timeline').scrollLeft-lastScroll) <= Math.max(40,zoom)) return
  lastScroll = $('timeline').scrollLeft
  drawTimeline()
})
async function openSettings(showAgent = false) {
  if ($('settings').open) return
  $('language').value = settings.language

  $('cursorStyle').value = settings.cursor
  $('cursorWorkers').value = settings.workers
  $('executionSpeed').value = settings.speed
  $('follow').checked = settings.follow
  $('settings').showModal()
}

window.addEventListener('message',event=>{
  if (event.source === parent && event.data?.type === 'aiyoumovie:settings' && editorReady) openSettings()
})
listen('saveSettings','click',async () => {
  settings = await call('saveSettings',{language:$('language').value,
    cursor:$('cursorStyle').value,workers:Number($('cursorWorkers').value),
    speed:Number($('executionSpeed').value),follow:$('follow').checked})
  $('settings').close()
  await localize()
})
listen('exportVideo','click',() => call('exportVideo'))
listen('cancelExport','click',() => call('cancelExport'))
listen('openExports','click',() => call('exportFolder'))

function resize(handle, move) {
  const node = $(handle)
  node.addEventListener('pointerdown', event => {
    if (event.button === 0) node.setPointerCapture(event.pointerId)
  })
  node.addEventListener('pointermove', event => {
    if (node.hasPointerCapture(event.pointerId)) move(event)
  })
  node.addEventListener('keydown', event => {
    if (['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(event.key)) { event.preventDefault(); move(event) }
  })
}
resize('timelineResize', event => {
  navAt = performance.now()
  const visibleHeight = $('timelineSection').getBoundingClientRect().height
  const timelineHeight = clamp(Number.isFinite(event.clientY) ? innerHeight-event.clientY :
    visibleHeight+(event.key === 'ArrowUp' ? 24 : -24),125,innerHeight*.66)
  document.documentElement.style.setProperty('--timeline-height',timelineHeight+'px')
  drawViewer()
})
new ResizeObserver(() => { if (isEditing()) drawViewer() }).observe($('viewerShell'))

document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.isComposing || event.target.matches('input,textarea,select') ||
      $('settings').open || $('inputDialog').open || $('transcriptPanel').open || !isEditing()) return
  if (event.key === ' ' && event.target.tagName !== 'BUTTON') { event.preventDefault(); togglePlayback() }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); seek(position+(event.key === 'ArrowLeft' ? -1 : 1)/(current.fps||30)) }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !busy) {
    event.preventDefault(); void call(event.shiftKey ? 'redo' : 'undo').catch(report)
  }
  if (!busy && picked() && event.key === 'Delete') void manual('delete_clips',{clip_ids:[selectedClip]})?.catch(report)
})
window.movie.on('project', change => {
  const different = current?.id !== change.project?.id
  const differentAssets = current?.assets.length !== change.project?.assets.length
  current = change.project
  if (different) {
    previewCache.clear()
    sourceAsset = undefined
    selectedClip = undefined
    clearVisual()
  }
  else if (sourceAsset) sourceAsset = byId(sourceAsset.id)
  if (!picked()) selectedClip = undefined
  hasUndo = change.undo
  hasRedo = change.redo
  if (!current && isEditing()) {
    showHome()
    return
  }
  if (!playing && mode === 'program') position = Math.min(position,total())
  if (!editorReady || !isEditing()) return
  if (change.isFinal) redraw()
  else {
    if (differentAssets) drawLibrary()
    drawTimeline(); drawViewer(); syncButtons()
  }
})
window.movie.on('execution', active => {
  busy = active
  if (active) {
    followAt = -Infinity
  } else {
    for (const item of gestures.values()) item.node.remove()
    gestures.clear()
  }
  redraw()
})
window.movie.on('gesture', task => {
  if (isEditing() && !matchMedia('(prefers-reduced-motion: reduce)').matches) drawGesture(task)
})
window.movie.on('speechProgress', event => {
  speaking = event.active
  $('speechState').hidden = !speaking
  if (speaking) {
    const status = t(event.phase === 'model' ? 'downloadingSpeech' : 'transcribing')
    $('speechLabel').textContent = status + (event.phase === 'model'
      ? ' · ' + Math.min(100, Math.floor(event.progress * 100)) + '%' : ' · ' + event.name)
    $('speechProgress').value = Number(event.progress) || 0
  }
  if (isEditing()) syncButtons()
})
window.movie.on('exportProgress', event => {
  const hud = $('exportState')
  hud.hidden = false
  $('cancelExport').hidden = event.phase !== 'running'
  $('openExports').hidden = event.phase !== 'finished'
  $('exportProgress').hidden = event.phase !== 'running'
  $('exportProgress').value = Number(event.progress)||0
  $('exportLabel').textContent = event.phase === 'running' ? t('exporting') : event.phase === 'finished' ? t('exportComplete') : t('failed')
  if (event.phase === 'finished') {
    notify(event.path)
    setTimeout(() => { if ($('cancelExport').hidden) hud.hidden = true },6500)
  }
  if (event.phase === 'failed') { hud.hidden = true; if (event.message) notify(event.message) }
  if (event.phase === 'cancelled') { hud.hidden = true; notify(t('exportCancelled')) }
})
call('getSettings').then(value => {
  settings = value
  editorReady = true
  parent.postMessage({type:'aiyoumovie:ready'},'*')
  return localize().then(()=>call('session')).then(activate)
}).catch(report)
