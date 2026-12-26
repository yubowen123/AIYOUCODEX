/** The prop catalogue: search it or browse it by kind; a click puts the prop where the view is looking. */
import { useEffect, useState } from 'react';
import { stage, toast } from '../app/controller.ts';
import { PROPS, PROP_CATEGORIES, findProps } from '../protocol/props.ts';
import type { PropCategory, PropInfo } from '../protocol/props.ts';
import { cx, tip } from './kit.tsx';
import { Icon } from './icons.tsx';
import { drawPictures } from './propPictures.ts';

export function PropCatalog() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<PropCategory | null>(null);
  const [pictures, setPictures] = useState<Record<string, string>>({});
  useEffect(() => {
    let stopped = false;
    void drawPictures(PROPS, (id, url) => setPictures((all) => ({ ...all, [id]: url })), () => stopped).catch((error) => console.warn(`没能画出素材预览：${String(error)}`));
    return () => {
      stopped = true;
    };
  }, []);
  const found = findProps(query, category);
  const add = (prop: PropInfo) => {
    if (stage()?.addProp(prop.node)) toast(`已添加${prop.name}，放在画面中心`, 'ok');
  };
  const kinds: { id: PropCategory | null; label: string }[] = [{ id: null, label: '全部' }, ...PROP_CATEGORIES];
  return (
    <div className="flex h-[460px] w-[360px] flex-col p-3">
      <div className="flex items-baseline justify-between pb-2.5">
        <p className="text-sm font-medium">素材库</p>
        <span className="text-[11px] text-dim">{PROPS.length} 个道具，都用基本形状拼成</span>
      </div>
      <label className="flex h-8 shrink-0 items-center gap-2 rounded-lg bg-field px-2">
        <Icon name="search" size={14} className="shrink-0 text-dim" />
        <input
          autoFocus
          aria-label="搜索道具"
          value={query}
          placeholder="搜索：椅子、路灯、tree…"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Escape' && query !== '') {
              event.preventDefault();
              setQuery('');
            } else if (event.key === 'Enter' && found.length === 1) add(found[0]);
          }}
          className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-white/30"
        />
      </label>
      <div role="tablist" aria-label="分类" className="flex shrink-0 flex-wrap gap-1 py-2.5">
        {kinds.map((kind) => (
          <button
            key={kind.label}
            type="button"
            role="tab"
            aria-selected={category === kind.id}
            onClick={() => setCategory(kind.id)}
            className={cx('h-6 rounded-md px-2 text-xs', category === kind.id ? 'bg-white text-black' : 'bg-white/6 text-white/75 hover:bg-white/12')}
          >
            {kind.label}
          </button>
        ))}
      </div>
      <div role="list" aria-label="道具" className="thin-scroll grid min-h-0 flex-1 grid-cols-3 content-start gap-2 overflow-y-auto pr-0.5">
        {found.map((prop) => (
          <button
            key={prop.id}
            type="button"
            role="listitem"
            onClick={() => add(prop)}
            {...tip(`${prop.name}：点一下放到画面中心`)}
            className="grid min-w-0 gap-1 rounded-xl bg-white/4 p-1.5 text-xs text-white/85 hover:bg-white/10 hover:text-white"
          >
            <span className="block aspect-square overflow-hidden rounded-lg bg-[#2b2e33]">
              {pictures[prop.id] ? <img src={pictures[prop.id]} alt="" className="size-full object-contain" /> : <span className="block size-full animate-pulse bg-white/4" />}
            </span>
            <span className="truncate">{prop.name}</span>
          </button>
        ))}
        {found.length === 0 && <p className="col-span-3 py-10 text-center text-xs text-dim">没有找到“{query.trim()}”，换个说法试试</p>}
      </div>
    </div>
  );
}
