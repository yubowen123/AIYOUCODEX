'use strict'

const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const { sourceAt, sourceLength, span } = require('./renderer/temporal.js')
const { validateCube, looks } = require('./color.cjs')
const { projectAudioCredit } = require('./audio-library.cjs')

const MAX_TIME = 24 * 3600
const finite = (value, fallback) => typeof value === 'number' && Number.isFinite(value) ? value : fallback
const clamp = (value, low, high) => Math.min(Math.max(value, low), high)
const copy = structuredClone
const id = randomUUID
const end = clip => clip.start + clip.duration
const usesSource = clip => ['video', 'audio'].includes(clip.kind)
const duration = project => project.clips.reduce((value, clip) => Math.max(value, end(clip)), 0)
const track = (kind, name) => ({ id: id(), kind, name, gainDB: 0, muted: false, hidden: false, locked: false })
const textValue = (value, limit = 800) => typeof value === 'string' ? value.trim().slice(0, limit) : ''

function newProject(title) {
  return {
    format: 'aiyoumovie-win', version: 1, id: id(), title, revision: 0, updatedAt: Date.now(),
    width: 1920, height: 1080, fps: 30,
    assets: [], tracks: [track('video', 'V1'), track('video', 'V2'), track('audio', 'A1'), track('audio', 'A2'), track('caption', 'C1')],
    clips: []
  }
}

const grades = {
  lookIntensity: ['look_intensity',0,1,1],
  exposure: ['exposure',-2,2,0], contrast: ['contrast',-50,50,0], saturation: ['saturation',-100,100,0],
  temperature: ['temperature',-50,50,0], tint: ['tint',-50,50,0],
  shadowsLevel: ['shadows_level',-100,100,0], midtonesLevel: ['midtones_level',-100,100,0], highlightsLevel: ['highlights_level',-100,100,0]
}
const builtIn = name => looks.includes(name) || name === 'Faded'
const lookReference = (look, luts = []) =>
  builtIn(look) || typeof look === 'string' && look.startsWith('lut:') && luts.some(lut => lut.id === look.slice(4))
const validTransition = value => ['dissolve','dipToBlack','wipe'].includes(value?.kind) && typeof value.duration === 'number' &&
  Number.isFinite(value.duration) && value.duration > 0
const minSpeed = .05
const maxSpeed = 100

function importedRamp(ramp) {
  if (!ramp || !['inFrom','inTo','outFrom','outTo','startSpeed','endSpeed'].every(key => Number.isFinite(ramp[key]))) return undefined
  if (ramp.inFrom > ramp.inTo || ramp.inTo > ramp.outFrom || ramp.outFrom > ramp.outTo) return undefined
  return { inFrom:ramp.inFrom, inTo:ramp.inTo, outFrom:ramp.outFrom, outTo:ramp.outTo,
    startSpeed:clamp(ramp.startSpeed,minSpeed,maxSpeed), endSpeed:clamp(ramp.endSpeed,minSpeed,maxSpeed) }
}

function gradeValue(source, available) {
  if (!source || typeof source !== 'object') return undefined
  const grade = { off:source.off === true }
  if (lookReference(source.look, available)) grade.look = source.look
  for (const [key,[,lo,hi,fallback]] of Object.entries(grades)) grade[key] = clamp(finite(source[key],fallback),lo,hi)
  for (const band of ['shadows','midtones','highlights']) {
    if (source[band] && Number.isFinite(source[band].x) && Number.isFinite(source[band].y)) {
      grade[band] = { x:clamp(source[band].x,-1,1), y:clamp(source[band].y,-1,1) }
    }
  }
  return grade
}

function storeLut(project, filename, text) {
  validateCube(text)
  const current = project.luts || (project.luts = [])
  const same = current.find(entry => entry.text === text)
  if (same) return same
  const bytes = Buffer.byteLength(text)
  if (bytes > 9 * 1024 * 1024 || current.length >= 48 || bytes + current.reduce((n,item) => n + Buffer.byteLength(item.text),0) > 23 * 1024 * 1024) {
    throw Error('The project LUT library is full, or this LUT is too large.')
  }
  const lut = { id:id(), name:path.basename(filename).replace(/\.cube$/i,''), text }
  current.push(lut)
  return lut
}

function listLooks(project) {
  return [...looks.map(name => ({name,look:name,kind:'builtin'})),
    ...(project.luts || []).map(lut => ({name:lut.name,look:'lut:'+lut.id,kind:'cube'}))]
}

async function exists(url) {
  return (await fs.stat(url).catch(() => null))?.isFile() === true
}

async function atomicWriteData(destination, contents) {
  const temporary = destination + '.' + id() + '.tmp'
  try {
    const file = await fs.open(temporary, 'wx')
    try {
      await file.writeFile(contents)
      await file.sync()
    } finally {
      await file.close()
    }
    // A Windows antivirus or indexing process can briefly hold the destination open.
    for (let attempt = 0;; attempt++) {
      try { await fs.rename(temporary, destination); break } catch (error) {
        if (attempt === 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error
        await new Promise(resolve => setTimeout(resolve, 30 * (attempt + 1)))
      }
    }
  } finally {
    await fs.rm(temporary, { force: true })
  }
}

const atomicWrite = (destination, data) => atomicWriteData(destination, JSON.stringify(data))

function safeId(value) {
  return typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value)
}

