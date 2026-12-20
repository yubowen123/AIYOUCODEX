'use strict';

const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const temporal = require('./renderer/temporal.js');
const { gradeKey, bakeCube, applyColor } = require('./color.cjs');
const { videoRetiming, tempoCurve, transitionFilters } = require('./render-effects.cjs');

const videoKinds = new Set(['video', 'image', 'solid']);
const stillFormats = new Set(['image2', 'jpeg_pipe', 'png_pipe', 'webp_pipe', 'bmp_pipe',
  'tiff_pipe', 'psd_pipe', 'dpx_pipe', 'exr_pipe', 'heic', 'jxl_pipe']);
const commandPrefix = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y'];
const sampleRate = 48_000;
const decimal = number => number.toFixed(8).replace(/\.?0+$/, '') || '0';
const nonNegative = value => Number.isFinite(value) ? Math.max(0, value) : 0;
const frameRate = value => {
  const [numerator, denominator = '1'] = String(value).split('/');
  return Number(numerator) / Number(denominator);
};

function fileInput(source) {
  return ['-protocol_whitelist', 'file', '-i', source];
}

function checkCancelled(signal) {
  if (signal?.aborted) throw new DOMException('Media operation was cancelled.', 'AbortError');
}

function run(program, args, { cwd, signal, onLine } = {}) {
  checkCancelled(signal);
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      cwd, signal, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let diagnostics = '';
    let partialLine = '';
    let failure;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (!onLine) {
        output += chunk;
        return;
      }
      partialLine += chunk;
      const lines = partialLine.split(/\r?\n/);
      partialLine = lines.pop();
      for (const line of lines) onLine(line);
    });
    child.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-14_000); });
    child.on('error', error => {
      // Wait for close before removing partial output, especially on Windows where it can still be open.
      failure = error;
    });
    child.on('close', code => {
      if (signal?.aborted) {
        reject(new DOMException('Media operation was cancelled.', 'AbortError'));
      } else if (failure) {
        reject(failure);
      } else if (code !== 0) {
        reject(new Error(diagnostics.trim() || `${path.basename(program)} exited with code ${code}.`));
      } else {
        resolve(output);
      }
    });
  });
}

async function localFile(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error('Media requires a local absolute path.');
  const source = path.resolve(value);
  const stats = await fs.stat(source);
  if (!stats.isFile()) throw new Error(`Media is not a file: ${path.basename(source)}`);
  return { source, stats };
}

async function inspectMediaPaths(paths, probe) {
  if (!Array.isArray(paths) || paths.some(input => typeof input !== 'string' || !path.isAbsolute(input))) {
    throw new Error('Media requires a local absolute path.');
  }
  const results = [];
  const concurrentProbes = 4;
  for (let offset = 0; offset < paths.length; offset += concurrentProbes) {
    const batch = paths.slice(offset, offset + concurrentProbes);
    results.push(...await Promise.all(batch.map(async input => {
      try {
        const filename = await fs.realpath(input);
        return { filename, probe: await probe(filename) };
      } catch {
        return { failed: path.basename(input) };
      }
    })));
  }
  return results;
}

function inspectStreams(metadata, source) {
  const video = metadata.streams?.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  const audio = metadata.streams?.find(stream => stream.codec_type === 'audio');
  if (!video && !audio) throw new Error('The file has no playable video, image, or audio stream.');

  const formats = (metadata.format?.format_name ?? '').split(',');
  const length = Math.max(...[metadata.format?.duration, video?.duration, audio?.duration, 0]
    .map(Number).filter(number => Number.isFinite(number) && number >= 0));
  const still = video && !audio && (formats.some(format => stillFormats.has(format)) ||
    (!length && /\.(avif|heif|heic)$/i.test(source)));
  const kind = still ? 'image' : video ? 'video' : 'audio';
  if (!still && length === 0) throw new Error('The playable stream does not have a duration.');
  const fps = [video?.avg_frame_rate, video?.r_frame_rate].map(frameRate)
    .find(value => Number.isFinite(value) && value > 0) ?? 0;
  const rotation = Number(video?.side_data_list?.find(item => item.rotation !== undefined)?.rotation ??
    video?.tags?.rotate ?? 0);
  const swap = Math.abs(Math.round(rotation / 90)) % 2 === 1;
  const [sampleWidth, sampleHeight] = String(video?.sample_aspect_ratio).split(':').map(Number);
  const sampleAspect = sampleWidth / sampleHeight;
  const codedWidth = video?.width ?? 0;
  const displayWidth = codedWidth > 0 && Number.isFinite(sampleAspect) && sampleAspect > 0
    ? Math.max(1, Math.round(codedWidth * sampleAspect)) : codedWidth;
  const displayHeight = video?.height ?? 0;
  return {
    kind,
    duration: still ? 0 : length,
    width: swap ? displayHeight : displayWidth,
    height: swap ? displayWidth : displayHeight,
    hasAudio: Boolean(audio),
    fps: kind === 'video' ? fps : 0,
    videoCodec: video?.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
    pixelFormat: video?.pix_fmt ?? null,
  };
}

