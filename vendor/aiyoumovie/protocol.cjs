'use strict'
const { randomBytes, timingSafeEqual } = require('node:crypto')
const fs = require('node:fs/promises')
const http = require('node:http')
const path = require('node:path')
const instructions = [
  'AIYOUMOVIE edits the active local project. Times and durations are in seconds.',
  'Use get_project and list_media to inspect the timeline and existing media. Ask the person to import missing files in the editor.',
  'Begin one edit plan and pass its plan_id to every staged edit. Reuse provisional clip IDs. Read the finished draft before submit_edit_plan.',
  'Set subtitles with explicit timed cues. Use list_looks for available grades.',
  'Do not claim that edits or exports have happened until get_edit_plan_status confirms them.',
].join(' ')

const string = description => ({ type: 'string', description })
const number = description => ({ type: 'number', description })
const boolean = description => ({ type: 'boolean', description })
const oneOf = (values, description) => ({ type: 'string', enum: values, description })
const array = (items, description) => ({ type: 'array', items, description })
const planID = string('Draft ID from begin_edit_plan.')
const clipID = string('Timeline clip ID from the current draft.')
const start = number('Start time on the timeline, in seconds.')
const duration = number('Duration on the timeline, in seconds.')
const track = string('Track ID or displayed track name, such as V1 or A1.')

