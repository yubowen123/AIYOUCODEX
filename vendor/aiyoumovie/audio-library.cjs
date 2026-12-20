'use strict'

const { createHash, randomUUID } = require('node:crypto')
const { createWriteStream } = require('node:fs')
const fs = require('node:fs/promises')
const path = require('node:path')
const { Readable, Transform } = require('node:stream')
const { pipeline } = require('node:stream/promises')

const commonsHost = 'commons.wikimedia.org'
const uploadHost = 'upload.wikimedia.org'
const mediaHosts = new Set([uploadHost, 'raw.githubusercontent.com'])
const sourceHosts = new Set([commonsHost, 'github.com'])
const extensions = new Set(['wav', 'mp3', 'ogg', 'opus', 'flac', 'm4a', 'aiff', 'aif', 'oga', 'webm'])
const mediaLimit = 80 * 1024 * 1024
const commonsLimit = 800 * 1024
const clientName = 'AIYOUMOVIE/0.1.13 (https://aiyou.love/)'
const licenses = new Map([
  ['CC0-1.0', 'https://creativecommons.org/publicdomain/zero/1.0/'],
  ['CC-BY-4.0', 'https://creativecommons.org/licenses/by/4.0/'],
  ['CC-BY-3.0', 'https://creativecommons.org/licenses/by/3.0/'],
])
const onlineTerms = new Map(Object.entries({
  '悬疑':'suspense', '紧张':'tension', '恐怖':'horror', '温情':'warm acoustic', '浪漫':'romantic piano',
  '悲伤':'sad instrumental', '动作':'action orchestral', '喜剧':'comedy', '搞笑':'comedy', '轻喜剧':'comedy',
  '氛围':'ambient', '振奋':'uplifting', '钢琴':'piano', '雨声':'rain', '雨':'rain', '脚步':'footsteps',
  '转场':'whoosh', '冲击':'impact', '爆炸':'explosion', '鼓点':'drum', '开门':'door', '铃声':'bell',
  '提示音':'chime', '拟音':'foley', '环境':'ambience', '打斗':'fight', '人群':'crowd', '风声':'wind',
}))
const entityMap = { amp:'&', lt:'<', gt:'>', quot:'"', apos:"'", nbsp:' ' }
const clean = (value, limit = 200) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : ''

function plain(value) {
  return clean(String(value || '').replace(/<[^>]*>/g, ' ').replace(/&(#(?:x[0-9a-f]+|\d+)|[a-z]+);/gi, (all, entity) => {
    if (!entity.startsWith('#')) return entityMap[entity.toLowerCase()] ?? all
    const hex = entity[1]?.toLowerCase() === 'x'
    const number = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10)
    return number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : ' '
  }), 350)
}

function httpsURL(value, hosts) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (!hosts || hosts.has(url.hostname)) ? url : null
  } catch { return null }
}

function matchLicense(value, label) {
  try {
    const url = new URL(value)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port ||
        url.hostname !== 'creativecommons.org') return null
    const license = [...licenses].find(([, official]) => {
      const officialPath = new URL(official).pathname.replace(/\/$/, '')
      return url.pathname === officialPath || url.pathname === officialPath + '/' ||
        url.pathname.startsWith(officialPath + '/deed') || url.pathname.startsWith(officialPath + '/legalcode')
    })?.[0]
    const names = {
      'CC0-1.0': /^(CC0(?: 1\.0)?|CC Zero|CC0 1\.0 Universal)$/i,
      'CC-BY-3.0': /^CC BY 3\.0(?: Unported)?$/i,
      'CC-BY-4.0': /^CC BY 4\.0(?: International)?$/i
    }
    return license && names[license].test(clean(label)) ? license : null
  } catch { return null }
}

