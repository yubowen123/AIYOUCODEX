'use strict';

const temporal = require('./renderer/temporal.js');

const precise = number => number.toFixed(10).replace(/\.?0+$/, '') || '0';

function videoRetiming(clip, from, to) {
  const points = temporal.sectionPoints(clip, from, to);
  if (!clip.ramp || points.length < 2) return `setpts=(PTS-STARTPTS)/${precise(clip.speed)}`;
  let slope;
  const changes = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = points.slice(i, i + 2);
    const next = temporal.span(clip, a, b) / (b - a);
    if (i === 0) changes.push(`ld(0)*${precise(next)}`);
    else if (Math.abs(next - slope) > 1e-8) {
      changes.push(`max(0,ld(0)-${precise(a - from)})*(${precise(next - slope)})`);
    }
    slope = next;
  }
  // Each slope change begins at a source-time knot. The map is continuous, even after a seek.
  return `setpts='st(0,(PTS-STARTPTS)*TB);(${changes.join('+')})/TB'`;
}

function tempoCurve(clip, label) {
  const start = clip.sourceStart;
  const end = start + temporal.sourceLength(clip);
  const points = temporal.sectionPoints(clip, start, end);
  if (points.length < 2) return [];
  const spans = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const source = points[i + 1] - points[i];
    spans.push({ source, rate: source / temporal.span(clip, points[i], points[i + 1]) });
  }
  // Split extreme tempos into stages in [0.5, 2]. Each command runs on that stage's input
  // clock, since previous stages have already stretched or compressed the input time.
  const extreme = Math.max(1, ...spans.map(({ rate }) => Math.max(rate, 1 / rate)));
  const count = Math.max(1, Math.ceil(Math.log2(extreme) - 1e-10));
  const result = [];
  for (let stage = 0; stage < count; stage++) {
    const target = `atempo@${label}_${stage}`;
    const root = rate => rate ** (1 / count);
    let elapsed = 0;
    let prior = root(spans[0].rate);
    const initial = prior;
    const cmds = [];
    for (const { source, rate } of spans) {
      const tempo = root(rate);
      if (Math.abs(tempo - prior) > 1e-5) {
        cmds.push(`${precise(elapsed)} ${target} tempo ${precise(tempo)}`);
        prior = tempo;
      }
      elapsed += source / tempo ** stage;
    }
    if (cmds.length) result.push(`asendcmd=c='${cmds.join(';')}'`);
    if (cmds.length || Math.abs(initial - 1) > 1e-8) result.push(`${target}=${precise(initial)}`);
  }
  return result;
}

function transitionFilters(incoming, outgoing, start, fps) {
  const picture = [];
  if (incoming) {
    const startReveal = incoming.kind === 'dipToBlack' ? incoming.cut : incoming.start;
    const offset = Math.max(0, Math.round(startReveal * fps) - Math.round(start * fps));
    const length = Math.max(1, Math.round(incoming.end * fps) - Math.round(startReveal * fps));
    if (incoming.kind === 'wipe') {
      const progress = `clip((N-${offset})/${length},0,1)`;
      picture.push(
        `geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='st(0,${progress});alpha(X,Y)*lte((X+0.5)/W,ld(0)*ld(0)*(3-2*ld(0)))':enable='lt(n,${offset + length})'`
      );
    } else {
      picture.push(`fade=t=in:s=${offset}:n=${length}:alpha=1`);
    }
  }
  if (outgoing?.kind === 'dipToBlack') {
    const offset = Math.max(0, Math.round(outgoing.start * fps) - Math.round(start * fps));
    const length = Math.max(1, Math.round(outgoing.cut * fps) - Math.round(outgoing.start * fps));
    picture.push(`fade=t=out:s=${offset}:n=${length}:alpha=1`);
  }
  return picture;
}

module.exports = { videoRetiming, tempoCurve, transitionFilters };