function object(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

function tool(name, description, properties = {}, required = []) {
  return {
    name, description, inputSchema: object(properties, required),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }
}

function stage(name, description, properties = {}, required = []) {
  return tool(name, 'Stage in the edit plan. ' + description, { ...properties, plan_id: planID }, [...required, 'plan_id'])
}

const tools = [
  tool('get_project', 'Read sequence settings, tracks and clips with their IDs and times. Supply plan_id to read the draft.', { plan_id: planID }),
  tool('list_media', 'Read media already imported in the editor, including asset IDs, names, and durations.', { plan_id: planID }),
  tool('list_looks', 'List built-in looks and the .cube LUTs already in this project or draft.', { plan_id:planID }),
  tool('begin_edit_plan', 'Create an isolated draft for a complete edit. Returns the plan ID.', { goal: string('Short summary of the requested edit.') }, ['goal']),
  tool('submit_edit_plan', 'Present the entire draft for human confirmation. This does not execute it.', { plan_id: planID }, ['plan_id']),
  tool('get_edit_plan_status', 'Read the state or receipt for a staged or completed edit plan.', { plan_id: planID }, ['plan_id']),
  tool('discard_edit_plan', 'Abandon the uncommitted draft.', { plan_id: planID }, ['plan_id']),
  stage('add_clip', 'Place an imported asset on the timeline.', {
    asset_id: string('ID from list_media.'), track, start, duration, source_start: number('Beginning of the source range in the asset.'),
  }, ['asset_id']),
  stage('split_clip', 'Split an existing clip and return the right-hand clip ID.', {
    clip_id: clipID, at: number('A timeline time strictly inside the clip.'),
  }, ['clip_id', 'at']),
  stage('trim_clip', 'Adjust the start or end edge of an existing clip.', {
    clip_id: clipID, start, end: number('End time on the timeline, in seconds.'),
  }, ['clip_id']),
  stage('move_clip', 'Move an existing clip in time or onto a track of the same kind.', {
    clip_id: clipID, start, track,
  }, ['clip_id', 'start']),
  stage('delete_clips', 'Remove selected clips and optionally close the time gaps.', {
    clip_ids: array(clipID, 'IDs of clips to remove.'), ripple: boolean('Close subsequent gaps created by the removed clips.'),
  }, ['clip_ids']),
  stage('add_track', 'Insert a video or audio track.', { kind: oneOf(['video', 'audio'], 'Track kind.') }, ['kind']),
  stage('set_track', 'Set track visibility, mute, edit lock or audio level.', {
    track, hidden: boolean('Hide the track.'), muted: boolean('Mute the track.'),
    locked: boolean('Lock the track against edits.'), gain_db: number('Track level in decibels.'),
  }, ['track']),
  stage('add_title', 'Place a text title over the picture.', { text: string('Title words.'), start, duration, track }, ['text']),
  stage('add_solid', 'Place a solid colour on a video track.', {
    color: string('Hex colour, such as #255AB5.'), start, duration, track,
  }),
  stage('set_captions', 'Set explicit timeline cues. With no arguments, caption audible clips.', {
    clip_ids:array(clipID,'Clips to transcribe, or whose generated subtitles to remove.'),
    language:string('Speech language code, such as zh, en or auto.'),
    cues: array(object({
      start, end: number('Timeline end of the cue.'), text: string('Verified subtitle text.'),
    }, ['start', 'end', 'text']), 'Timed cue list.'),
    append: boolean('Append cues to the existing captions.'),
    remove: boolean('Clear existing captions.'),
    size:number('Caption text size at 1080 pixels high, 28–140.'),
    position:number('Vertical anchor from 0.1 (top) to 0.95 (bottom).'),
    highlight:boolean('Light up recognized words as they are spoken.'),
    hidden:boolean('Hide the caption track in preview and export.'),
    edit:array(object({at:number('Timeline seconds within the caption.'),text:string('Replacement text, or empty to remove the cue.')},['at','text']),'Caption text corrections.'),
  }),
  stage('set_grade', 'Apply or change per-clip grade. An existing look from list_looks, imported LUT reference, absolute local .cube path, or none is accepted.', {
    clip_ids:array(clipID,'Visual clip IDs.'), look:string('Look name, LUT ID, absolute .cube path, or none.'),
    look_intensity:number('LUT strength from 0 to 1.'), exposure:number('Exposure in stops, −2 to 2.'),
    contrast:number('Contrast, −50 to 50.'), saturation:number('Saturation, −100 to 100.'),
    temperature:number('Color warmth, −50 to 50.'), tint:number('Green to magenta, −50 to 50.'),
    shadows_level:number('Shadow brightness, −100 to 100.'), midtones_level:number('Midtone brightness, −100 to 100.'),
    highlights_level:number('Highlight brightness, −100 to 100.'), enabled:boolean('Show or bypass the grade.'),
  }, ['clip_ids']),
  stage('set_speed', 'Set a single playback multiplier from 0.05 to 100 and keep the clip’s source segment.', {
    clip_id:clipID, speed:number('Playback multiplier.')
  }, ['clip_id','speed']),
  stage('set_speed_ramp', 'Ease between speeds over a clip and its linked audio, preserving source media and retiming the cut. from and to use source seconds.', {
    clip_id:clipID, speed:number('Center playback multiplier 0.05 to 100.'),
    from:number('Source second when center speed is reached.'), to:number('Source second when easing out begins.'),
    ease:number('Length of each eased section in source seconds.'),
    around:number('Speed multiplier before and after the center section.'),
    remove:boolean('Remove the curve and retain the current center speed.'),
  }, ['clip_id']),
  stage('set_transition', 'Add or remove a transition from the previous touching clip on the same visual track.', {
    clip_id:clipID, kind:oneOf(['dissolve','dipToBlack','wipe','none'],'Transition type.'),
    duration:number('Transition duration in timeline seconds.'),
  }, ['clip_id','kind']),
  stage('set_audio', 'Adjust the sound level and fades for an audio clip.', {
    clip_id: clipID, gain_db: number('Sound level in decibels.'), fade_in: number('Fade in, in seconds.'), fade_out: number('Fade out, in seconds.'),
  }, ['clip_id']),
  stage('set_sequence', 'Adjust the output frame size or frame rate.', {
    width: { type: 'integer' }, height: { type: 'integer' }, fps: number('Frames per second.'),
  }),
  stage('export', 'Queue an MP4 export after the edit is approved.', {
    name: string('Filename without extension.'), format: oneOf(['video'], 'MP4 video output.'),
    wait: boolean('Report the file on completion.'),
  }),
]
const toolsByName = new Map(tools.map(definition => [definition.name, definition]))
const protocolVersions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const planPattern = /^[a-f0-9]{32}$/
const sessionPattern = /^(?:session-)?[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const projectPattern = /^[a-z0-9][a-z0-9_-]{0,127}$/i
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const listenIP = '127.0.0.1'
const languageTag = language => language === 'en' ? 'en' : 'zh'

function validValue(value, schema) {
  if (schema.enum && !schema.enum.includes(value)) return false
  switch (schema.type) {
    case 'object':
      return record(value) && schema.required.every(key => Object.hasOwn(value, key)) &&
        Object.entries(value).every(([key, entry]) => Object.hasOwn(schema.properties, key) && validValue(entry, schema.properties[key]))
    case 'array':
      return Array.isArray(value) && value.every(entry => validValue(entry, schema.items))
    case 'boolean':
    case 'string':
      return typeof value === schema.type
    case 'integer':
      return Number.isSafeInteger(value)
    case 'number':
      return Number.isFinite(value)
    default:
      return false
  }
}

function reply(response, status, body) {
  if (body === undefined) return response.writeHead(status).end()
  const content = JSON.stringify(body)
  response.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(content) }).end(content)
}

function matchesToken(authorization, token) {
  if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) return false
  const supplied = Buffer.from(authorization.slice(7))
  return supplied.length === token.length && timingSafeEqual(supplied, token)
}