function sanitizeItem(value) {
  const id = clean(value?.id, 160)
  const title = clean(value?.title)
  const author = clean(value?.author, 350)
  const source = clean(value?.source, 80)
  const sourceURL = httpsURL(value?.sourceURL, sourceHosts)
  const download = httpsURL(value?.downloadURL, mediaHosts)
  const fileExtension = clean(value?.fileExtension, 10).toLowerCase()
  if (!/^[a-z0-9][a-z0-9._:-]{0,159}$/i.test(id) || !title || !author || !source || !sourceURL ||
      !download || !licenses.has(value.license) || !['bgm','sfx'].includes(value.kind) ||
      !extensions.has(fileExtension) || path.posix.extname(download.pathname).slice(1).toLowerCase() !== fileExtension) return null
  // Commons appends analytics parameters. The canonical resource has the same bytes without them.
  if (download.hostname === uploadHost) download.search = ''
  download.hash = ''
  const size = Number(value.bytes)
  if (Number.isFinite(size) && size > mediaLimit) return null
  return {
    id, kind:value.kind, title, titleZh:clean(value.titleZh), category:clean(value.category, 40),
    tags:Array.isArray(value.tags) ? value.tags.slice(0,32).map(tag => clean(tag, 50)).filter(Boolean) : [],
    source, sourceURL:sourceURL.href, license:value.license, licenseURL:licenses.get(value.license),
    author, attribution:clean(value.attribution, 650) || title + ' — ' + author,
    downloadURL:download.href, fileExtension,
    ...(Number(value.duration) > 0 && Number(value.duration) <= 3600 ? { duration:Number(value.duration) } : {}),
    ...(Number.isSafeInteger(size) && size > 0 ? { bytes:size } : {}),
    ...(/^[a-f0-9]{40}$/i.test(value.sha1 || '') ? {sha1:value.sha1.toLowerCase()} : {}),
    ...(/^[a-f0-9]{64}$/i.test(value.sha256 || '') ? {sha256:value.sha256.toLowerCase()} : {})
  }
}

function commonsItem(page, kind) {
  const file = page?.imageinfo?.[0]
  const metadata = file?.extmetadata
  const download = httpsURL(file?.url, new Set([uploadHost]))
  const source = httpsURL(file?.descriptionurl, new Set([commonsHost]))
  if (!Number.isSafeInteger(page?.pageid) || page.pageid <= 0 || file?.mediatype !== 'AUDIO' ||
      !download || !source || page.categories?.length || plain(metadata?.Restrictions?.value)) return null
  const license = matchLicense(metadata?.LicenseUrl?.value, metadata?.LicenseShortName?.value)
  const author = plain(metadata?.Artist?.value)
  if (!license || !author || /^(unknown|unknowable|own work|anonymous|\?)$/i.test(author)) return null
  const title = plain(page.title?.replace(/^File:/i,'').replace(/\.[a-z0-9]+$/i,''))
  const sha1 = /^[a-f0-9]{40}$/i.test(file.sha1 || '') ? file.sha1 : undefined
  const attribution = plain(metadata.Attribution?.value)
  download.search = ''
  download.hash = ''
  const revision = createHash('sha256').update(JSON.stringify([sha1,file.timestamp,file.size,download.href,license,author,attribution])).digest('hex')
  return sanitizeItem({
    id:'commons-' + page.pageid + '-' + revision.slice(0,16).toLowerCase(),
    kind, title, source:'Wikimedia Commons', sourceURL:source.href,
    downloadURL:download.href, license, author, attribution,
    fileExtension:path.posix.extname(download.pathname).slice(1), bytes:file.size, duration:file.duration, sha1
  })
}

function audioCredit(item) {
  return { id:item.id, name:item.title, author:item.author, source:item.source, sourceURL:item.sourceURL,
    license:item.license, licenseURL:item.licenseURL, attribution:item.attribution }
}

function projectAudioCredit(value) {
  if (!value || !licenses.has(value.license) || !httpsURL(value.sourceURL, sourceHosts)) return
  const id = clean(value.id, 160)
  const name = clean(value.name)
  const source = clean(value.source, 80)
  const author = clean(value.author, 350)
  if (!id || !name || !source || !author) return
  return { id, name, source, author, sourceURL:new URL(value.sourceURL).href, license:value.license,
    licenseURL:licenses.get(value.license), attribution:clean(value.attribution,650) || name + ' — ' + author }
}

function attributionText(credit) {
  return credit.attribution + ' · ' + credit.license + '\n' + credit.sourceURL + '\n' + credit.licenseURL
}

function networkGate(limit) {
  let active = 0
  const waiting = []
  return async task => {
    if (active >= limit) await new Promise(resolve => waiting.push(resolve))
    else active++
    try { return await task() }
    finally {
      const resume = waiting.shift()
      if (resume) resume()
      else active--
    }
  }
}

