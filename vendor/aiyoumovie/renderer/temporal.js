'use strict';

(() => {
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const startOf = clip => clip.sourceStart || 0;
  const middleSpeed = clip => Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
  const marks = ramp => [ramp.inFrom, ramp.inTo, ramp.outFrom, ramp.outTo];
  const isSource = clip => clip.kind === 'video' || clip.kind === 'audio';

  function smoothstep(progress) {
    const p = clamp(progress, 0, 1);
    return p * p * (3 - 2 * p);
  }

  function blend(a, b, progress) {
    return Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * smoothstep(progress));
  }

  function speedAt(clip, at) {
    const ramp = isSource(clip) ? clip.ramp : null;
    const mid = middleSpeed(clip);
    if (!ramp) return mid;
    if (at < ramp.inTo) {
      return at <= ramp.inFrom ? ramp.startSpeed
        : blend(ramp.startSpeed, mid, (at - ramp.inFrom) / (ramp.inTo - ramp.inFrom));
    }
    if (at > ramp.outFrom) {
      return at >= ramp.outTo ? ramp.endSpeed
        : blend(mid, ramp.endSpeed, (at - ramp.outFrom) / (ramp.outTo - ramp.outFrom));
    }
    return mid;
  }

  function piece(clip, a, b) {
    const n = 24;
    const h = (b - a) / n;
    const mid = (a + b) / 2;
    // Zero-length ramp edges can jump. Integrate from the side inside this piece.
    const inner = Math.min(1e-9, (b - a) / 4);
    const va = speedAt(clip, a + inner);
    const vb = speedAt(clip, b - inner);
    const vm = speedAt(clip, mid);
    if (Math.abs(va - vb) < 1e-12 && Math.abs(va - vm) < 1e-12) return (b - a) / va;
    let sum = 1 / va + 1 / vb;
    for (let i = 1; i < n; i++) sum += (i % 2 === 0 ? 2 : 4) / speedAt(clip, a + h * i);
    return sum * h / 3;
  }

  function span(clip, from, to) {
    if (!clip.ramp || !isSource(clip)) return (to - from) / middleSpeed(clip);
    if (to < from) return -span(clip, to, from);
    let elapsed = 0;
    let previous = from;
    for (const next of [...marks(clip.ramp), to]) {
      if (next <= previous) continue;
      const end = Math.min(next, to);
      elapsed += piece(clip, previous, end);
      previous = end;
      if (previous >= to) break;
    }
    return elapsed;
  }

  function sourceAt(clip, offset) {
    const start = startOf(clip);
    if (!clip.ramp || !isSource(clip)) return start + offset * middleSpeed(clip);
    if (Math.abs(offset) < 1e-12) return start;
    const direction = Math.sign(offset);
    const stops = marks(clip.ramp).filter(value => (value - start) * direction > 0);
    if (direction < 0) stops.reverse();
    let left = Math.abs(offset);
    let a = start;
    for (const b of stops) {
      if (a === b) continue;
      const stretch = Math.abs(piece(clip, Math.min(a,b), Math.max(a,b)));
      if (stretch >= left) {
        let low = 0;
        let high = 1;
        for (let i = 0; i < 32; i++) {
          const mid = (low + high) / 2;
          const target = a + (b - a) * mid;
          if (Math.abs(piece(clip, Math.min(a,target), Math.max(a,target))) < left) low = mid;
          else high = mid;
        }
        return a + (b - a) * (low + high) / 2;
      }
      a = b;
      left -= stretch;
    }
    return a + direction * left * speedAt(clip, a + direction * 1e-9);
  }

  function sourceLength(clip) {
    return Math.max(0, sourceAt(clip, clip.duration) - startOf(clip));
  }

  function sectionPoints(clip, start, end) {
    if (end <= start) return [start];
    if (!clip.ramp || !isSource(clip)) return [start, end];
    const boundaries = [...new Set([start, ...marks(clip.ramp).filter(mark => mark > start && mark < end), end])];
    const points = [start];
    for (let i = 0; i + 1 < boundaries.length; i++) {
      const a = boundaries[i];
      const b = boundaries[i + 1];
      const ramp = clip.ramp;
      const mid = (a + b) / 2;
      const changing = (mid > ramp.inFrom && mid < ramp.inTo && ramp.startSpeed !== middleSpeed(clip)) ||
        (mid > ramp.outFrom && mid < ramp.outTo && ramp.endSpeed !== middleSpeed(clip));
      // Keep constant stretches as one segment and sample only the smooth portions.
      const divisions = changing ? Math.min(32, Math.max(8, Math.ceil((b - a) / 0.035))) : 1;
      for (let j = 1; j <= divisions; j++) points.push(a + (b - a) * j / divisions);
    }
    return points;
  }

  function transitions(project) {
    const frame = 1 / project.fps;
    const tracks = new Map(project.tracks.map(track => [track.id, track]));
    const assets = new Map(project.assets.map(asset => [asset.id, asset]));
    const byTrack = new Map();
    for (const clip of project.clips) {
      if (!['video', 'image', 'solid'].includes(clip.kind) || tracks.get(clip.trackId)?.hidden) continue;
      if (!byTrack.has(clip.trackId)) byTrack.set(clip.trackId, []);
      byTrack.get(clip.trackId).push(clip);
    }
    const results = [];
    for (const clips of byTrack.values()) {
      for (const incoming of clips) {
        const { kind, duration } = incoming.transitionIn || {};
        if (!['dissolve', 'dipToBlack', 'wipe'].includes(kind) || !Number.isFinite(duration) || duration <= 0) continue;
        const cut = incoming.start;
        const previous = clips.find(candidate => candidate.start < cut &&
          Math.abs(candidate.start + candidate.duration - cut) <= frame * 0.500001);
        if (!previous) continue;
        let want = Math.min(duration, previous.duration, incoming.duration);
        let before = 0;
        let after = 0;
        let freezeIn = false;
        if (kind === 'dipToBlack') {
          const half = Math.min(duration / 2, previous.duration, incoming.duration);
          if (2 * half < frame - 1e-9) continue;
          before = after = half;
        } else {
          if (want < frame - 1e-9) continue;
          const sourceStart = startOf(incoming);
          const head = isSource(incoming) ? span(incoming, 0, sourceStart) : Infinity;
          const sourceEnd = startOf(previous) + sourceLength(previous);
          const limit = assets.get(previous.assetId)?.duration;
          const tail = !isSource(previous) ? Infinity : Number.isFinite(limit)
            ? Math.max(0, span(previous, sourceEnd, limit)) : 0;
          if (head + 1e-9 >= want) before = want;
          else if (tail + 1e-9 >= want) after = want;
          else if (Math.max(head, tail) >= frame - 1e-9) {
            if (head >= tail) before = head;
            else after = tail;
          } else {
            before = want;
            freezeIn = true;
          }
        }
        results.push({ fromId: previous.id, toId: incoming.id, kind, start: cut - before,
          cut, end: cut + after, freezeIn });
      }
    }
    return results;
  }

  function reverseWindow(clip, edges, length) {
    if (!clip.reversed || !isSource(clip) || !Number.isFinite(length) || length <= 0) return null;
    const incoming = edges.find(edge => edge.toId === clip.id && !edge.freezeIn && edge.kind !== 'dipToBlack');
    const outgoing = edges.find(edge => edge.fromId === clip.id && edge.kind !== 'dipToBlack');
    const from = Math.min(0, incoming ? incoming.start - clip.start : 0);
    const to = Math.max(clip.duration, outgoing ? outgoing.end - clip.start : 0);
    const start = Math.max(0, sourceAt(clip, from));
    const end = Math.min(length, sourceAt(clip, to));
    return end > start ? { start, end } : null;
  }

  const temporal = { sourceAt, sourceLength, span, speedAt, sectionPoints, smoothstep, transitions, reverseWindow };
  if (typeof module === 'object' && module.exports) module.exports = temporal;
  else globalThis.MovieTemporal = temporal;
})();