const maxBodySize = 1024 * 1024

async function readRequest(request) {
  const bytes = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > maxBodySize) {
      const error = new Error('Editor request is too large.')
      error.status = 413
      throw error
    }
    bytes.push(chunk)
  }
  return JSON.parse(Buffer.concat(bytes).toString('utf8'))
}

function allowedNotification(method, params) {
  if (method === 'movie/plan_bound') {
    return typeof params.plan_id === 'string' && planPattern.test(params.plan_id) &&
      typeof params.session_id === 'string' && sessionPattern.test(params.session_id) &&
      Number.isSafeInteger(params.turn) && params.turn > 0
  }
  if (method === 'movie/turn_ended') {
    return ['finished', 'failed', 'cancelled'].includes(params.kind) &&
      (params.code === undefined || (typeof params.code === 'string' && /^[A-Z0-9_-]{1,64}$/.test(params.code))) &&
      Array.isArray(params.plan_ids) && params.plan_ids.length > 0 && params.plan_ids.length <= 100 &&
      params.plan_ids.every(id => typeof id === 'string' && planPattern.test(id))
  }
  return false
}

async function dispatch(project, edit, message, response) {
  const { id, method, params = {} } = message
  function error(code, detail) {
    return reply(response, 200, { jsonrpc: '2.0', id: id ?? null, error: { code, message: detail } })
  }
  function result(value) {
    return reply(response, 200, { jsonrpc: '2.0', id, result: value })
  }
  if (!record(params) || (id !== undefined && id !== null && typeof id !== 'number' && typeof id !== 'string')) {
    return error(-32602, 'Invalid editor request parameters.')
  }
  if (!Object.hasOwn(message, 'id')) {
    if (allowedNotification(method, params)) await edit(project.id, method, params)
    return reply(response, 202)
  }
  switch (method) {
    case 'initialize':
      return result({
        protocolVersion: protocolVersions.includes(params.protocolVersion) ? params.protocolVersion : protocolVersions[0],
        serverInfo: { name: 'aiyoumovie', title: 'AIYOUMOVIE', version: '0.1.7' },
        capabilities: { tools: { listChanged: false } },
        instructions,
      })
    case 'ping':
      return result({})
    case 'tools/list':
      return result({ tools })
    case 'resources/list':
      return result({ resources: [] })
    case 'resources/templates/list':
      return result({ resourceTemplates: [] })
    case 'prompts/list':
      return result({ prompts: [] })
    case 'tools/call': {
      const definition = toolsByName.get(params.name)
      const args = params.arguments ?? {}
      if (!definition) return error(-32602, 'Unknown editor tool.')
      if (!validValue(args, definition.inputSchema) || (args.plan_id !== undefined && !planPattern.test(args.plan_id))) {
        return error(-32602, 'The editor tool arguments do not match its input schema.')
      }
      try {
        const value = await edit(project.id, params.name, args)
        return result({ content: [{ type: 'text', text: JSON.stringify(value ?? {}) }], isError: false })
      } catch (cause) {
        const text = cause instanceof Error ? cause.message : 'The editor action failed.'
        return result({ content: [{ type: 'text', text }], isError: true })
      }
    }
    default:
      return error(-32601, 'Unknown editor method.')
  }
}

function endpoint(scope, edit) {
  const token = Buffer.from(scope.token)
  return http.createServer({ requestTimeout: 20_000, headersTimeout: 10_000 }, async (request, response) => {
    const localHost = `${listenIP}:${scope.server.address()?.port}`
    if (request.headers.host !== localHost || request.headers.origin !== undefined) return reply(response, 403)
    if (request.url !== '/movie-agent') return reply(response, 404)
    if (scope.closed || !matchesToken(request.headers.authorization, token)) return reply(response, 401)
    if (request.method === 'DELETE') return reply(response, 204)
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST, DELETE')
      return reply(response, 405)
    }
    if (Number(request.headers['content-length']) > maxBodySize) return reply(response, 413)
    let message
    try {
      message = await readRequest(request)
    } catch (error) {
      if (!response.destroyed) reply(response, error.status || 400)
      return
    }
    if (!record(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return reply(response, 400)
    if (scope.closed) return reply(response, 401)
    try {
      await dispatch(scope.project, (id, method, params) => edit(id, method, params, scope.provider), message, response)
    } catch {
      if (!response.headersSent) reply(response, 500)
      else response.end()
    }
  })
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, listenIP, () => {
      server.off('error', reject)
      // An unavailable listener is treated as a project workbench failure by its owner.
      server.on('error', () => {})
      resolve(`http://${listenIP}:${server.address().port}/movie-agent`)
    })
  })
}

module.exports = {endpoint,listen,tools}
