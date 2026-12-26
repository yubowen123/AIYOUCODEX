/** A colour picker: saturation/brightness square, hue strip, screen pipette, HEX or RGB entry. */
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { cx } from './kit.tsx';
import { Icon } from './icons.tsx';

type Hsv = { h: number; s: number; v: number };
type Rgb = [number, number, number];

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

function hexToRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

const rgbToHex = (rgb: Rgb) => `#${rgb.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;

function rgbToHsv([r, g, b]: Rgb): Hsv {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta > 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: max === 0 ? 0 : delta / max, v: max / 255 };
}

function hsvToRgb({ h, s, v }: Hsv): Rgb {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return [f(5), f(3), f(1)];
}

type EyeDropperLike = new () => { open(): Promise<{ sRGBHex: string }> };

function useDrag(onDrag: (x: number, y: number) => void, onEnd: () => void) {
  const active = useRef(false);
  const report = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    onDrag(clamp01((event.clientX - rect.left) / rect.width), clamp01((event.clientY - rect.top) / rect.height));
  };
  return {
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      active.current = true;
      report(event);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (active.current) report(event);
    },
    onPointerUp: () => {
      if (!active.current) return;
      active.current = false;
      onEnd();
    },
  };
}

export function ColorPicker({ color, onChange }: { color: string; onChange: (color: string, done: boolean) => void }) {
  // Hue and saturation are kept here: they cannot be recovered from a grey or black hex value.
  const [hsv, setHsv] = useState<Hsv>(() => rgbToHsv(hexToRgb(color)));
  const [format, setFormat] = useState<'HEX' | 'RGB'>('HEX');
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const latest = useRef(color);

  useEffect(() => {
    if (color.toLowerCase() === latest.current.toLowerCase()) return;
    latest.current = color;
    setHsv(rgbToHsv(hexToRgb(color)));
  }, [color]);

  const push = (next: Hsv, done: boolean) => {
    setHsv(next);
    latest.current = rgbToHex(hsvToRgb(next));
    onChange(latest.current, done);
  };
  const pushHex = (hex: string, done: boolean) => {
    latest.current = hex.toLowerCase();
    setHsv(rgbToHsv(hexToRgb(hex)));
    onChange(latest.current, done);
  };
  const finish = () => onChange(latest.current, true);
  const square = useDrag((x, y) => push({ h: hsv.h, s: x, v: 1 - y }, false), finish);
  const strip = useDrag((x) => push({ ...hsv, h: x * 360 }, false), finish);

  const rgb = hsvToRgb(hsv);
  const hex = rgbToHex(rgb);
  const hueColor = rgbToHex(hsvToRgb({ h: hsv.h, s: 1, v: 1 }));
  const Dropper = (window as unknown as { EyeDropper?: EyeDropperLike }).EyeDropper;
  const pickFromScreen = async () => {
    if (!Dropper) return;
    try {
      pushHex((await new Dropper().open()).sRGBHex, true);
    } catch {
      // the person pressed Escape: nothing to do
    }
  };
  const handle = 'pointer-events-none absolute size-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white shadow';

  return (
    <div className="flex w-[250px] flex-col gap-3 pb-3">
      <div>
        <div
          aria-label="饱和度与亮度"
          {...square}
          className="relative h-44 cursor-crosshair touch-none"
          style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hueColor})` }}
        >
          <span className={handle} style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hex }} />
        </div>
        <div
          aria-label="色相"
          {...strip}
          className="relative h-6 cursor-ew-resize touch-none"
          style={{ background: 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' }}
        >
          <span className={handle} style={{ left: `${(hsv.h / 360) * 100}%`, top: '50%', background: hueColor }} />
        </div>
      </div>
      <div className="flex items-center gap-2 px-1.5">
        <button
          type="button"
          aria-label="从屏幕上取色"
          title={Dropper ? '从屏幕上取色' : '这个浏览器不支持屏幕取色'}
          disabled={!Dropper}
          onClick={() => void pickFromScreen()}
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-40"
        >
          <Icon name="pipette" />
        </button>
        <div role="tablist" aria-label="颜色写法" className="flex h-10 flex-1 items-center rounded-xl border border-white/10 bg-white/5 p-1">
          {(['HEX', 'RGB'] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={format === item}
              onClick={() => setFormat(item)}
              className={cx('h-8 flex-1 rounded-lg text-xs font-medium', format === item ? 'bg-white text-[#1a1a1a]' : 'text-white/50')}
            >
              {item}
            </button>
          ))}
        </div>
      </div>
      <div className="px-1.5">
        {format === 'HEX' ? (
          <label className="flex h-8 items-center gap-2 rounded-lg bg-field px-2 text-xs">
            <span className="font-medium text-dim">#</span>
            <input
              aria-label="十六进制颜色值"
              value={hexDraft ?? hex.slice(1).toUpperCase()}
              maxLength={6}
              onFocus={() => setHexDraft(hex.slice(1).toUpperCase())}
              onChange={(event) => {
                const text = event.target.value.replace(/[^0-9a-fA-F]/g, '');
                setHexDraft(text);
                if (text.length === 6) pushHex(`#${text}`, false);
              }}
              onBlur={() => {
                setHexDraft(null);
                finish();
              }}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Enter') event.currentTarget.blur();
              }}
              className="min-w-0 flex-1 bg-transparent text-right uppercase tabular-nums text-white outline-none"
            />
          </label>
        ) : (
          <div className="flex gap-1">
            {(['R', 'G', 'B'] as const).map((name, index) => (
              <label key={name} className="flex h-8 min-w-0 flex-1 items-center gap-1 rounded-lg bg-field px-2 text-xs">
                <span className="font-medium text-dim">{name}</span>
                <input
                  type="number"
                  min={0}
                  max={255}
                  aria-label={`${name} 分量`}
                  value={Math.round(rgb[index])}
                  onChange={(event) => {
                    const next = [...rgb] as Rgb;
                    next[index] = Math.max(0, Math.min(255, Number(event.target.value) || 0));
                    pushHex(rgbToHex(next), false);
                  }}
                  onBlur={finish}
                  onKeyDown={(event) => event.stopPropagation()}
                  className="w-full min-w-0 bg-transparent text-right tabular-nums text-white outline-none"
                />
              </label>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
