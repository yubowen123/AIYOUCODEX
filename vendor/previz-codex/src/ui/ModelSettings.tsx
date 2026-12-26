/**
 * Where the models the agent runs on are set up: which providers, at what address, with which key,
 * offering which models. Opened from the top right of the page. What is written here goes to the
 * agent service, which keeps it; a key is not shown again once it is saved.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { listProviderModels, readModelSetup, saveModelSetup, showDialog, testModel, toast } from '../app/controller.ts';
import { ui, useUi } from '../app/store.ts';
import { OUTPUT_CAPS, PROVIDER_KINDS, THINKING_LABELS, defaultOutputCap, likelySees, providerKind, thinkingLevels } from '../backend/model-kinds.ts';
import type { ProviderKind, Thinking } from '../backend/model-kinds.ts';
import type { ModelDraft, ModelSetup, ModelTest, ProviderDraft, ProviderSetup } from '../backend/types.ts';
import { cx, tip } from './kit.tsx';
import { Icon } from './icons.tsx';

/** A model as it is being written. */
interface ModelRow {
  row: number;
  id?: string;
  model: string;
  name: string;
  vision: boolean;
  /** Whether it sees was said by a person or found by trying it, not guessed from its name. */
  settled: boolean;
  thinking: Thinking;
  /** The cap on an answer as typed; empty for the default. */
  cap: string;
  trial?: 'running' | ModelTest | { refused: string };
}

/** A provider as it is being written. */
interface ProviderCard {
  card: number;
  id?: string;
  kind: string;
  name: string;
  baseUrl: string;
  /** A key typed now; left empty, the one saved is kept. */
  apiKey: string;
  keyHint: string;
  models: ModelRow[];
  /** What the provider's own listing offers, once it has been asked. */
  offered: string[];
  listing: boolean;
}

let serial = 0;
const fresh = () => (serial += 1);
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const emptyRow = (): ModelRow => ({ row: fresh(), model: '', name: '', vision: false, settled: false, thinking: 'default', cap: '' });
const rowOf = (model: ProviderSetup['models'][number]): ModelRow => ({
  row: fresh(),
  id: model.id,
  model: model.model,
  name: model.name ?? '',
  vision: model.vision,
  settled: true,
  thinking: model.thinking,
  cap: model.maxTokens ? String(model.maxTokens) : '',
});
const emptyCard = (kind: ProviderKind): ProviderCard => ({ card: fresh(), kind: kind.id, name: kind.name, baseUrl: kind.baseUrl, apiKey: '', keyHint: '', models: [emptyRow()], offered: [], listing: false });
const cardOf = (provider: ProviderSetup): ProviderCard => ({
  card: fresh(),
  id: provider.id,
  kind: provider.kind,
  name: provider.name,
  baseUrl: provider.baseUrl,
  apiKey: '',
  keyHint: provider.keyHint,
  models: provider.models.map(rowOf),
  offered: [],
  listing: false,
});

function modelOf(row: ModelRow): ModelDraft {
  const cap = row.cap.trim();
  return {
    ...(row.id ? { id: row.id } : {}),
    model: row.model.trim(),
    ...(row.name.trim() ? { name: row.name.trim() } : {}),
    vision: row.vision,
    thinking: row.thinking,
    ...(cap ? { maxTokens: Number(cap) } : {}),
  };
}

/** What a card is sent as. Rows nobody wrote a model name in are left out. */
const draftOf = (card: ProviderCard, models: ModelRow[] = card.models): ProviderDraft => ({
  ...(card.id ? { id: card.id } : {}),
  kind: card.kind,
  name: card.name.trim(),
  baseUrl: card.baseUrl.trim(),
  ...(card.apiKey.trim() ? { apiKey: card.apiKey.trim() } : {}),
  models: models.filter((row) => row.model.trim() !== '').map(modelOf),
});

const FIELD = 'h-8 min-w-0 rounded-lg bg-field px-2.5 text-[13px] text-white outline-none placeholder:text-white/30 focus:ring-1 focus:ring-accent/70';
const QUIET = 'h-8 shrink-0 rounded-lg bg-white/6 px-3 text-[13px] text-white/90 transition-colors hover:bg-white/12 disabled:opacity-40 disabled:hover:bg-white/6';