function createLibrary(directory) {
  const nativeFile = projectId => path.join(directory, projectId, 'Project.aiyoumovie')
  const coverLimit = 512 * 1024

  function coverFile(project) {
    return safeId(project.id) && safeId(project.coverId)
      ? path.join(directory, project.id, 'Cover-' + project.coverId + '.jpg') : null
  }

  const isCover = bytes => Buffer.isBuffer(bytes) && bytes.length > 4 && bytes.length <= coverLimit &&
    bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
    bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9

  async function save(project) {
    if (!safeId(project.id)) throw Error('Invalid project ID.')
    const destination = nativeFile(project.id)
    await fs.mkdir(path.dirname(destination), { recursive: true })
    await atomicWrite(destination, project)
    return project
  }

  async function open(projectId) {
    if (!safeId(projectId)) throw Error('Invalid project ID.')
    const project = JSON.parse(await fs.readFile(nativeFile(projectId), 'utf8'))
    if (project?.id !== projectId || project.format !== 'aiyoumovie-win') throw Error('Invalid project document.')
    return project
  }

  async function deletionCandidate(projectId) {
    if (!safeId(projectId)) throw Error('Invalid project ID.')
    const root = await fs.realpath(directory)
    const folder = path.join(root, projectId)
    const file = path.join(folder, 'Project.aiyoumovie')
    if (!(await fs.lstat(folder)).isDirectory() || path.relative(folder, await fs.realpath(folder))) {
      throw Error('The project folder has moved.')
    }
    const identity = async () => {
      const stat = await fs.lstat(file, { bigint:true })
      if (!stat.isFile()) throw Error('Invalid project document.')
      return [stat.dev, stat.ino, stat.mtimeNs, stat.ctimeNs, stat.size].join(':')
    }
    const before = await identity()
    const project = await open(projectId)
    if (await identity() !== before) throw Error('The project changed. Try again from the project list.')
    return { file, title:project.title, identity:before }
  }

  async function storeCover(project, bytes) {
    if (!isCover(bytes)) throw Error('The cover image could not be saved.')
    const next = { ...project, coverId:id(), updatedAt:Date.now() }
    const destination = coverFile(next)
    await fs.mkdir(path.dirname(destination), { recursive:true })
    await atomicWriteData(destination, bytes)
    try {
      await save(next)
    } catch (error) {
      await fs.unlink(destination).catch(() => {})
      throw error
    }
    await removeCoverFile(project)
    return next
  }

  async function removeCoverFile(project) {
    const file = coverFile(project)
    if (file) await fs.unlink(file).catch(() => {})
  }

  async function portableCover(project) {
    const file = coverFile(project)
    if (!file || (await fs.stat(file).catch(() => null))?.size > coverLimit) return undefined
    const bytes = await fs.readFile(file).catch(() => null)
    return isCover(bytes) ? bytes.toString('base64') : undefined
  }

  async function list() {
    const folders = await fs.readdir(directory, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    const projects = []
    const entries = folders.filter(entry => entry.isDirectory() && safeId(entry.name))
    async function summarize(entry) {
      try {
        const { id, title, updatedAt, coverId } = await open(entry.name)
        return { id, title, updatedAt, customCover:safeId(coverId) }
      } catch (error) {
        if (error.code === 'ENOENT') return null
        return { id: entry.name, title: entry.name, unavailable: true, updatedAt: 0 }
      }
    }
    for (let offset = 0; offset < entries.length; offset += 8) {
      projects.push(...await Promise.all(entries.slice(offset, offset + 8).map(summarize)))
    }
    return projects.filter(Boolean).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async function create(title) {
    const name = textValue(title, 120)
    if (!name) throw Error('Enter a project name.')
    return save(newProject(name))
  }

  async function importFile(location, review = () => true) {
    const managedId = path.basename(path.dirname(location))
    if (safeId(managedId)) {
      const selected = await fs.realpath(location)
      const managed = await fs.realpath(nativeFile(managedId)).catch(() => null)
      if (managed && !path.relative(managed, selected)) return open(managedId)
    }
    const fileSize = (await fs.stat(location)).size
    if (fileSize > 32 * 1024 * 1024) throw Error('Project file is too large.')
    const document = JSON.parse(await fs.readFile(location, 'utf8'))
    const project = await importProject(document, location)
    if (project.importWarnings?.length && !await review(project.importWarnings)) return
    const cover = document.format === 'aiyoumovie-win' && document.projectCover
    if (typeof cover === 'string' && cover.length <= Math.ceil(coverLimit / 3) * 4 && /^[a-z0-9+/]+={0,2}$/i.test(cover)) {
      const bytes = Buffer.from(cover, 'base64')
      if (isCover(bytes)) return storeCover(project, bytes)
    }
    return save(project)
  }

  return { create, open, list, save, importFile, nativeFile, coverFile, storeCover, removeCoverFile, portableCover, deletionCandidate }
}

async function importProject(document, filename) {
  const base = path.dirname(filename)
  const name = path.basename(filename, path.extname(filename))
  const own = document.format === 'aiyoumovie-win' && document.version === 1
  const source = own ? document : document.project
  if (!source || !Array.isArray(source.assets) || !Array.isArray(source.clips) ||
      !Array.isArray(own ? source.tracks : source.videoTracks)) throw Error('This file is not a supported AIYOUMOVIE project.')
  const project = newProject(textValue(source.title, 120) || name)
  const warnings = new Set(own && Array.isArray(source.importWarnings)
    ? source.importWarnings.filter(warning => typeof warning === 'string').slice(0, 32) : [])
  Object.assign(project, sequence(source, project))
  if (source.captionStyle) project.captionStyle = captionSettings(source.captionStyle)
  if (own && Array.isArray(source.luts)) {
    let bytes = 0
    for (const entry of source.luts) {
      if (!safeId(entry?.id) || typeof entry.name !== 'string' || typeof entry.text !== 'string') {
        warnings.add('damagedLut')
        continue
      }
      if (project.luts?.some(item => item.id === entry.id)) continue
      const size = Buffer.byteLength(entry.text)
      if (size > 9 * 1024 * 1024 || bytes + size > 23 * 1024 * 1024 || (project.luts?.length || 0) >= 48) {
        warnings.add('damagedLut')
        continue
      }
      try {
        validateCube(entry.text)
        if (!project.luts) project.luts = []
        project.luts.push({ id:entry.id, name:textValue(entry.name,200), text:entry.text })
        bytes += size
      } catch { warnings.add('damagedLut') }
    }
  }
  const gradeAliases = new Map()
  if (!own) {
    const references = new Set(source.clips.map(c => c?.grade?.look).filter(look => typeof look === 'string' && !builtIn(look) && /\.cube$/i.test(look)))
    for (const look of references) {
      const beside = path.join(base, path.win32.basename(look))
      const match = await exists(beside) ? beside : path.isAbsolute(look) && await exists(look) ? look : null
      if (!match) { warnings.add('missingLut'); continue }
      try {
        if ((await fs.stat(match)).size > 9 * 1024 * 1024) { warnings.add('missingLut'); continue }
        gradeAliases.set(look, 'lut:' + storeLut(project, match, await fs.readFile(match, 'utf8')).id)
      } catch { warnings.add('missingLut') }
    }
  }

  const inputTracks = own ? source.tracks : [...source.videoTracks, ...(source.audioTracks || [])]
  project.tracks = inputTracks.filter(t => safeId(t.id) && ['video','audio','caption'].includes(t.kind)).map((t, i) => {
    const number = inputTracks.slice(0, i + 1).filter(other => other.kind === t.kind).length
    return {
      ...track(t.kind, (t.kind === 'video' ? 'V' : t.kind === 'audio' ? 'A' : 'C') + number),
      id: t.id, hidden: t.hidden === true, muted: t.muted === true, locked: t.locked === true,
      solo: t.kind === 'audio' && t.solo === true || undefined,
      gainDB: clamp(finite(t.gainDB, 0), -60, 12)
    }
  })
  const defaults = newProject(name).tracks
  for (const kind of ['video','audio','caption']) {
    if (!project.tracks.some(t => t.kind === kind)) project.tracks.push(defaults.find(t => t.kind === kind))
  }
  project.assets = await Promise.all(source.assets.filter(a => safeId(a.id) && ['video','image','audio'].includes(a.kind) && typeof a.path === 'string').map(async a => {
    const relative = typeof a.relativePath === 'string' ? path.resolve(base, a.relativePath) : null
    const absolute = path.isAbsolute(a.path) ? a.path : null
    const beside = path.join(base, path.win32.basename(a.path))
    const resolved = await (async () => {
      for (const candidate of [relative, absolute, beside]) {
        if (candidate && await exists(candidate)) return candidate
      }
      return relative || absolute || beside
    })()
    const audioLibrary = own && a.kind === 'audio' && projectAudioCredit(a.audioLibrary)
    return {
      id: a.id, path: resolved, name: textValue(a.name, 255) || path.basename(resolved), kind: a.kind,
      ...(audioLibrary && { audioLibrary }),
      duration: clamp(finite(a.duration, 0), 0, MAX_TIME), width: finite(a.width, 0), height: finite(a.height, 0),
      fps: finite(a.fps, 0), hasAudio: a.hasAudio === true
    }
  }))
  const linkedAudio = new Set(source.clips.filter(c => c.kind === 'audio' && c.linkID).map(c => c.linkID))
  const tracks = new Set(project.tracks.map(t => t.id))
  const assets = new Set(project.assets.map(a => a.id))
  project.clips = source.clips.filter(c => safeId(c.id) && tracks.has(c.trackId ?? c.trackID) &&
    (!(c.assetId ?? c.assetID) || assets.has(c.assetId ?? c.assetID)) &&
    ['video','image','audio','solid','title','text','caption'].includes(c.kind) && finite(c.duration, 0) > 0).map(c => ({
    id: c.id, trackId: c.trackId ?? c.trackID, kind: c.kind === 'text' ? 'title' : c.kind,
    assetId: c.assetId ?? c.assetID, linkId: c.linkId ?? c.linkID,
    start: clamp(finite(c.start, 0), 0, MAX_TIME), duration: clamp(finite(c.duration, 1), 1 / project.fps, MAX_TIME),
    sourceStart: Math.max(0, finite(c.sourceStart, 0)), speed: clamp(finite(c.speed, 1), minSpeed, maxSpeed),
    gainDB: clamp(finite(c.gainDB, 0), -60, 12), fadeIn: Math.max(0, finite(c.fadeIn, 0)),
    fadeOut: Math.max(0, finite(c.fadeOut, 0)),
    embeddedAudio: own ? c.embeddedAudio !== false : !linkedAudio.has(c.linkID),
    reversed: c.reversed === true && usesSource(c) || undefined,
    text: textValue(typeof c.text === 'string' ? c.text : c.text?.string),
    color: typeof c.color === 'string' ? color(c.color) : components(c.kind === 'text' ? c.text?.color : c.color),
    ramp: importedRamp(c.ramp),
    transitionIn: validTransition(c.transitionIn) ? { kind:c.transitionIn.kind, duration:clamp(c.transitionIn.duration,.02,30) } : undefined,
    grade: c.grade ? gradeValue({ ...c.grade, look:gradeAliases.get(c.grade.look) || c.grade.look }, project.luts) : undefined,
    generatedCaption: own && c.generatedCaption === true || undefined,
    parentClipId: own ? c.parentClipId : undefined, segmentIndex: own ? c.segmentIndex : undefined,
    wordTimings: own && c.kind === 'caption' ? cueWords(c.wordTimings, 0, c.duration) : undefined
  }))
  if (own && Array.isArray(source.speechCaptions)) {
    project.speechCaptions = source.speechCaptions.filter(binding => project.clips.some(c => c.id === binding?.clipId && usesSource(c)))
      .map(binding => ({ clipId:binding.clipId, segments:cleanSegments(binding.segments), overrides:cleanOverrides(binding.overrides) }))
    project.captionStyle = captionSettings(source.captionStyle)
    reflowCaptions(project)
  }
  if (!own) {
    const lane = project.tracks.find(track => track.kind === 'caption')
    const style = source.captions?.style
    if (source.captions) lane.hidden = source.captions.hidden === true
    if (style) project.captionStyle = captionSettings({ ...style, position:style.y, shortSide:true,
      textColor:components(style.textColor), highlightColor:components(style.highlightColor),
      outlineColor:components(style.outlineColor) })
    const cues = document.portableCaptions
    if (Array.isArray(cues)) {
      const sourceClips = new Map(project.clips.filter(usesSource).map(clip => [clip.id, clip]))
      const linked = new Map()
      for (const cue of cues.slice(0, 12000)) {
        if (!cue || !Number.isFinite(cue.start) || cue.start < 0 || !Number.isFinite(cue.end) ||
            cue.end <= cue.start || cue.end > MAX_TIME || !textValue(cue.text)) {
          warnings.add('captionPartial')
          continue
        }
        const clip = sourceClips.get(cue.clipId)
        const first = clip ? Math.max(clip.start, cue.start) : 0
        const last = clip ? Math.min(end(clip), cue.end) : 0
        const text = textValue(cue.text)
        if (clip && first < last && (!cue.assetId || cue.assetId === clip.assetId)) {
          if (!linked.has(clip.id)) linked.set(clip.id, [])
          const sourceTime = time => sourceAt(clip, time - clip.start)
          const words = cueWords(cue.words, first, last)?.map(word => ({ text:word.text,
            start:sourceTime(first + word.start), end:sourceTime(first + word.end) }))
          linked.get(clip.id).push({ start:sourceTime(first), end:sourceTime(last), text, words })
        } else {
          project.clips.push({ id:id(), trackId:lane.id, kind:'caption', start:cue.start,
            duration:cue.end - cue.start, text, wordTimings:cueWords(cue.words, cue.start, cue.end) })
        }
      }
      if (linked.size) {
        project.speechCaptions = [...linked].map(([clipId, segments]) => ({ clipId, segments, overrides:{} }))
        reflowCaptions(project)
      }
      if (document.portableCaptionsIncomplete === true || cues.length > 12000) warnings.add('captionPartial')
    } else if (source.captions || source.clips.some(clip => clip?.captioned === true)) {
      warnings.add('captionLegacy')
    }
    if (source.clips.some(clip => clip?.freeze || clip?.transform &&
        (clip.transform.scale !== 1 || clip.transform.x || clip.transform.y || clip.transform.zoom))) warnings.add('framing')
    if (source.clips.some(clip => clip?.kind === 'text' ||
        clip?.fadeIn > 0 && clip.fadeInCurve || clip?.fadeOut > 0 && clip.fadeOutCurve)) warnings.add('styling')
    if (inputTracks.some(track => track?.duckUnder)) warnings.add('ducking')
    if (source.hdr || source.markers?.length || source.inPoint != null || source.outPoint != null) warnings.add('sequence')
  }
  if (warnings.size) project.importWarnings = [...warnings]
  return project
}

function cueWords(words, start, end) {
  if (!Array.isArray(words)) return undefined
  return words.slice(0, 200)
    .filter(word => word && Number.isFinite(word.start) && Number.isFinite(word.end) &&
      word.start < end && word.end > start && word.end > word.start && textValue(word.text, 160))
    .map(word => ({ start:Math.max(0, word.start - start), end:Math.min(end, word.end) - start,
      text:textValue(word.text, 160) }))
}

function components(rgba) {
  if (!rgba) return undefined
  return '#' + ['r','g','b'].map(key => Math.round(clamp(finite(rgba[key], 0), 0, 1) * 255).toString(16).padStart(2, '0')).join('')
}

function color(value, fallback = '#263443') {
  return typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value) ? value : fallback
}

function sequence(input, project) {
  const size = (value, fallback) => Math.round(clamp(finite(value, fallback), 64, 7680) / 2) * 2
  return {
    width: size(input.width, project.width), height: size(input.height, project.height),
    fps: clamp(finite(input.fps, project.fps), 1, 120)
  }
}

function cleanSegments(segments) {
  if (!Array.isArray(segments) || segments.length > 6000) throw Error('The transcript is too large for one caption pass.')
  return segments.filter(s => s && Number.isFinite(s.start) && Number.isFinite(s.end) && s.start >= 0 && s.end > s.start &&
    s.end <= MAX_TIME && textValue(s.text)).map(s => ({ start:s.start, end:s.end, text:textValue(s.text),
      words:Array.isArray(s.words) ? s.words.filter(w => w && Number.isFinite(w.start) && Number.isFinite(w.end) &&
        w.end > w.start && typeof w.text === 'string' && w.text.trim()).slice(0,200)
        .map(w => ({ start:w.start, end:w.end, text:w.text.slice(0,160) })) : undefined }))
}

function cleanOverrides(overrides) {
  return Object.fromEntries(Object.entries(overrides || {}).filter(([key,value]) => /^\d{1,4}$/.test(key) && typeof value === 'string')
    .map(([key,value]) => [key,textValue(value)]))
}

function captionSettings(input = {}, fallback = {}) {
  input = input || {}
  return {
    size:clamp(finite(input.size, fallback.size ?? 64),28,140),
    position:clamp(finite(input.position, fallback.position ?? .78),.1,.95),
    highlight: typeof input.highlight === 'boolean' ? input.highlight : fallback.highlight ?? false,
    shortSide: typeof input.shortSide === 'boolean' ? input.shortSide : fallback.shortSide,
    textColor: color(input.textColor, fallback.textColor || '#ffffff'),
    highlightColor: color(input.highlightColor, fallback.highlightColor || '#efc473'),
    outline: typeof input.outline === 'boolean' ? input.outline : fallback.outline ?? true,
    outlineColor: color(input.outlineColor, fallback.outlineColor || '#000000')
  }
}

function captionId(clipId, index) {
  const hex = createHash('sha256').update(clipId + '/' + index).digest('hex').slice(0,32)
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')
}

function reflowCaptions(project) {
  if (!project.speechCaptions?.length && !project.clips.some(c => c.generatedCaption)) return
  const lane = project.tracks.find(t => t.kind === 'caption')
  const clips = new Map(project.clips.map(c => [c.id,c]))
  const generated = []
  const snap = t => Math.round(t * project.fps) / project.fps
  project.speechCaptions = (project.speechCaptions || []).filter(binding => clips.has(binding.clipId))
  for (const binding of project.speechCaptions) {
    const clip = clips.get(binding.clipId)
    const source = clip.sourceStart || 0
    const offset = source + sourceLength(clip)
    for (const [index, sentence] of binding.segments.entries()) {
      const first = Math.max(source,sentence.start)
      const last = Math.min(offset,sentence.end)
      const text = binding.overrides?.[index] ?? sentence.text
      if (last <= first || !text) continue
      const start = clamp(snap(clip.start + span(clip,source,first)),clip.start,end(clip))
      const atEnd = clamp(snap(clip.start + span(clip,source,last)),clip.start,end(clip))
      if (atEnd <= start) continue
      const timelineTime = value => clamp(clip.start + span(clip,source,value) - start,0,atEnd-start)
      const words = binding.overrides?.[index] === undefined
        ? sentence.words?.filter(w => w.end > first && w.start < last).map(w => ({
          text:w.text, start:timelineTime(Math.max(w.start,first)), end:timelineTime(Math.min(w.end,last))
        })).filter(w => w.end > w.start) : undefined
      generated.push({ id:captionId(clip.id,index), trackId:lane.id, kind:'caption', start, duration:atEnd-start,
        text, parentClipId:clip.id, segmentIndex:index, generatedCaption:true, wordTimings:words })
    }
  }
  project.clips = [...project.clips.filter(c => !c.generatedCaption), ...generated]
}

function speechTargets(project, clipIds) {
  const selected = clipIds?.length ? clipIds.map(clipId => {
    const clip = project.clips.find(c => c.id === clipId)
    if (!clip) throw Error('Clip not found.')
    return clip
  }) : project.clips.filter(usesSource)
  const audible = new Map()
  const solo = project.tracks.some(track => track.kind === 'audio' && track.solo)
  for (const clip of selected) {
    const linked = clip.kind === 'video' && clip.linkId
      ? project.clips.find(c => c.linkId === clip.linkId && c.kind === 'audio') : null
    const target = linked || clip
    const asset = project.assets.find(a => a.id === target.assetId)
    const track = project.tracks.find(t => t.id === target.trackId)
    if ((target.kind === 'audio' || target.kind === 'video' && target.embeddedAudio !== false) &&
        (asset?.hasAudio || asset?.kind === 'audio') && (clipIds?.length || !track?.muted && (!solo || track?.solo))) {
      audible.set(target.id,{ clip:target, asset })
    }
  }
  return [...audible.values()]
}

function manageTimeline(project, method, args) {
  const result = editTimeline(project, method, args)
  reflowCaptions(project)
  if (method === 'set_captions') {
    return { captions: project.clips.filter(c => c.kind === 'caption').map(c => ({ clip_id:c.id, start:c.start, end:end(c), text:c.text })),
      ...result }
  }
  return result
}

function editTimeline(project, method, args) {
  const frame = 1 / project.fps
  const time = (input, fallback = 0) => Math.round(clamp(finite(input, fallback), 0, MAX_TIME) * project.fps) / project.fps
  const clipById = clipId => {
    const clip = project.clips.find(c => c.id === clipId)
    if (!clip) throw Error('Clip not found.')
    if (project.tracks.find(t => t.id === clip.trackId)?.locked) throw Error('The track is locked.')
    return clip
  }
  const trackByName = (name, kind) => {
    const lane = name ? project.tracks.find(t => t.id === name || t.name.toLowerCase() === String(name).toLowerCase())
      : project.tracks.find(t => t.kind === kind && !t.locked)
    if (!lane || lane.kind !== kind || lane.locked) throw Error('Choose an unlocked track of the same type.')
    return lane
  }
  const trackEnd = trackId => project.clips.filter(c => c.trackId === trackId).reduce((max, c) => Math.max(max, end(c)), 0)
  const related = clip => clip.linkId ? project.clips.filter(c => c.linkId === clip.linkId).map(c => clipById(c.id)) : [clip]
  const clipInfo = clip => ({ clip_id: clip.id, start: clip.start, end: end(clip), duration: clip.duration })
  const preventOverrun = clip => {
    const asset = project.assets.find(a => a.id === clip.assetId)
    if (asset && usesSource(clip) && clip.sourceStart + sourceLength(clip) > asset.duration + frame * Math.max(1,clip.speed || 1)) {
      throw Error('The edit exceeds the source media.')
    }
  }
  const suppress = caption => {
    const binding = project.speechCaptions?.find(item => item.clipId === caption.parentClipId)
    if (binding) (binding.overrides ||= {})[caption.segmentIndex] = ''
  }

  switch (method) {
    case 'add_clip': {
      const asset = project.assets.find(a => a.id === args.asset_id)
      if (!asset) throw Error('Media not found. Import it into this project first.')
      const lane = trackByName(args.track, asset.kind === 'audio' ? 'audio' : 'video')
      const sourceStart = asset.kind === 'image' ? 0 : time(args.source_start)
      const defaultDuration = asset.kind === 'image' ? 5 : asset.duration - sourceStart
      const clip = {
        id: id(), kind: asset.kind, assetId: asset.id, trackId: lane.id, start: time(args.start, trackEnd(lane.id)),
        duration: Math.max(frame, time(args.duration, defaultDuration)), sourceStart, gainDB: 0
      }
      preventOverrun(clip)
      project.clips.push(clip)
      return clipInfo(clip)
    }
    case 'add_title':
    case 'add_solid': {
      const kind = method === 'add_title' ? 'title' : 'solid'
      const lane = trackByName(args.track ?? (kind === 'title' && project.tracks.some(t => t.name === 'V2' && !t.locked) ? 'V2' : null), 'video')
      const clip = { id: id(), kind, trackId: lane.id, start: time(args.start), duration: Math.max(frame, time(args.duration, 3)),
        text: textValue(args.text), color: color(args.color,kind === 'title' ? '#ffffff' : '#263443'), gainDB: 0 }
      if (kind === 'title' && !clip.text) throw Error('Enter title text.')
      project.clips.push(clip)
      return clipInfo(clip)
    }
    case 'split_clip': {
      const clip = clipById(args.clip_id)
      if (clip.generatedCaption) throw Error('Split the underlying speech clip to split these captions.')
      const at = time(args.at)
      if (at - clip.start < frame * .98 || end(clip) - at < frame * .98) throw Error('Put the playhead inside the clip to split.')
      const newLink = clip.linkId ? id() : undefined
      const pieces = []
      for (const left of related(clip)) {
        if (at <= left.start || at >= end(left)) throw Error('The linked clips do not share this edit point.')
        const offset = at - left.start
        const right = { ...left, id:id(), linkId:newLink, start:at, duration:end(left)-at, fadeIn:0, transitionIn:undefined }
        if (usesSource(left)) right.sourceStart = sourceAt(left,offset)
        if (left.kind === 'caption') {
          right.wordTimings = cueWords(left.wordTimings, offset, left.duration)
          left.wordTimings = cueWords(left.wordTimings, 0, offset)
        }
        const speech = project.speechCaptions?.find(binding => binding.clipId === left.id)
        if (speech) project.speechCaptions.push({ ...copy(speech), clipId:right.id })
        right.fadeOut = Math.min(right.fadeOut || 0, right.duration)
        left.duration = offset
        left.fadeOut = 0
        left.fadeIn = Math.min(left.fadeIn || 0, left.duration)
        project.clips.splice(project.clips.indexOf(left) + 1, 0, right)
        pieces.push(clipInfo(right))
      }
      return { clips: pieces }
    }
    case 'move_clip':
    case 'trim_clip': {
      const clip = clipById(args.clip_id)
      if (clip.generatedCaption) throw Error('Move or trim the underlying speech clip to adjust these captions.')
      const start = time(args.start, clip.start)
      const newEnd = time(args.end, end(clip))
      const lane = args.track ? trackByName(args.track, project.tracks.find(t => t.id === clip.trackId).kind) : null
      const offset = start - clip.start
      const tail = newEnd - end(clip)
      for (const item of related(clip)) {
        item.start += offset
        if (item.start < -1e-6) throw Error('Linked clips cannot move before the timeline.')
        if (method === 'trim_clip') {
          if (usesSource(item)) item.sourceStart = sourceAt(item,offset)
          item.duration += tail - offset
          if (item.kind === 'caption') item.wordTimings = cueWords(item.wordTimings, offset, offset + item.duration)
          if (item.duration < frame * .98 || (item.sourceStart || 0) < -1e-6) throw Error('Trim is outside the available media.')
          preventOverrun(item)
          item.fadeIn = Math.min(item.fadeIn || 0, item.duration)
          item.fadeOut = Math.min(item.fadeOut || 0, item.duration - item.fadeIn)
        }
        if (lane && item === clip) item.trackId = lane.id
      }
      return clipInfo(clip)
    }
    case 'delete_clips': {
      if (!Array.isArray(args.clip_ids) || !args.clip_ids.length) throw Error('Select one or more clips.')
      const removed = new Set(args.clip_ids.flatMap(clipId => related(clipById(clipId)).map(clip => clip.id)))
      for (const clip of project.clips) if (removed.has(clip.id) && clip.generatedCaption) suppress(clip)
      if (args.ripple) {
        const ranges = project.clips.filter(c => removed.has(c.id) && !c.generatedCaption).sort((a,b) => a.start-b.start).reduce((result, c) => {
          const previous = result.at(-1)
          if (previous && c.start <= previous[1]) previous[1] = Math.max(previous[1], end(c))
          else result.push([c.start, end(c)])
          return result
        }, [])
        for (const clip of project.clips.filter(c => !removed.has(c.id))) {
          const offset = ranges.reduce((sum, [a,b]) => clip.start >= b ? sum + b-a : sum, 0)
          if (offset && !project.tracks.find(t => t.id === clip.trackId)?.locked) clip.start = time(clip.start - offset)
        }
      }
      project.clips = project.clips.filter(c => !removed.has(c.id))
      return { deleted: removed.size }
    }
    case 'set_captions': {
      const lane = trackByName('C1', 'caption')
      if (typeof args.hidden === 'boolean') lane.hidden = args.hidden
      if (['position','size','highlight'].some(key => Object.hasOwn(args,key))) project.captionStyle = captionSettings(args,project.captionStyle)
      if (args.remove) {
        if (args.clip_ids?.length) {
          const selected = new Set(speechTargets(project,args.clip_ids).map(item => item.clip.id))
          project.speechCaptions = (project.speechCaptions || []).filter(binding => !selected.has(binding.clipId))
        } else {
          project.speechCaptions = []
          project.clips = project.clips.filter(c => c.kind !== 'caption')
        }
      }
      if (Array.isArray(args.cues) && !args.append) project.clips = project.clips.filter(c => c.kind !== 'caption' || c.generatedCaption)
      if (args.cues?.length > 1000) throw Error('Supply up to 1000 timed subtitle cues.')
      for (const cue of args.cues || []) {
        const start = time(cue.start)
        const stop = time(cue.end)
        const text = textValue(cue.text)
        if (stop <= start || !text) throw Error('Every caption needs text and an end after its start.')
        project.clips.push({ id: id(), kind: 'caption', trackId: lane.id, start, duration: stop - start, text })
      }
      if (args.transcripts) {
        const changes = new Map(args.transcripts.map(item => [item.clipId,cleanSegments(item.segments)]))
        const bindings = new Map((project.speechCaptions || []).map(item => [item.clipId,item]))
        for (const [clipId,segments] of changes) {
          const old = bindings.get(clipId)
          bindings.set(clipId,{clipId,segments,overrides:JSON.stringify(old?.segments) === JSON.stringify(segments) ? old.overrides : {}})
        }
        project.speechCaptions = [...bindings.values()]
        reflowCaptions(project)
      }
      for (const fix of args.edit || []) {
        const clip = fix.clip_id
          ? project.clips.find(c => c.id === fix.clip_id && c.kind === 'caption')
          : project.clips.find(c => c.kind === 'caption' && c.start <= fix.at && end(c) > fix.at)
        if (!clip) throw Error('No caption at this time.')
        const text = textValue(fix.text)
        if (clip.generatedCaption) {
          const binding = project.speechCaptions.find(item => item.clipId === clip.parentClipId)
          if (binding) (binding.overrides ||= {})[clip.segmentIndex] = text
        } else if (text) {
          clip.text = text
          delete clip.wordTimings
        } else {
          project.clips = project.clips.filter(c => c.id !== clip.id)
        }
      }
      return { style:project.captionStyle, hidden:lane.hidden }
    }
    case 'import_lut': {
      const lut = storeLut(project,args.filename,args.cubeText)
      return { look:'lut:'+lut.id, name:lut.name }
    }
    case 'set_grade': {
      const ids = args.clip_ids || []
      if (!ids.length) throw Error('Select visual clips to adjust.')
      if (typeof args.look === 'string' && args.look.toLowerCase() !== 'none' && !lookReference(args.look,project.luts)) {
        throw Error('Unknown look. Check list_looks or import a valid 3D .cube LUT.')
      }
      for (const selected of new Set(ids)) {
        const clip = clipById(selected)
        if (!['video','image','title','solid'].includes(clip.kind)) throw Error('This clip does not have a color grade.')
        const value = clip.grade || {}
        if (args.look?.toLowerCase() === 'none') delete value.look
        else if (typeof args.look === 'string') value.look = args.look
        for (const [key,[input,lo,hi]] of Object.entries(grades)) {
          if (Number.isFinite(args[input])) value[key] = clamp(args[input],lo,hi)
        }
        if (typeof args.enabled === 'boolean') value.off = !args.enabled
        clip.grade = value
      }
      return { clip_ids:ids }
    }
    case 'set_speed':
    case 'set_speed_ramp': {
      const clip = clipById(args.clip_id)
      if (!usesSource(clip)) throw Error('Choose a video or audio clip to adjust its speed.')
      const remove = method === 'set_speed_ramp' && args.remove === true
      if (!remove && !Number.isFinite(args.speed)) throw Error('Set the center speed or remove the ramp.')
      const fraction = (point, s, length) => clamp((point-s)/length,0,1)
      const mid = clamp(finite(args.speed,clip.speed || 1),minSpeed,maxSpeed)
      const around = clamp(finite(args.around,1),minSpeed,maxSpeed)
      const refStart = clip.sourceStart || 0
      const refLength = sourceLength(clip)
      const flags = method === 'set_speed_ramp' && !remove
      const ease = Math.max(.04,finite(args.ease,.4))
      const from = finite(args.from,refStart)
      const to = Math.max(from,finite(args.to,refStart+refLength))
      const i0 = fraction(from-ease,refStart,refLength)
      const i1 = fraction(from,refStart,refLength)
      const o0 = fraction(to,refStart,refLength)
      const o1 = fraction(to+ease,refStart,refLength)
      if (flags && i1-i0 < .001 && o1-o0 < .001) throw Error('The speed curve needs a point inside the selected source range.')
      const affected = new Map(related(clip).filter(usesSource).map(item => [item.id, {item, before:end(item)}]))
      for (const {item} of affected.values()) {
        const start = item.sourceStart || 0
        const length = sourceLength(item)
        const speed = remove ? item.speed || 1 : mid
        item.speed = speed
        item.ramp = flags ? {
          inFrom:start+length*i0, inTo:start+length*i1, outFrom:start+length*o0, outTo:start+length*o1,
          startSpeed:i1-i0 >= .001 ? around : speed, endSpeed:o1-o0 >= .001 ? around : speed
        } : undefined
        item.duration = Math.max(frame,time(span(item,start,start+length)))
        item.fadeIn = Math.min(item.fadeIn || 0,item.duration)
        item.fadeOut = Math.min(item.fadeOut || 0,item.duration-item.fadeIn)
      }
      const cause = [...affected.values()]
      for (const {item,before} of cause) {
        const next = project.clips.filter(c => c.trackId === item.trackId && c.start >= before-frame*.5 && !affected.has(c.id))
          .sort((a,b) => a.start-b.start)[0]
        if (!next || Math.abs(end(item)-before) < 1e-6 ||
            (Math.abs(next.start-before) > frame*.5 && next.start >= end(item))) continue
        const nextGroup = related(next).filter(member => !affected.has(member.id))
        const shift = end(item)-next.start
        for (const member of nextGroup) {
          const oldEnd = end(member)
          affected.set(member.id,{item:member,before:oldEnd})
          member.start = time(member.start+shift)
          cause.push({item:member,before:oldEnd})
        }
      }
      return { clips:[...affected.values()].map(({item}) => clipInfo(item)) }
    }
    case 'set_transition': {
      const clip = clipById(args.clip_id)
      if (!['video','image','solid'].includes(clip.kind)) throw Error('Transitions require a visual clip.')
      if (args.kind === 'none') {
        delete clip.transitionIn
        return clipInfo(clip)
      }
      if (!['dissolve','dipToBlack','wipe'].includes(args.kind)) throw Error('Choose dissolve, dip to black or wipe.')
      const before = project.clips.find(c => c.id !== clip.id && c.trackId === clip.trackId && ['video','image','solid'].includes(c.kind) &&
        Math.abs(end(c)-clip.start) <= frame*.5)
      if (!before) throw Error('The previous clip must touch the start of this clip on the same track.')
      clip.transitionIn = { kind:args.kind, duration:Math.max(frame,time(clamp(finite(args.duration,.5),frame,30))) }
      return { ...clipInfo(clip), transition:clip.transitionIn }
    }
    case 'set_audio': {
      const clip = clipById(args.clip_id)
      const target = clip.linkId ? related(clip).find(c => c.kind === 'audio') || clip : clip
      target.gainDB = clamp(finite(args.gain_db, target.gainDB || 0), -60, 12)
      target.fadeIn = clamp(finite(args.fade_in, target.fadeIn || 0), 0, target.duration)
      target.fadeOut = clamp(finite(args.fade_out, target.fadeOut || 0), 0, target.duration - target.fadeIn)
      return clipInfo(target)
    }
    case 'set_track': {
      const lane = project.tracks.find(t => t.id === args.track || t.name === args.track)
      if (!lane) throw Error('Track not found.')
      for (const key of ['muted','hidden','locked']) if (typeof args[key] === 'boolean') lane[key] = args[key]
      lane.gainDB = clamp(finite(args.gain_db, lane.gainDB), -60, 12)
      return { track: lane.name }
    }
    case 'add_track': {
      const kind = args.kind
      if (!['video','audio'].includes(kind)) throw Error('Choose a video or audio track.')
      const count = project.tracks.filter(t => t.kind === kind).length
      if (count >= 32) throw Error('The sequence already has 32 tracks of this type.')
      const lane = track(kind, (kind === 'video' ? 'V' : 'A') + (count + 1))
      project.tracks.push(lane)
      return { track: lane.name }
    }
    case 'set_sequence':
      Object.assign(project, sequence(args, project))
      return { width: project.width, height: project.height, fps: project.fps }
    default:
      throw Error('This edit is unavailable.')
  }
}

function describeProject(project) {
  const assets = new Map(project.assets.map(a => [a.id, a.name]))
  const tracks = new Map(project.tracks.map(t => [t.id, t.name]))
  return {
    title: project.title, width: project.width, height: project.height, fps: project.fps, duration: duration(project),
    tracks: project.tracks.map(t => ({ track: t.name, kind: t.kind, locked: t.locked, muted: t.muted, hidden:t.hidden })),
    caption_style:project.captionStyle,
    clips: project.clips.map(c => ({ clip_id: c.id, asset_id: c.assetId, name: assets.get(c.assetId) || c.text || c.kind,
      kind: c.kind, track:tracks.get(c.trackId), start:c.start, end:end(c), duration:c.duration, source_start:c.sourceStart || 0,
      source_end: usesSource(c) ? (c.sourceStart || 0) + sourceLength(c) : undefined,
      speed:usesSource(c) ? c.speed || 1 : undefined, reversed:c.reversed, speed_ramp:c.ramp, grade:c.grade, transition:c.transitionIn, text:c.text }))
  }
}

module.exports = { createLibrary, importProject, manageTimeline, describeProject, duration, textValue, atomicWrite, copy, speechTargets, listLooks }