function browserCanPlay(source, info) {
  const extension = path.extname(source).toLowerCase();
  if (info.kind === 'image') {
    return ({ '.png': 'png', '.jpg': 'mjpeg', '.jpeg': 'mjpeg', '.webp': 'webp' })[extension] === info.videoCodec;
  }
  if (info.kind === 'audio') {
    return ({ '.m4a': 'aac', '.mp3': 'mp3', '.wav': 'pcm_s16le' })[extension] === info.audioCodec;
  }
  return ['.mp4', '.m4v'].includes(extension) && info.videoCodec === 'h264' &&
    ['yuv420p', 'yuvj420p'].includes(info.pixelFormat) && (!info.hasAudio || info.audioCodec === 'aac');
}

function fitFrame(width, height) {
  return `scale=w=${width}:h=${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1`;
}

function encoding(preset, quality) {
  return ['-c:v', 'libx264', '-preset', preset, '-crf', String(quality), '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'];
}

function tempoFilters(speed) {
  const factors = [];
  let remaining = speed;
  while (remaining > 2) { factors.push(2); remaining /= 2; }
  while (remaining < 0.5) { factors.push(0.5); remaining *= 2; }
  if (remaining !== 1) factors.push(remaining);
  return factors.map(factor => `atempo=${decimal(factor)}`);
}

function clipColor(value, fallback) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.slice(1) : fallback;
}

function assTime(centiseconds) {
  const hours = Math.floor(centiseconds / 360_000);
  const minutes = Math.floor(centiseconds / 6_000) % 60;
  const seconds = Math.floor(centiseconds / 100) % 60;
  const pad = value => String(value).padStart(2, '0');
  return `${hours}:${pad(minutes)}:${pad(seconds)}.${pad(centiseconds % 100)}`;
}

