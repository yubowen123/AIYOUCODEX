'use strict';

const { createHash } = require('node:crypto');

const finite = (value, otherwise = 0) => Number.isFinite(value) ? value : otherwise;
const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const gradeKeys = {
  exposure: 2, contrast: 50, saturation: 100, temperature: 50, tint: 50,
  shadowsLevel: 100, midtonesLevel: 100, highlightsLevel: 100,
};
const toneNames = ['shadows', 'midtones', 'highlights'];
const DEFAULT_DOMAIN = [0, 0, 0];
const LIMIT = 64 * 1024 * 1024;

function cube(text) {
  if (typeof text !== 'string' || !text.length || text.length > LIMIT) throw new Error('The .cube LUT is empty or too large.');
  let size;
  let values;
  let count = 0;
  let low = DEFAULT_DOMAIN;
  let high = [1, 1, 1];
  const numbers = words => {
    const list = words.map(value => numberPattern.test(value) ? Number(value) : NaN);
    if (!list.every(Number.isFinite)) throw new Error('The .cube LUT contains a nonnumeric entry.');
    return list;
  };
  // Walk lines without duplicating the entire source in a second array.
  const lines = /[^\r\n]+/g;
  for (let match; (match = lines.exec(text));) {
    const line = match[0].replace(/\s*#.+$/, '').trim();
    if (!line || line.startsWith('#') || /^TITLE(?:\s|$)/.test(line)) continue;
    const [key, ...arguments_] = line.split(/\s+/);
    if (key === 'LUT_3D_SIZE' && !size && arguments_.length === 1) {
      size = Number(arguments_[0]);
      if (!Number.isInteger(size) || size < 2 || size > 256 || text.length < size ** 3 * 5) {
        throw new Error('The .cube LUT must specify a valid 3D grid size.');
      }
      values = new Float32Array(size ** 3 * 3);
    } else if (key === 'DOMAIN_MIN' && arguments_.length === 3) {
      low = numbers(arguments_);
    } else if (key === 'DOMAIN_MAX' && arguments_.length === 3) {
      high = numbers(arguments_);
    } else if (key === 'LUT_3D_INPUT_RANGE' && arguments_.length === 2) {
      const [min, max] = numbers(arguments_);
      low = [min, min, min];
      high = [max, max, max];
    } else if (arguments_.length === 2 && count < (values?.length || 0)) {
      for (const value of numbers([key, ...arguments_])) {
        if (Math.abs(value) > 1e10) throw new Error('The .cube LUT contains an out-of-range entry.');
        values[count++] = value;
      }
    } else {
      throw new Error('The file must contain a single supported 3D .cube LUT.');
    }
  }
  if (!values || count !== values.length || low.some((value, index) => value >= high[index])) {
    throw new Error('The .cube LUT grid or input domain is incomplete.');
  }
  return { size, values, low, high };
}

function validateCube(text) {
  cube(text);
  return true;
}

function sampleCube({ size, values, low, high }, color) {
  const coords = color.map((value, index) => clamp((value - low[index]) / (high[index] - low[index])) * (size - 1));
  const [r, g, b] = coords.map(value => Math.min(size - 2, Math.floor(value)));
  const [fr, fg, fb] = coords.map((value, index) => value - [r, g, b][index]);
  const start = ((b * size + g) * size + r) * 3;
  const nextRow = size * 3;
  const nextPlane = size * nextRow;
  const out = [0, 0, 0];
  for (let channel = 0; channel < 3; channel++) {
    const plane = offset => {
      const i = start + channel + offset;
      const bottom = values[i] * (1 - fr) + values[i + 3] * fr;
      const top = values[i + nextRow] * (1 - fr) + values[i + nextRow + 3] * fr;
      return bottom * (1 - fg) + top * fg;
    };
    out[channel] = plane(0) * (1 - fb) + plane(nextPlane) * fb;
  }
  return out;
}

function recipe({
  exposure = 0, contrast = 0, saturation = 0, temperature = 0, tint = 0,
  shadows = DEFAULT_DOMAIN, midtones = DEFAULT_DOMAIN, highlights = DEFAULT_DOMAIN,
  lift = DEFAULT_DOMAIN, fade = 0,
} = {}) {
  const gain = 2 ** exposure;
  const offsets = [temperature / 50 * 0.12, -tint / 50 * 0.1, -temperature / 50 * 0.12];
  const contrastGain = 1 + contrast / 50 * 0.6;
  const saturationGain = 1 + saturation / 100;
  return color => {
    let out = color.map((value, i) => value * gain + offsets[i]);
    const luma = clamp(luminance(out));
    const middle = 4 * luma * (1 - luma);
    out = out.map((value, i) => {
      const adjusted = value + shadows[i] * (1 - luma) + midtones[i] * middle + highlights[i] * luma + lift[i];
      return ((adjusted - 0.5) * contrastGain + 0.5) * (1 - fade) + fade;
    });
    const nextLuma = luminance(out);
    return out.map(value => nextLuma + (value - nextLuma) * saturationGain);
  };
}

function contrastCurve(color, strength) {
  return color.map(value => {
    const x = clamp(value);
    const smooth = x * x * (3 - 2 * x);
    return clamp(x + strength * (smooth - x) * 2);
  });
}

function fadeToWhite(color, fade) {
  return color.map(value => fade + (1 - fade) * value);
}

function saturate(color, saturation) {
  const luma = luminance(color);
  return color.map(value => clamp(luma + saturation * (value - luma)));
}

function add(color, tint, weight = 1) {
  return color.map((value, index) => clamp(value + tint[index] * weight));
}

function split(color, shadows, highlights) {
  const luma = clamp(luminance(color));
  return add(add(color, shadows, (1 - luma) ** 2), highlights, luma ** 2);
}

function toHSV([r,g,b]) {
  const max = Math.max(r,g,b);
  const delta = max - Math.min(r,g,b);
  let hue = 0;
  if (delta > 1e-6) {
    if (max === r) hue = 60 * (((g - b) / delta) % 6);
    else if (max === g) hue = 60 * ((b - r) / delta + 2);
    else hue = 60 * ((r - g) / delta + 4);
  }
  return [(hue + 360) % 360, max ? delta / max : 0, max];
}

function fromHSV(hue, saturation, value) {
  const c = value * saturation;
  const x = c * (1 - Math.abs(hue / 60 % 2 - 1));
  const ordered = [[c,x,0], [x,c,0], [0,c,x], [0,x,c], [x,0,c], [c,0,x]][Math.floor(hue / 60)];
  return ordered.map(component => component + value - c);
}

function hueBand(color, center, width, shift, saturation, value = 1) {
  const [h, s, v] = toHSV(color);
  const distance = Math.min(Math.abs(h - center), 360 - Math.abs(h - center));
  if (distance >= width) return color;
  const weight = (0.5 + 0.5 * Math.cos(distance / width * Math.PI)) * Math.min(1, s * 2.5);
  const h2 = (h + shift * weight + 360) % 360;
  return fromHSV(h2, clamp(s * (1 + (saturation - 1) * weight)), clamp(v * (1 + (value - 1) * weight)));
}

function filmPrint(color) {
  let next = add(color.map(value => clamp(value)), [0.1260, 0.0872, 0.1130]);
  next = next.map(value => clamp(value) ** 0.9273);
  next = hueBand(next, 28, 22, 4.3723, 1.1754);
  next = hueBand(next, 110, 60, -6.7912, 0.8993);
  next = hueBand(next, 210, 45, -3.0058, 1.0943);
  next = split(next, [-0.2338, -0.1982, -0.2908], [-0.1016, -0.0275, -0.0710]);
  next = saturate(contrastCurve(next, 0.1846), 0.8248);
  return fadeToWhite(hueBand(next, 356, 20, 0, 1.0324, 1.0304), 0.035);
}

function pastel(color) {
  const gamma = color.map(value => clamp(value) ** 0.8);
  const light = fadeToWhite(contrastCurve(gamma, -0.36), 0.14);
  return saturate(split(light, [0.03, 0, 0.05], [0.01, 0, 0.012]), 0.8);
}

const builtIns = new Map([
  ['Warm film', recipe({ contrast: 8, saturation: -8, temperature: 18, lift: [0.02,0,-0.02], fade: 0.03 })],
  ['Golden hour', color => saturate(contrastCurve(split(color, [-0.012,0,0.03], [0.085,0.04,-0.06]), 0.08), 1.08)],
  ['Film print', filmPrint],
  ['Teal and orange', recipe({ contrast: 12, saturation: 10, shadows: [-0.05,0.01,0.05], highlights: [0.06,0.01,-0.05] })],
  ['Pastel', pastel],
  ['Bleach bypass', color => add(contrastCurve(saturate(color.map(value => clamp(value)), 0.42), 0.42), [-0.01,0,0.008])],
  ['Mono', recipe({ contrast: 14, saturation: -100 })],
  ['Cool night', recipe({ exposure: -0.25, contrast: 6, saturation: -15, temperature: -22 })],
]);
const looks = Object.freeze([...builtIns.keys()]);
// Saved projects can still contain Mac's retired preset.
builtIns.set('Faded', recipe({ contrast: -18, saturation: -20, fade: 0.07 }));
const isBuiltInLook = name => builtIns.has(name);

function normalized(grade, luts) {
  if (!grade || grade.off) return null;
  const spec = Object.fromEntries(Object.entries(gradeKeys).map(([key, bound]) => [key, clamp(finite(grade[key]), -bound, bound)]));
  spec.look = typeof grade.look === 'string' && grade.look !== 'none' ? grade.look : null;
  spec.lookIntensity = spec.look ? clamp(finite(grade.lookIntensity, 1)) : 0;
  if (!spec.lookIntensity) spec.look = null;
  for (const range of toneNames) spec[range] = {
    x: clamp(finite(grade[range]?.x), -1, 1),
    y: clamp(finite(grade[range]?.y), -1, 1),
  };
  const nonNeutral = Object.keys(gradeKeys).some(key => spec[key]) ||
    toneNames.some(name => spec[name].x || spec[name].y) || spec.look;
  if (!nonNeutral) return null;
  const custom = luts?.find(entry => 'lut:' + entry.id === spec.look);
  if (spec.look && !isBuiltInLook(spec.look) && !custom?.text) throw new Error('A color look is missing from the project.');
  return { spec, tableText: custom?.text };
}

function gradeKey(grade, luts) {
  const source = normalized(grade, luts);
  if (!source) return '';
  const digest = createHash('sha256').update(JSON.stringify(source.spec));
  if (source.tableText) digest.update(source.tableText);
  return digest.digest('hex');
}

function transform({ spec, tableText }) {
  const builtIn = builtIns.get(spec.look);
  const table = tableText && cube(tableText);
  const toneOffset = name => {
    const { x, y } = spec[name];
    const ratio = Math.min(1, Math.hypot(x, y)) * 0.22;
    const angle = Math.atan2(y, x);
    const level = spec[name + 'Level'] / 100 * 0.2;
    const step = Math.PI * 2 / 3;
    return [angle, angle - step, angle + step].map(phase => Math.cos(phase) * ratio + level);
  };
  const user = recipe({ ...spec, shadows: toneOffset('shadows'), midtones: toneOffset('midtones'), highlights: toneOffset('highlights') });
  return base => {
    const looked = builtIn?.(base) ?? (table && sampleCube(table, base));
    const color = looked ? base.map((value, i) => value + (looked[i] - value) * spec.lookIntensity) : base;
    return user(color).map(value => clamp(value));
  };
}

function bakeCube(grade, luts) {
  const source = normalized(grade, luts);
  if (!source) return null;
  const apply = transform(source);
  const dimension = 32;
  const entries = ['LUT_3D_SIZE ' + dimension];
  for (let b = 0; b < dimension; b++) {
    for (let g = 0; g < dimension; g++) {
      for (let r = 0; r < dimension; r++) {
        entries.push(apply([r, g, b].map(value => value / (dimension - 1)))
          .map(value => value.toFixed(6)).join(' '));
      }
    }
  }
  return entries.join('\n') + '\n';
}

function applyColor(grade, luts, hex) {
  const source = normalized(grade, luts);
  if (!source || !/^#[a-f0-9]{6}$/i.test(hex)) return hex;
  const color = [1,3,5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255);
  const changed = transform(source)(color);
  return '#' + changed.map(value => Math.round(value * 255).toString(16).padStart(2, '0')).join('');
}

module.exports = { looks, isBuiltInLook, validateCube, gradeKey, bakeCube, applyColor };