/** What trying a model came to, in a line or two. */
function Trial({ trial }: { trial: ModelRow['trial'] }) {
  if (!trial) return null;
  if (trial === 'running') return <span className="shimmer-text">正在测试：对话、工具、看图…</span>;
  if ('refused' in trial) return <span className="text-danger">{trial.refused}</span>;
  if (!trial.ok) return <span className="text-danger">不能用：{trial.problem}</span>;
  return (
    <span className="text-white/70">
      <span className="text-accent">能用</span>
      {` · ${trial.seconds} 秒 · 会用工具 · ${trial.vision ? '能看图' : '看不了图'}`}
      {!trial.vision && trial.problem && <span className="text-dim">（{trial.problem}）</span>}
    </span>
  );
}

function Model({
  kind,
  row,
  listId,
  canTry,
  onChange,
  onRename,
  onTry,
  onRemove,
}: {
  kind: ProviderKind | undefined;
  row: ModelRow;
  listId: string;
  canTry: boolean;
  onChange: (patch: Partial<ModelRow>) => void;
  onRename: (value: string) => void;
  onTry: () => void;
  onRemove: () => void;
}) {
  const levels = kind ? thinkingLevels(kind, row.model.trim()) : (['default'] as const);
  const named = row.model.trim() !== '';
  return (
    <div className="rounded-xl bg-white/4 p-2.5">
      <div className="flex items-center gap-2">
        <input
          aria-label="模型名"
          list={listId}
          value={row.model}
          spellCheck={false}
          autoComplete="off"
          placeholder="模型名（请求里 model 的值）"
          onChange={(event) => onRename(event.target.value)}
          className={cx(FIELD, 'flex-1 font-mono')}
        />
        <input aria-label="显示名" value={row.name} maxLength={60} placeholder="显示名（可不填）" onChange={(event) => onChange({ name: event.target.value })} className={cx(FIELD, 'w-40')} />
        <button type="button" disabled={!named || !canTry || row.trial === 'running'} onClick={onTry} {...tip('让它回答一句、用一次工具、看一张图：几秒钟，花很少的 token')} className={QUIET}>
          测试
        </button>
        <button type="button" aria-label={`移除模型 ${row.model}`} onClick={onRemove} className="grid size-8 shrink-0 place-items-center rounded-lg text-white/55 hover:bg-white/10 hover:text-white">
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 text-xs text-white/75">
        <label className="flex items-center gap-1.5" {...tip('能看图的模型会在交付前看一遍渲染出来的画面。点“测试”会替你查清楚')}>
          <input type="checkbox" checked={row.vision} onChange={(event) => onChange({ vision: event.target.checked, settled: true })} className="accent-white" />
          能看图
        </label>
        {levels.length > 1 && (
          <label className="flex items-center gap-1.5" {...tip('每一步回答前想多少。想得少，出结果快')}>
            思考
            <select aria-label="思考" value={row.thinking} onChange={(event) => onChange({ thinking: event.target.value as Thinking })} className="h-6 rounded-md bg-field px-1.5 text-xs text-white outline-none">
              {levels.map((level) => (
                <option key={level} value={level}>
                  {THINKING_LABELS[level]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex items-center gap-1.5" {...tip('一次回答最多写多少 token。模型报这个数太大时，改小一些')}>
          输出上限
          <input
            type="number"
            aria-label="输出上限"
            min={OUTPUT_CAPS.least}
            max={OUTPUT_CAPS.most}
            step={1}
            value={row.cap}
            placeholder={kind ? String(defaultOutputCap(kind, row.model.trim(), row.thinking)) : ''}
            onChange={(event) => onChange({ cap: event.target.value })}
            className="h-6 w-20 rounded-md bg-field px-1.5 text-xs tabular-nums text-white outline-none placeholder:text-white/30"
          />
        </label>
      </div>
      {row.trial && (
        <p role="status" className="select-text break-words pt-2 text-xs leading-[18px]">
          <Trial trial={row.trial} />
        </p>
      )}
    </div>
  );
}

function Panel() {
  const [setup, setSetup] = useState<ModelSetup | null>(null);
  const [cards, setCards] = useState<ProviderCard[]>([]);
  /** What is saved, written the way the cards are sent: the cards differ from it once something was changed. */
  const [saved, setSaved] = useState('[]');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const lists = useId();
  /** Ends what is still being asked of the service when the panel goes away. */
  const gone = useRef<AbortController | null>(null);
  const dirty = setup?.available === true && JSON.stringify(cards.map((card) => draftOf(card))) !== saved;

  const load = () => {
    setSetup(null);
    void readModelSetup()
      .catch((error: unknown): ModelSetup => ({ available: false, problems: [reasonOf(error)], preset: [], providers: [] }))
      .then((next) => {
        const loaded = next.providers.map(cardOf);
        setSetup(next);
        setCards(loaded);
        setSaved(JSON.stringify(loaded.map((card) => draftOf(card))));
      });
  };
  useEffect(() => {
    const controller = new AbortController();
    gone.current = controller;
    load();
    return () => controller.abort();
  }, []);

  // What was wrong with the last attempt to save is about what was written then: once that changes, it no longer stands.
  useEffect(() => setProblem(''), [cards]);

  const close = () => ui.set({ modelSettingsOpen: false });
  const leave = () => {
    if (!dirty) return close();
    showDialog({ title: '放弃没保存的修改？', body: '模型设置里有改动还没有保存。', confirmLabel: '放弃修改', cancelLabel: '继续编辑', danger: true, onConfirm: close });
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A dialog above this panel takes the key itself.
      if (event.key !== 'Escape' || ui.get().dialog) return;
      event.stopPropagation();
      leave();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });

  const change = (card: number, patch: Partial<ProviderCard>) => setCards((list) => list.map((item) => (item.card === card ? { ...item, ...patch } : item)));
  const changeRow = (card: number, row: number, patch: Partial<ModelRow>) =>
    setCards((list) => list.map((item) => (item.card === card ? { ...item, models: item.models.map((model) => (model.row === row ? { ...model, ...patch } : model)) } : item)));

  /** Another kind of provider: what was only the old kind's suggestion follows, what a person wrote stays. */
  const rekind = (card: ProviderCard, id: string) => {
    const from = providerKind(card.kind);
    const to = providerKind(id);
    if (!to) return;
    change(card.card, {
      kind: id,
      ...(card.name === (from?.name ?? '') ? { name: to.name } : {}),
      ...(card.baseUrl === (from?.baseUrl ?? '') ? { baseUrl: to.baseUrl } : {}),
      models: card.models.map((row) => (thinkingLevels(to, row.model.trim()).includes(row.thinking) ? row : { ...row, thinking: 'default' })),
    });
  };

  /** A model's name says what can be asked of it; whether it sees is guessed from it until someone says or finds out. */
  const rename = (card: ProviderCard, row: ModelRow, value: string) => {
    const kind = providerKind(card.kind);
    changeRow(card.card, row.row, {
      model: value,
      trial: undefined,
      ...(row.settled ? {} : { vision: likelySees(value) }),
      ...(kind && !thinkingLevels(kind, value.trim()).includes(row.thinking) ? { thinking: 'default' } : {}),
    });
  };

  const list = (card: ProviderCard) => {
    change(card.card, { listing: true });
    void listProviderModels(draftOf(card, []), gone.current?.signal).then(
      (names) => {
        // With nowhere to pick a name into, a row is added for it.
        setCards((all) => all.map((item) => (item.card === card.card ? { ...item, offered: names, listing: false, models: item.models.some((row) => row.model.trim() === '') ? item.models : [...item.models, emptyRow()] } : item)));
        toast(`读到 ${names.length} 个模型：在模型名里点一下或输入几个字就能挑`, 'ok');
      },
      (error: unknown) => {
        change(card.card, { listing: false });
        if (!gone.current?.signal.aborted) toast(reasonOf(error), 'error');
      },
    );
  };

  const tryModel = (card: ProviderCard, row: ModelRow) => {
    changeRow(card.card, row.row, { trial: 'running' });
    void testModel(draftOf(card, []), modelOf(row), gone.current?.signal).then(
      // What trying found out about seeing is taken over: a model told to look at pictures it cannot take fails in the middle of a run.
      (result) => changeRow(card.card, row.row, { trial: result, ...(result.vision === null ? {} : { vision: result.vision, settled: true }) }),
      (error: unknown) => changeRow(card.card, row.row, { trial: { refused: reasonOf(error) } }),
    );
  };

  const save = () => {
    setSaving(true);
    setProblem('');
    void saveModelSetup(cards.map((card) => draftOf(card))).then(
      () => {
        toast('模型设置已保存', 'ok');
        close();
      },
      (error: unknown) => {
        setProblem(reasonOf(error));
        setSaving(false);
      },
    );
  };

  return (
    <div data-keeps-composer="" className="fixed inset-0 z-[240] grid place-items-center bg-black/60" onPointerDown={(event) => event.target === event.currentTarget && leave()}>
      <section role="dialog" aria-modal="true" aria-label="模型设置" className="flex max-h-[calc(100vh-48px)] w-[min(760px,calc(100vw-32px))] flex-col rounded-3xl border border-white/8 bg-sheet shadow-2xl">
        <header className="flex items-start gap-3 px-6 pb-3 pt-5">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-medium leading-[26px]">模型设置</h2>
            <p className="pt-1 text-xs leading-[18px] text-dim">agent 用这里的模型搭场景、排镜头。API Key 交给本机的 agent 服务保存，保存以后页面读不回来。</p>
          </div>
          <button type="button" autoFocus aria-label="关闭" onClick={leave} className="grid size-8 shrink-0 place-items-center rounded-lg text-white/55 hover:bg-white/10 hover:text-white">
            <Icon name="close" />
          </button>
        </header>

        <div className="thin-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-6 pb-2">
          {setup === null && <p className="py-10 text-center text-[13px] text-dim">正在读取…</p>}

          {setup && setup.problems.length > 0 && (
            <div role="alert" className="select-text rounded-2xl border border-danger/40 bg-[#2b1a1b] px-4 py-3 text-[13px] leading-5">
              {setup.problems.map((item) => (
                <p key={item} className="whitespace-pre-line">
                  {item}
                </p>
              ))}
              {!setup.available && (
                <button type="button" onClick={load} className={cx(QUIET, 'mt-2')}>
                  再试一次
                </button>
              )}
            </div>
          )}

          {setup?.preset.map((group) => (
            <div key={`${group.name}:${group.baseUrl}`} className="rounded-2xl bg-white/4 px-4 py-3">
              <p className="text-[13px]">
                服务自带 · {group.name}
                <span className="pl-2 text-xs text-dim">启动服务时用环境变量配的，在这里不能改</span>
              </p>
              <p className="flex flex-wrap gap-x-4 gap-y-1 pt-1.5 text-xs text-white/70">
                {group.models.map((model) => (
                  <span key={model.name}>{model.name}</span>
                ))}
              </p>
            </div>
          ))}

          {setup?.available &&
            cards.map((card) => {
              const kind = providerKind(card.kind);
              const listId = `${lists}-${card.card}`;
              // The key is there when it was typed now, or is kept from before.
              const keyed = card.apiKey.trim() !== '' || card.keyHint !== '';
              return (
                <div key={card.card} role="group" aria-label={`供应商 ${card.name || kind?.label || ''}`} className="rounded-2xl border border-white/8 p-4">
                  <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-xs text-dim">
                    <span>类型</span>
                    <div className="flex items-center gap-2">
                      <select aria-label="类型" value={card.kind} onChange={(event) => rekind(card, event.target.value)} className={cx(FIELD, 'w-56')}>
                        {PROVIDER_KINDS.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.label}
                          </option>
                        ))}
                      </select>
                      <input aria-label="名称" value={card.name} maxLength={40} placeholder="名称（显示在模型旁边）" onChange={(event) => change(card.card, { name: event.target.value })} className={cx(FIELD, 'flex-1')} />
                      <button
                        type="button"
                        aria-label={`删除供应商 ${card.name}`}
                        {...tip('删除这个供应商和它的模型（保存后生效）')}
                        onClick={() => setCards((all) => all.filter((item) => item.card !== card.card))}
                        className="grid size-8 shrink-0 place-items-center rounded-lg text-white/55 hover:bg-white/10 hover:text-danger"
                      >
                        <Icon name="trash" />
                      </button>
                    </div>
                    <span>接口地址</span>
                    <input
                      aria-label="接口地址"
                      value={card.baseUrl}
                      spellCheck={false}
                      autoComplete="off"
                      placeholder={kind?.baseUrl || (kind?.protocol === 'anthropic' ? 'https://…（不带 /v1/messages）' : 'https://…/v1')}
                      onChange={(event) => change(card.card, { baseUrl: event.target.value })}
                      className={cx(FIELD, 'font-mono')}
                    />
                    <span>API Key</span>
                    <input
                      type="password"
                      aria-label="API Key"
                      value={card.apiKey}
                      spellCheck={false}
                      autoComplete="off"
                      placeholder={card.keyHint ? `已保存（${card.keyHint}）：留空不改` : '粘贴密钥'}
                      onChange={(event) => change(card.card, { apiKey: event.target.value })}
                      className={cx(FIELD, 'font-mono')}
                    />
                  </div>
                  <div className="flex flex-col gap-2 pt-3">
                    {card.models.map((row) => (
                      <Model
                        key={row.row}
                        kind={kind}
                        row={row}
                        listId={listId}
                        canTry={keyed && card.baseUrl.trim() !== ''}
                        onChange={(patch) => changeRow(card.card, row.row, patch)}
                        onRename={(value) => rename(card, row, value)}
                        onTry={() => tryModel(card, row)}
                        onRemove={() => change(card.card, { models: card.models.filter((item) => item.row !== row.row) })}
                      />
                    ))}
                    <datalist id={listId}>
                      {card.offered.map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={() => change(card.card, { models: [...card.models, emptyRow()] })} className={QUIET}>
                        添加模型
                      </button>
                      <button type="button" disabled={card.listing || !keyed || card.baseUrl.trim() === ''} onClick={() => list(card)} {...tip('问这个接口它有哪些模型；有的接口没有这份列表，那就直接填模型名')} className={QUIET}>
                        {card.listing ? '正在获取…' : '获取模型列表'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

          {setup?.available && (
            <div className="flex flex-wrap items-center gap-2 pb-1 text-xs text-dim">
              <span className="pr-1">{cards.length === 0 && setup.preset.length === 0 ? '还没有模型。先选一种供应商：' : '添加供应商：'}</span>
              {PROVIDER_KINDS.map((kind) => (
                <button key={kind.id} type="button" onClick={() => setCards((all) => [...all, emptyCard(kind)])} className="h-7 rounded-full bg-white/6 px-3 text-xs text-white/85 transition-colors hover:bg-white/12">
                  {kind.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <footer className="flex items-center gap-2 px-6 pb-5 pt-3">
          <p role={problem ? 'alert' : undefined} className={cx('min-w-0 flex-1 select-text whitespace-pre-line text-xs leading-[18px]', problem ? 'text-danger' : 'text-dim')}>
            {problem || (setup?.harness ? `agent 服务：${setup.harness}` : '')}
          </p>
          <button type="button" onClick={leave} className="h-9 rounded-[10px] bg-white/5 px-4 text-sm hover:bg-white/10">
            {dirty ? '取消' : '关闭'}
          </button>
          {setup?.available && (
            <button type="button" disabled={!dirty || saving} onClick={save} className="h-9 rounded-[10px] bg-accent px-5 text-sm font-medium text-black hover:brightness-110 disabled:opacity-50 disabled:hover:brightness-100">
              {saving ? '正在保存…' : '保存'}
            </button>
          )}
        </footer>
      </section>
    </div>
  );
}

export function ModelSettings() {
  const open = useUi((s) => s.modelSettingsOpen);
  return open ? createPortal(<Panel />, document.body) : null;
}