function writeAss(width, height, textClips, fontName, captionStyle) {
  const styleSize = Number.isFinite(captionStyle?.size) ? Math.min(140, Math.max(28, captionStyle.size)) : null;
  const captionBase = captionStyle?.shortSide ? Math.min(width, height) : height;
  const captionSize = Math.max(12, Math.round(captionBase * (styleSize ? styleSize / 1080 : 0.047)));
  const titleSize = Math.max(18, Math.round(height * 0.075));
  const horizontalMargin = Math.round(width * 0.055);
  const bottomMargin = Math.round(height * 0.07);
  const outline = decimal(Math.max(1, height / 500));
  const bgr = (value, fallback) => clipColor(value, fallback).match(/../g).reverse().join('');
  const captionColor = bgr(captionStyle?.textColor, 'ffffff');
  const highlightColor = bgr(captionStyle?.highlightColor, 'efc473');
  const captionOutline = bgr(captionStyle?.outlineColor, '000000');
  const style = (name, size, alignment, bold, margin, color, border, weight) =>
    `Style: ${name},${fontName},${size},&H00${color},&H00${color},&H00${border},&H90000000,${bold},0,0,0,100,100,0,0,1,${weight},0,${alignment},${horizontalMargin},${horizontalMargin},${margin},1`;
  const header = [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${width}`, `PlayResY: ${height}`,
    'WrapStyle: 0', 'ScaledBorderAndShadow: yes', '', '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    style('Caption', captionSize, 2, -1, bottomMargin, captionColor, captionOutline, captionStyle?.outline === false ? 0 : outline),
    style('Title', titleSize, 5, -1, 0, 'ffffff', '000000', outline),
    '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const escapeText = value => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/\\/g, '\\\u2060').replaceAll('{', '\\{').replace(/\r\n?|\n/g, '\\N');
  const events = textClips.flatMap(clip => {
    const start = Math.round(clip.start * 100);
    const end = Math.max(start + 1, Math.round((clip.start + clip.duration) * 100));
    // Ass override sequences must remain ordinary text when they were typed by the user.
    const title = clip.kind === 'title';
    const color = clipColor(clip.color)?.match(/../g).reverse().join('');
    const fadeIn = Math.round(clip.fadeIn * 1000);
    const fadeOut = Math.round(clip.fadeOut * 1000);
    const position = Number.isFinite(captionStyle?.position) ? Math.min(0.95, Math.max(0.10, captionStyle.position)) : null;
    const formatting = [
      color ? `\\1c&H${color}&` : '',
      fadeIn || fadeOut ? `\\fad(${fadeIn},${fadeOut})` : '',
      !title && position ? `\\an5\\pos(${width / 2},${Math.round(height * position)})` : '',
    ].join('');
    const dialogue = (from, to, text) =>
      `Dialogue: ${title ? 0 : 1},${assTime(from)},${assTime(to)},${title ? 'Title' : 'Caption'},,0,0,0,,${formatting ? `{${formatting}}` : ''}${text}`;
    const caption = escapeText(clip.text);
    if (title || !captionStyle?.highlight || !Array.isArray(clip.wordTimings) || !clip.wordTimings.length) {
      return [dialogue(start, end, caption)];
    }
    const timed = [];
    let positionInText = 0;
    let cursor = start;
    for (const word of clip.wordTimings.slice(0, 200)) {
      const token = typeof word?.text === 'string' ? word.text.trim() : '';
      if (!token || !Number.isFinite(word.start) || !Number.isFinite(word.end)) continue;
      const i = clip.text.indexOf(token, positionInText);
      if (i < 0) continue;
      const from = Math.max(cursor, start + Math.round(word.start * 100));
      const to = Math.min(end, start + Math.round(word.end * 100));
      if (to <= from) continue;
      if (from > cursor) timed.push(dialogue(cursor, from, caption));
      const active = escapeText(clip.text.slice(0, i)) + `{\\1c&H${highlightColor}&}` + escapeText(token) +
        `{\\1c&H${captionColor}&}` + escapeText(clip.text.slice(i + token.length));
      timed.push(dialogue(from, to, active));
      positionInText = i + token.length;
      cursor = to;
    }
    if (cursor < end) timed.push(dialogue(cursor, end, caption));
    return timed;
  });
  return [...header, ...events, ''].join('\n');
}

function layout(project) {
  const { width, height, fps } = project;
  if (![width, height].every(value => Number.isInteger(value) && value >= 2 && value <= 8192 && value % 2 === 0)) {
    throw new Error('Export dimensions must be even whole numbers between 2 and 8192.');
  }
  if (!Number.isFinite(fps) || fps < 1 || fps > 240) throw new Error('Invalid export frame rate.');
  const tracks = new Map(project.tracks.map((track, index) => [track.id, { ...track, index }]));
  const assets = new Map(project.assets.map(asset => [asset.id, asset]));
  const clips = project.clips.map(clip => {
    const track = tracks.get(clip.trackId);
    if (!track) throw new Error('An export clip refers to a missing track.');
    if (!Number.isFinite(clip.start) || clip.start < 0 || !Number.isFinite(clip.duration) || clip.duration <= 0) {
      throw new Error('An export clip has invalid timing.');
    }
    const speed = clip.speed ?? 1;
    if (!Number.isFinite(speed) || speed < 0.05 || speed > 100) throw new Error('An export clip has invalid speed.');
    const fadeIn = Math.min(clip.duration, nonNegative(clip.fadeIn));
    const fadeOut = Math.min(clip.duration - fadeIn, nonNegative(clip.fadeOut));
    return { ...clip, track, asset: assets.get(clip.assetId), sourceStart: nonNegative(clip.sourceStart),
      speed, fadeIn, fadeOut };
  }).sort((a, b) => a.track.index - b.track.index || a.start - b.start);
  const duration = Math.max(0, ...clips.map(clip => clip.start + clip.duration));
  if (duration <= 0) throw new Error('There are no timeline clips to export.');
  const hasSolo = [...tracks.values()].some(track => track.solo && !track.muted &&
    (track.kind === 'audio' || track.kind === 'video'));
  return { width, height, fps, clips, duration, tracks, hasSolo, luts: project.luts, captionStyle: project.captionStyle,
    transitions: temporal.transitions(project) };
}

function canHear(clip, hasSolo) {
  return !clip.track.muted && (!hasSolo || clip.track.solo) &&
    (clip.kind === 'audio' || clip.kind === 'video' && clip.embeddedAudio !== false && clip.asset?.hasAudio);
}

function buildGraph({ width, height, fps, clips, duration, hasSolo, luts, transitions }, fontAvailable) {
  const filters = [
    `color=c=black:s=${width}x${height}:r=${decimal(fps)}:d=${decimal(duration)}[v0]`,
    `anullsrc=r=${sampleRate}:cl=stereo:d=${decimal(duration)}[a0]`,
  ];
  const inputs = [];
  const textClips = [];
  const grades = new Map();
  const inEdges = new Map(transitions.map(edge => [edge.toId, edge]));
  const outEdges = new Map(transitions.map(edge => [edge.fromId, edge]));
  let videoCount = 0;
  let audioCount = 0;
  let inputCount = 0;
  for (const clip of clips) {
    const { start, duration: length, kind, track, asset, speed, sourceStart, fadeIn, fadeOut } = clip;
    const visible = videoKinds.has(kind) && !track.hidden;
    const audible = canHear(clip, hasSolo);
    if ((kind === 'title' || kind === 'caption') && !track.hidden && typeof clip.text === 'string' && clip.text.trim()) {
      textClips.push(kind === 'title' && clip.grade ? { ...clip, color: applyColor(clip.grade, luts, clip.color || '#ffffff') } : clip);
    }
    if (!visible && !audible) continue;

    const span = decimal(length);
    const incoming = inEdges.get(clip.id);
    const outgoing = outEdges.get(clip.id);
    const leadIn = incoming && incoming.kind !== 'dipToBlack' ? Math.max(0, start - incoming.start) : 0;
    const tailOut = outgoing && outgoing.kind !== 'dipToBlack' ? Math.max(0, outgoing.end - start - length) : 0;
    const visualStart = start - leadIn;
    const visualLength = length + leadIn + tailOut;
    const frozenLead = incoming?.freezeIn ? leadIn : 0;
    const headSource = visible && !frozenLead ? Math.max(0, temporal.sourceAt(clip, -leadIn)) : sourceStart;
    const pictureEnd = temporal.sourceAt(clip, length + tailOut);
    const soundOffset = Math.max(0, sourceStart - headSource);
    const sourceLength = temporal.sourceLength(clip);
    let input;
    if (kind !== 'solid') {
      if (!asset?.path) throw new Error('A timeline clip refers to missing media.');
      const source = clip.reversedInput?.path || path.resolve(asset.path);
      input = inputCount++;
      if (kind !== 'image') {
        const endSource = Math.max(visible ? pictureEnd : 0, audible ? sourceStart + sourceLength : 0);
        const endRate = temporal.speedAt(clip, endSource);
        const seek = Math.max(0, headSource - (clip.reversedInput?.origin || 0));
        inputs.push('-ss', decimal(seek), '-t', decimal(endSource - headSource + Math.min(0.15, endRate / fps)));
      }
      inputs.push('-threads', '2', ...fileInput(source));
    }
    if (visible) {
      const frame = `frame${videoCount}`;
      const firstFrame = Math.round(visualStart * fps);
      const lastFrame = Math.max(firstFrame + 1, Math.round((visualStart + visualLength) * fps)) - 1;
      const picture = [];
      if (kind === 'solid') {
        picture.push(`color=c=0x${clipColor(clip.color, '000000')}:s=${width}x${height}:r=${decimal(fps)}:d=${decimal(visualLength)}`);
      } else {
        picture.push(`[${input}:V:0]settb=AVTB`, videoRetiming(clip, headSource, pictureEnd),
          `fps=${decimal(fps)}:start_time=0`, fitFrame(width, height), 'format=yuva420p',
          `pad=w=${width}:h=${height}:x=(ow-iw)/2:y=(oh-ih)/2:color=black@1`,
          `tpad=start_mode=clone:start_duration=${decimal(frozenLead)}:stop_mode=clone:stop_duration=${decimal(kind === 'image' ? visualLength : 1 / fps)}`);
      }
      const key = gradeKey(clip.grade, luts);
      if (key) {
        if (!grades.has(key)) grades.set(key, { name: `grade-${grades.size}.cube`, grade: clip.grade });
        picture.push('format=rgba', `lut3d=file=${grades.get(key).name}:interp=trilinear`);
      }
      picture.push(`trim=duration=${decimal(visualLength)}`, 'format=yuva420p');
      if (fadeIn > 0) picture.push(`fade=t=in:st=${decimal(leadIn)}:d=${decimal(fadeIn)}:alpha=1`);
      if (fadeOut > 0) picture.push(`fade=t=out:st=${decimal(leadIn + length - fadeOut)}:d=${decimal(fadeOut)}:alpha=1`);
      picture.push(...transitionFilters(incoming, outgoing, visualStart, fps));
      picture.push(`setpts=PTS-STARTPTS+${firstFrame}`);
      filters.push(`${picture.join(',')}[${frame}]`);
      filters.push(`[v${videoCount}][${frame}]overlay=eof_action=pass:repeatlast=0:enable='between(n,${firstFrame},${lastFrame})'[v${videoCount + 1}]`);
      videoCount++;
    }
    if (audible) {
      const gain = Math.max(-120, Math.min(48, (Number(clip.gainDB) || 0) + (Number(track.gainDB) || 0)));
      const rate = clip.ramp ? tempoCurve(clip, `ramp${audioCount}`) : tempoFilters(speed);
      const range = clip.ramp || soundOffset > 1e-6
        ? `[${input}:a:0]atrim=start=${decimal(soundOffset)}:duration=${decimal(sourceLength)},asetpts=PTS-STARTPTS`
        : `[${input}:a:0]asetpts=PTS-STARTPTS`;
      const sound = [range, ...rate];
      if (clip.ramp) sound.push(`apad=whole_dur=${span}`);
      sound.push(
        `atrim=duration=${span}`, `aformat=sample_fmts=fltp:sample_rates=${sampleRate}:channel_layouts=stereo`,
        `volume=${decimal(gain)}dB`);
      if (fadeIn > 0) sound.push(`afade=t=in:st=0:d=${decimal(fadeIn)}`);
      if (fadeOut > 0) sound.push(`afade=t=out:st=${decimal(length - fadeOut)}:d=${decimal(fadeOut)}`);
      sound.push(`adelay=${Math.round(start * sampleRate)}S:all=1`);
      filters.push(`${sound.join(',')}[a${++audioCount}]`);
    }
  }
  const videoOutput = textClips.length ? 'vtext' : `v${videoCount}`;
  if (textClips.length) {
    const fontOption = fontAvailable ? ':fontsdir=fonts' : '';
    filters.push(`[v${videoCount}]ass=filename=overlay.ass${fontOption}[vtext]`);
  }
  if (audioCount) {
    const labels = Array.from({ length: audioCount + 1 }, (_, index) => `[a${index}]`).join('');
    filters.push(`${labels}amix=inputs=${audioCount + 1}:duration=first:normalize=0:dropout_transition=0,alimiter=level=0:limit=0.95:latency=1[aout]`);
  }
  return {
    inputs, grades: [...grades.values()], textClips, graph: filters.join(';\n'),
    videoOutput: `[${videoOutput}]`, audioOutput: audioCount ? '[aout]' : '[a0]',
  };
}

function createMedia({ ffmpeg, ffprobe, workDirectory }) {
  const work = path.resolve(workDirectory);
  const bundledFont = path.isAbsolute(ffmpeg) &&
    path.join(path.dirname(ffmpeg), 'fonts', 'NotoSansCJKsc-Regular.otf');
  const activeDerivatives = new Map();

  async function probe(file) {
    const { source } = await localFile(file);
    const json = await run(ffprobe, ['-hide_banner', '-loglevel', 'error', '-show_format', '-show_streams',
      '-print_format', 'json', ...fileInput(source)]);
    return inspectStreams(JSON.parse(json), source);
  }

  async function derivative(file, label, extension, args, { signal, cacheDirectory } = {}) {
    const { source, stats } = await localFile(file);
    const cache = cacheDirectory || path.join(work, 'preview');
    const key = createHash('sha256')
      .update(JSON.stringify([1, source, stats.mtimeMs, stats.size, label])).digest('hex');
    const target = path.join(cache, `${key}${extension}`);
    if ((await fs.stat(target).catch(() => null))?.size > 0) return { path: target };
    const previous = activeDerivatives.get(target);
    if (previous) return previous;
    const temporary = path.join(cache, `${key}.${randomUUID()}${extension}`);
    const conversion = (async () => {
      const sidecars = [];
      try {
        await fs.mkdir(cache, { recursive: true });
        const options = await args(source, async (suffix, text) => {
          const name = `effect-${randomUUID()}${suffix}`;
          const filename = path.join(cache, name);
          sidecars.push(filename);
          if (text !== undefined) await fs.writeFile(filename, text, 'utf8');
          return name;
        }, cache);
        await run(ffmpeg, [...commandPrefix, ...options, temporary], { cwd: cache, signal });
        if (!(await fs.stat(temporary)).size) throw new Error('FFmpeg did not produce preview media.');
        await fs.rename(temporary, target);
        return { path: target };
      } finally {
        await fs.unlink(temporary).catch(() => {});
        await Promise.all(sidecars.map(filename => fs.unlink(filename).catch(() => {})));
        activeDerivatives.delete(target);
      }
    })();
    activeDerivatives.set(target, conversion);
    return conversion;
  }

  async function reversedMedia(file, info, window, { grade, luts, size = 1280, signal, cacheDirectory, audioOnly = false } = {}) {
    const video = !audioOnly && info.kind === 'video';
    const audio = info.hasAudio || info.kind === 'audio';
    if (!video && !audio) throw Error('Only video and audio can play backwards.');
    const fps = Math.max(1, Math.min(120, info.fps || 30));
    const origin = Math.max(0, Math.floor(window.start * fps + 1e-6) / fps);
    const stop = Math.min(info.duration, Math.ceil(window.end * fps - 1e-6) / fps);
    if (!(stop > origin)) throw Error('The reversed clip lies outside the source media.');
    const previewGrade = video ? gradeKey(grade, luts) : '';
    const label = `reverse-v1-${video ? 'video' : 'audio'}-${origin}-${stop}-${size}-${previewGrade}`;
    const extension = cacheDirectory ? '.mkv' : video ? '.mp4' : '.m4a';
    const result = await derivative(file, label, extension, async (source, sidecar, cwd) => {
      const cube = previewGrade && await sidecar('.cube', bakeCube(grade, luts));
      const clips = [];
      // FFmpeg's reverse filter buffers frames. Keep each range bounded, even for long footage.
      const pixels = video ? Math.min(info.width || 1280, size) * Math.min(info.height || 720, size) : 1;
      const chunkFrames = Math.max(1, Math.floor(Math.min(6 * fps, 200_000_000 / (pixels * 1.5))));
      for (let start = origin; start < stop - 1e-7;) {
        const end = Math.min(stop, start + chunkFrames / fps);
        const length = end - start;
        const fileName = await sidecar('.mkv');
        const input = ['-ss', decimal(Math.max(0, info.duration - end)),
          '-t', decimal(length + 1 / fps), ...fileInput(source)];
        const map = [...(video ? ['-map', '0:V:0'] : []), ...(audio ? ['-map', '0:a:0'] : [])];
        const filters = [];
        if (video) {
          const graph = [fitFrame(`min(${size}\\,iw)`, `min(${size}\\,ih)`), 'format=yuv420p',
            `fps=${decimal(fps)}:start_time=0`,
            `tpad=stop_mode=clone:stop_duration=${decimal(1 / fps)}`, `trim=duration=${decimal(length)}`, 'reverse'];
          if (cube) graph.push('format=rgba', `lut3d=file=${cube}:interp=trilinear`, 'format=yuv420p');
          filters.push('-vf', graph.join(','), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', cacheDirectory ? '15' : '23');
        }
        if (audio) filters.push('-af', `aresample=48000,apad=whole_dur=${decimal(length)},atrim=duration=${decimal(length)},areverse`,
          '-ac', '2', '-c:a', 'pcm_s16le');
        await run(ffmpeg, [...commandPrefix, '-filter_threads', '2', ...input, ...map, ...filters, fileName], { cwd, signal });
        clips.push(`file '${fileName}'\nduration ${decimal(length)}`);
        start = end;
      }
      const index = await sidecar('.ffconcat', 'ffconcat version 1.0\n' + clips.join('\n') + '\n');
      return ['-f', 'concat', '-safe', '1', ...fileInput(index), '-c:v', 'copy',
        '-c:a', cacheDirectory ? 'copy' : 'aac', ...(cacheDirectory ? [] : ['-movflags', '+faststart'])];
    }, { signal, cacheDirectory });
    return { ...result, origin };
  }

  async function preview(file, metadata, { grade, luts, reverse, audioOnly } = {}) {
    const { source } = await localFile(file);
    const info = metadata?.videoCodec !== undefined ? metadata : await probe(source);
    if (reverse) return reversedMedia(source, info, reverse, { grade, luts, audioOnly });
    const key = info.kind !== 'audio' ? gradeKey(grade, luts) : '';
    if (!key && browserCanPlay(source, info)) return { path: source };
    if (info.kind === 'audio') {
      return derivative(source, 'audio', '.m4a', input => [...fileInput(input), '-map', '0:a:0',
        '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart']);
    }
    const image = info.kind === 'image';
    const max = image ? 1920 : 1280;
    return derivative(source, `${info.kind}${key ? '-' + key : ''}`, image ? '.png' : '.mp4', async (input, sidecar) => {
      const filters = [fitFrame(`min(${max}\\,iw)`, `min(${max}\\,ih)`)];
      if (key) {
        const filename = await sidecar('.cube', bakeCube(grade, luts));
        filters.push('format=rgba', `lut3d=file=${filename}:interp=trilinear`);
      }
      const options = ['-vf', filters.join(',')];
      if (image) return [...fileInput(input), '-map', '0:V:0', ...options, '-frames:v', '1', '-update', '1'];
      return [...fileInput(input), '-map', '0:V:0', '-map', '0:a:0?', ...options, ...encoding('veryfast', 23)];
    });
  }

  async function thumbnail(file, time = 0) {
    let at = nonNegative(time);
    if (at > 0) {
      const info = await probe(file);
      at = Math.min(at, Math.max(0, info.duration - 1 / (info.fps || 30)));
    }
    return derivative(file, `thumbnail-${decimal(at)}`, '.jpg', input => [
      '-ss', decimal(at), ...fileInput(input), '-map', '0:V:0', '-an', '-frames:v', '1', '-q:v', '3',
      '-vf', fitFrame('min(480\\,iw)', 'min(480\\,ih)'), '-update', '1',
    ]);
  }

  async function projectCover(file, { imageOnly = false } = {}) {
    if (imageOnly && (await probe(file)).kind !== 'image') throw new Error('Choose a still image for the project cover.');
    return derivative(file, 'project-cover-640x360', '.jpg', input => [
      ...fileInput(input), '-map', '0:V:0', '-an', '-frames:v', '1', '-q:v', '4',
      '-vf', 'scale=640:360:force_original_aspect_ratio=increase:force_divisible_by=2:reset_sar=1,crop=640:360',
      '-update', '1',
    ]);
  }

  async function render(project, output, { signal, onProgress } = {}) {
    checkCancelled(signal);
    if (typeof output !== 'string' || !path.isAbsolute(output) || path.extname(output).toLowerCase() !== '.mp4') {
      throw new Error('Choose an absolute .mp4 output path.');
    }
    const timeline = layout(project);
    const { width, height, fps, duration } = timeline;
    const fontAvailable = bundledFont && (await fs.stat(bundledFont).catch(() => null))?.isFile();
    const target = path.resolve(output);
    const existingTarget = await fs.realpath(target).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return target;
    });
    const normalize = value => process.platform === 'win32' ? value.toLowerCase() : value;
    const sources = project.assets.filter(asset => asset.path).map(asset => path.resolve(asset.path));
    const known = sources.map(normalize);
    const aliases = await Promise.all(sources.map(source => fs.realpath(source).catch(() => source)));
    if (known.includes(normalize(target)) || aliases.map(normalize).includes(normalize(existingTarget))) {
      throw new Error('The export would replace a source file.');
    }

    await fs.mkdir(work, { recursive: true });
    const cwd = await fs.mkdtemp(path.join(work, 'render-'));
    const temporary = path.join(path.dirname(target), `.AIYOUMOVIE-${randomUUID()}.mp4`);
    let lastProgress = -1;
    const report = value => {
      if (value <= lastProgress) return;
      lastProgress = value;
      try { onProgress?.(value); } catch {}
    };
    try {
      report(0);
      for (const clip of timeline.clips) {
        if (!clip.reversed || !(videoKinds.has(clip.kind) && !clip.track.hidden || canHear(clip, timeline.hasSolo))) continue;
        if (!clip.asset?.path) throw Error('A reversed clip refers to missing media.');
        const info = await probe(clip.asset.path);
        const window = temporal.reverseWindow(clip, timeline.transitions, info.duration);
        if (!window) throw Error('The reversed clip lies outside the source media.');
        clip.reversedInput = await reversedMedia(clip.asset.path, info, window,
          { size:Math.max(width, height), signal, cacheDirectory:cwd, audioOnly:clip.kind === 'audio' || clip.track.hidden });
      }
      const { inputs, grades, textClips, graph, videoOutput, audioOutput } = buildGraph(timeline, fontAvailable);
      await fs.writeFile(path.join(cwd, 'timeline.ffgraph'), graph, 'utf8');
      for (const { name, grade } of grades) {
        const table = bakeCube(grade, timeline.luts);
        await fs.writeFile(path.join(cwd, name), table, 'utf8');
      }
      if (textClips.length) {
        if (fontAvailable) {
          const fonts = path.join(cwd, 'fonts');
          await fs.mkdir(fonts);
          await fs.copyFile(bundledFont, path.join(fonts, path.basename(bundledFont)));
        }
        const font = fontAvailable ? 'Noto Sans CJK SC' : process.platform === 'win32' ? 'Microsoft YaHei' : 'Arial';
        await fs.writeFile(path.join(cwd, 'overlay.ass'), writeAss(width, height, textClips, font, timeline.captionStyle), 'utf8');
      }
      const args = [...commandPrefix, '-stats_period', '0.2', '-progress', 'pipe:1',
        ...inputs, '-filter_complex_threads', '2', '-/filter_complex', 'timeline.ffgraph',
        '-map', videoOutput, '-map', audioOutput, '-t', decimal(duration),
        ...encoding('fast', 19), '-f', 'mp4', temporary];
      const commandLength = args.reduce((total, arg) => total + arg.length + 3, ffmpeg.length);
      if (process.platform === 'win32' && commandLength >= 32_000) {
        throw new Error('There are too many source paths for one Windows export. Use shorter paths or split the export.');
      }
      await run(ffmpeg, args, { cwd, signal, onLine(line) {
        if (!line.startsWith('out_time_us=')) return;
        const fraction = Number(line.slice('out_time_us='.length)) / (duration * 1_000_000);
        if (Number.isFinite(fraction)) report(Math.min(0.99, fraction));
      } });
      checkCancelled(signal);
      const { size: bytes } = await fs.stat(temporary);
      if (!bytes) throw new Error('FFmpeg did not produce a video.');
      await fs.rename(temporary, target);
      report(1);
      return { path: target, width, height, fps, duration, bytes };
    } finally {
      await fs.unlink(temporary).catch(() => {});
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    }
  }

  return { probe, preview, thumbnail, projectCover, render };
}

module.exports = { createMedia, inspectMediaPaths };