async function trustedFetch(fetchURL, input, hosts, options) {
  let url = httpsURL(input, hosts)
  for (let hop = 0; url && hop <= 4; hop++) {
    const response = await fetchURL(url.href, { ...options, redirect:'manual', credentials:'omit' })
    if (![301,302,303,307,308].includes(response.status)) {
      if (!response.ok || (response.url && !httpsURL(response.url, hosts))) {
        await response.body?.cancel().catch(() => {})
        throw Error('The audio source is unavailable. Try again later.')
      }
      return response
    }
    const destination = response.headers.get('location')
    await response.body?.cancel().catch(() => {})
    url = destination ? httpsURL(new URL(destination, url).href, hosts) : null
  }
  throw Error('The audio source redirected to an unsupported address.')
}

async function limitedBuffer(response, maximum) {
  const blocks = []
  let length = 0
  if (!response.body) throw Error('The audio source returned no data.')
  for await (const block of Readable.fromWeb(response.body)) {
    length += block.length
    if (length > maximum) throw Error('The audio response was too large.')
    blocks.push(block)
  }
  return Buffer.concat(blocks, length)
}

function createAudioLibrary({ directory, catalogPath, fetchURL = fetch, probe }) {
  const savedDirectory = path.join(directory, 'Saved')
  const previewsDirectory = path.join(directory, 'Previews')
  const downloaded = new Map()
  const foundOnline = new Map()
  const previewed = new Map()
  const pending = new Map()
  const onlinePages = new Map()
  const transfer = networkGate(3)
  let initialized

  const slot = (folder, id) => path.join(folder, createHash('sha256').update(id).digest('hex'))
  const filename = (folder, item) => path.join(slot(folder, item.id), 'audio.' + item.fileExtension)
  async function init() {
    const bundled = JSON.parse(await fs.readFile(catalogPath,'utf8'))
    if (bundled.version !== 1 || !Array.isArray(bundled.items)) throw Error('The bundled audio catalog could not be opened.')
    await fs.rm(previewsDirectory,{recursive:true,force:true}).catch(() => {})
    const items = new Map(bundled.items.map(sanitizeItem).filter(Boolean).map(item => [item.id,item]))
    const folders = await fs.readdir(savedDirectory, {withFileTypes:true}).catch(error => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    for (const entry of folders) {
      if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name)) continue
      try {
        const record = await fs.readFile(path.join(savedDirectory,entry.name,'source.json'),'utf8').then(JSON.parse)
        const known = sanitizeItem(record.item)
        if (!known || slot(savedDirectory,known.id) !== path.join(savedDirectory,entry.name)) continue
        const file = filename(savedDirectory,known)
        const stats = await fs.lstat(file)
        if (stats.isFile() && stats.size === record.bytes && stats.size > 0 && stats.size <= mediaLimit) {
          downloaded.set(known.id,{ item:known, path:file, bytes:stats.size })
        }
      } catch { /* A partial or removed item is unavailable until it is downloaded again. */ }
    }
    return items
  }
  const ready = () => initialized ??= init().catch(error => { initialized = undefined; throw error })
  const resultItem = item => ({
    id:item.id, kind:item.kind, title:item.title, titleZh:item.titleZh, author:item.author, category:item.category,
    tags:item.tags, source:item.source, sourceURL:item.sourceURL, license:item.license, licenseURL:item.licenseURL, attribution:item.attribution,
    duration:downloaded.get(item.id)?.item.duration ?? item.duration, downloaded:downloaded.has(item.id)
  })

  async function search({ query, kind, source = 'catalog', category, limit, offset = 0 } = {}) {
    const catalog = await ready()
    const amount = Math.max(1, Math.min(48, Number.isSafeInteger(limit) ? limit : 36))
    const prompt = clean(query,100)
    const start = Number.isSafeInteger(offset) ? Math.max(0,offset) : 0
    const mode = kind === 'sfx' ? 'sfx' : 'bgm'
    if (source === 'commons') return searchOnline(prompt,mode,start,amount)
    const selection = source === 'downloaded' ? [...downloaded.values()].map(record => record.item) : [...catalog.values()]
    const terms = prompt.toLowerCase().split(/\s+/).filter(Boolean)
    const eligible = selection.filter(item => (!kind || item.kind === kind) && (!category || item.category === category))
    const matches = eligible.filter(item => {
      const field = [item.title,item.titleZh,item.category,item.author,item.source,...item.tags].join(' ').toLowerCase()
      return terms.every(term => field.includes(term))
    })
    return { items:matches.slice(start,start+amount).map(resultItem), total:matches.length,
      nextOffset:start+amount < matches.length ? start+amount : null,
      categories:[...new Set(selection.filter(item => !kind || item.kind === kind).map(item => item.category).filter(Boolean))] }
  }

  async function searchOnline(prompt, kind, offset, amount) {
    const words = prompt.replace(/[^\p{L}\p{N}\p{M}\s-]/gu,' ').split(/\s+/).filter(Boolean)
    const translated = onlineTerms.get(prompt) || words.map(word => onlineTerms.get(word) || word).join(' ')
    if (!translated) return { items:[], nextOffset:null }
    const url = new URL('https://' + commonsHost + '/w/api.php')
    const terms = kind === 'bgm' && !/\b(?:music|song|piano|orchestral|instrumental|symphony|guitar)\b/i.test(translated)
      ? translated + ' music' : translated
    const parameters = {
      action:'query', format:'json', formatversion:'2', generator:'search', gsrnamespace:'6',
      gsrsearch:'filetype:audio ' + terms, gsrlimit:String(Math.min(30,amount)), gsroffset:String(Math.min(500,offset)),
      prop:'categories|imageinfo', clcategories:'Category:Do not use|Category:Do not index',
      iiprop:'url|mime|mediatype|size|timestamp|sha1|extmetadata',
      iiextmetadatafilter:'LicenseShortName|LicenseUrl|Artist|Attribution|Restrictions'
    }
    const key = JSON.stringify([kind,translated,offset,amount])
    let page = onlinePages.get(key)
    if (!page || Date.now() - page.completedAt > 5 * 60 * 1000) {
      const work = (async () => {
        const matches = new Map()
        let next = offset
        // A page can be dominated by excluded licences. Look ahead only until there are useful results.
        for (let i = 0; i < 3 && next !== null && next <= 500; i++) {
          url.search = new URLSearchParams({ ...parameters, gsroffset:String(next) }).toString()
          const response = await trustedFetch(fetchURL,url.href,new Set([commonsHost]),{
            signal:AbortSignal.timeout(15_000),
            headers:{ Accept:'application/json', 'User-Agent':clientName, 'Api-User-Agent':clientName }
          })
          const json = JSON.parse((await limitedBuffer(response,commonsLimit)).toString('utf8'))
          if (json.error) throw Error('Wikimedia Commons could not complete this search.')
          const pages = Array.isArray(json.query?.pages) ? json.query.pages : []
          for (const info of pages.sort((left,right) => left.index - right.index)) {
            const item = commonsItem(info,kind)
            if (item) matches.set(item.id,item)
          }
          const continuation = json.continue?.gsroffset
          next = Number.isSafeInteger(continuation) && continuation > next && continuation <= 500 ? continuation : null
          if (matches.size) break
        }
        return {items:[...matches.values()],nextOffset:next}
      })()
      page = { work, completedAt:Date.now() }
      onlinePages.set(key,page)
      if (onlinePages.size > 35) onlinePages.delete(onlinePages.keys().next().value)
      work.catch(() => { if (onlinePages.get(key) === page) onlinePages.delete(key) })
    }
    const result = await page.work
    for (const item of result.items) {
      foundOnline.delete(item.id)
      foundOnline.set(item.id,item)
      if (foundOnline.size > 500) foundOnline.delete(foundOnline.keys().next().value)
    }
    return { items:result.items.map(resultItem), nextOffset:result.nextOffset }
  }

  async function find(id) {
    const catalog = await ready()
    const item = catalog.get(id) || foundOnline.get(id) || downloaded.get(id)?.item
    if (!item) throw Error('Search the audio library again to select this item.')
    return item
  }

  async function acquired(id, persistent) {
    const item = await find(id)
    const saved = downloaded.get(id)
    if (saved && (await fs.lstat(saved.path).catch(() => null))?.isFile()) return saved
    if (saved) downloaded.delete(id)
    const key = (persistent ? 'saved:' : 'preview:') + id
    const existing = pending.get(key)
    if (existing) return existing
    const alternate = pending.get((persistent ? 'preview:' : 'saved:') + id)
    if (alternate) {
      if (!persistent) return alternate
      const saved = alternate.then(savePreview).finally(() => pending.delete(key))
      pending.set(key,saved)
      return saved
    }
    const work = transfer(async () => {
      const cached = previewed.get(id)
      if (cached && (await fs.lstat(cached.path).catch(() => null))?.isFile()) {
        return persistent ? savePreview(cached) : cached
      }
      const parent = persistent ? savedDirectory : previewsDirectory
      const destination = filename(parent,item)
      await fs.mkdir(path.dirname(destination),{recursive:true})
      const temporary = path.join(path.dirname(destination),'transfer-' + randomUUID() + '.' + item.fileExtension)
      let bytes = 0
      try {
        const signal = AbortSignal.timeout(120_000)
        const hash = createHash('sha256')
        const sourceHash = item.sha1 && createHash('sha1')
        const response = await trustedFetch(fetchURL,item.downloadURL,mediaHosts,{signal})
        const length = Number(response.headers.get('content-length'))
        const mime = response.headers.get('content-type') || ''
        if (!response.body || length > mediaLimit || /(?:text\/html|application\/json)/i.test(mime)) {
          await response.body?.cancel().catch(() => {})
          throw Error('The source did not return a supported audio file.')
        }
        const check = new Transform({ transform(block, _encoding, done) {
          bytes += block.length
          if (bytes > mediaLimit) return done(Error('The audio file exceeds 80 MB.'))
          hash.update(block)
          sourceHash?.update(block)
          done(null,block)
        } })
        await pipeline(Readable.fromWeb(response.body),check,createWriteStream(temporary,{flags:'wx'}),{signal})
        const digest = hash.digest('hex')
        if (!bytes || (item.bytes && item.bytes !== bytes) || (item.sha256 && item.sha256 !== digest) ||
            (sourceHash && sourceHash.digest('hex') !== item.sha1)) {
          throw Error('The file differs from the published audio version. Refresh the search and retry.')
        }
        const media = await probe(temporary)
        if (media?.kind !== 'audio' || !(media.duration > 0) || media.duration > 3600) {
          throw Error('The source file is not playable audio.')
        }
        const record = { item:{...item,duration:media.duration}, path:destination, bytes, media }
        await fs.rename(temporary,destination)
        if (persistent) await registerDownload(record)
        else rememberPreview(record)
        return record
      } finally {
        await fs.rm(temporary,{force:true}).catch(() => {})
      }
    }).finally(() => pending.delete(key))
    pending.set(key,work)
    return work
  }

  async function registerDownload(record) {
    const sidecar = path.join(path.dirname(record.path),'source.json')
    const temporary = sidecar + '.' + randomUUID()
    try {
      await fs.writeFile(temporary,JSON.stringify({item:record.item,bytes:record.bytes}),{flag:'wx'})
      await fs.rename(temporary,sidecar)
      downloaded.set(record.item.id,record)
    } finally { await fs.rm(temporary,{force:true}).catch(() => {}) }
  }

  function rememberPreview(record) {
    previewed.set(record.item.id,record)
    if (previewed.size <= 5) return
    const oldest = previewed.keys().next().value
    const previous = previewed.get(oldest)
    previewed.delete(oldest)
    // Open preview handles are spread across the application process, so retain the current audio.
    if (![...pending.keys()].some(key => key.endsWith(':' + oldest))) {
      void fs.rm(previous.path,{force:true}).catch(() => {})
    }
  }

  async function savePreview(record) {
    const destination = filename(savedDirectory,record.item)
    await fs.mkdir(path.dirname(destination),{recursive:true})
    const temporary = destination + '.' + randomUUID()
    try {
      await fs.copyFile(record.path,temporary)
      await fs.rename(temporary,destination)
      const saved = { ...record,path:destination }
      await registerDownload(saved)
      return saved
    } finally { await fs.rm(temporary,{force:true}).catch(() => {}) }
  }

  return { search, find, preview:id => acquired(id, false), download:id => acquired(id, true) }
}

module.exports = { createAudioLibrary, audioCredit, attributionText, projectAudioCredit }
