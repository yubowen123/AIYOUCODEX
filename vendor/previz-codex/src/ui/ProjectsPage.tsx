/** The projects: the home page shows the latest few and a way to start; the list shows all of them, page by page. */
import { useEffect, useState } from 'react';
import { createBlankProject, deleteProjectById, listProjects, showDialog, toast } from '../app/controller.ts';
import { DEFAULT_PROJECT, projectUrl, projectsUrl } from '../app/route.ts';
import type { ProjectInfo } from '../backend/types.ts';
import { cx } from './kit.tsx';
import { Icon } from './icons.tsx';

const PAGE = 24;
const RECENT = 8;

function ago(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days} 天前` : new Date(iso).toLocaleDateString('zh-CN');
}

function Card({ project, onDelete }: { project: ProjectInfo; onDelete: () => void }) {
  return (
    <li className="group relative overflow-hidden rounded-2xl bg-panel ring-1 ring-white/6 transition hover:ring-white/20">
      <a href={projectUrl(project.id)} className="block outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <div className="aspect-video bg-field">
          {project.cover ? (
            <img src={project.cover} alt="" className="size-full object-cover" />
          ) : (
            <div className="grid size-full place-items-center text-white/25">
              <Icon name="stage" size={28} />
            </div>
          )}
        </div>
        <div className="px-3 py-2.5">
          <p className="truncate text-sm font-medium">{project.name}</p>
          <p className="mt-1 flex items-center gap-2 text-xs text-dim">
            <span>{ago(project.updatedAt)}</span>
            {project.shareId && <span className="rounded bg-white/8 px-1.5 text-[11px] text-white/70">已分享</span>}
          </p>
        </div>
      </a>
      <button
        type="button"
        aria-label={`删除「${project.name}」`}
        onClick={onDelete}
        className="absolute right-2 top-2 grid size-8 place-items-center rounded-lg bg-black/55 text-white/80 opacity-0 backdrop-blur transition hover:text-white focus-visible:opacity-100 group-hover:opacity-100"
      >
        <Icon name="trash" size={15} />
      </button>
    </li>
  );
}

export function ProjectsPage({ home }: { home: boolean }) {
  const [projects, setProjects] = useState<ProjectInfo[] | null>(null);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [creating, setCreating] = useState(false);
  const shown = (home ? RECENT : PAGE) * pages;

  const load = async () => {
    try {
      const result = await listProjects(1, shown);
      setProjects(result.projects);
      setTotal(result.total);
    } catch (error) {
      toast(`读不到项目：${error instanceof Error ? error.message : String(error)}`, 'error');
      setProjects([]);
    }
  };
  useEffect(() => {
    document.title = home ? '主页 · 预演台' : '全部项目 · 预演台';
    void load();
  }, [shown]);

  const create = async () => {
    setCreating(true);
    const id = await createBlankProject();
    setCreating(false);
    if (id) window.location.assign(projectUrl(id));
  };
  const remove = (project: ProjectInfo) =>
    showDialog({
      title: '删除项目',
      body: `确定要删除「${project.name}」吗？保存过的改动会一起删除，不能恢复。${project.shareId ? '\n它的分享链接也会失效。' : ''}`,
      confirmLabel: '删除',
      cancelLabel: '取消',
      danger: true,
      onConfirm: () =>
        void deleteProjectById(project.id)
          .then(load)
          .catch((error) => toast(`没能删除：${error instanceof Error ? error.message : String(error)}`, 'error')),
    });

  const tab = (active: boolean) => cx('rounded-lg px-3 py-1.5 text-sm', active ? 'bg-white/10 text-white' : 'text-dim hover:text-white');
  return (
    <main aria-label={home ? '主页' : '全部项目'} className="fixed inset-0 overflow-y-auto bg-page text-white">
      <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-white/6 bg-page/90 px-6 backdrop-blur">
        <Icon name="mesh" size={21} />
        <span className="text-sm font-medium">3D 预演台</span>
        <nav aria-label="页面" className="ml-6 flex gap-1">
          <a href={projectsUrl(true)} aria-current={home ? 'page' : undefined} className={tab(home)}>
            主页
          </a>
          <a href={projectsUrl(false)} aria-current={home ? undefined : 'page'} className={tab(!home)}>
            全部项目
          </a>
        </nav>
        <span className="flex-1" />
        <button
          type="button"
          disabled={creating}
          onClick={() => void create()}
          className="flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-sm font-medium text-black hover:brightness-110 disabled:opacity-60"
        >
          <Icon name="plus" size={16} />
          新建项目
        </button>
      </header>
      <div className="mx-auto max-w-[1200px] px-6 py-8">
        {home && (
          <section aria-label="开始" className="mb-10 rounded-3xl bg-panel p-8 ring-1 ring-white/6">
            <h1 className="text-2xl font-semibold">先把镜头摆出来，再去拍</h1>
            <p className="mt-2 max-w-[560px] text-sm leading-6 text-dim">用方块、人偶和相机搭出场景，排好机位和运镜，导出视频给团队看。可以从空白开始，也可以先打开示例项目看看。</p>
            <div className="mt-6 flex gap-3">
              <button type="button" disabled={creating} onClick={() => void create()} className="h-10 rounded-xl bg-white px-4 text-sm font-medium text-black hover:bg-white/90 disabled:opacity-60">
                新建空白项目
              </button>
              <a href={projectUrl(DEFAULT_PROJECT)} className="grid h-10 place-items-center rounded-xl bg-white/8 px-4 text-sm hover:bg-white/14">
                打开示例项目
              </a>
            </div>
          </section>
        )}
        <div className="mb-4 flex items-baseline justify-between">
          <h2 className="text-base font-medium">{home ? '最近的项目' : '全部项目'}</h2>
          {projects &&
            (home ? (
              total > RECENT && (
                <a href={projectsUrl(false)} className="text-xs text-dim hover:text-white">
                  查看全部 {total} 个
                </a>
              )
            ) : (
              <span className="text-xs text-dim">共 {total} 个</span>
            ))}
        </div>
        {projects === null ? (
          <p className="py-16 text-center text-sm text-dim">正在读取…</p>
        ) : projects.length === 0 ? (
          <div className="grid place-items-center rounded-2xl border border-dashed border-white/10 py-16 text-center">
            <p className="text-sm text-white/70">还没有保存过的项目</p>
            <p className="mt-1 text-xs text-dim">新建一个，或者打开示例项目改一改，它就会出现在这里。</p>
          </div>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
            {projects.map((project) => (
              <Card key={project.id} project={project} onDelete={() => remove(project)} />
            ))}
          </ul>
        )}
        {!home && projects && projects.length < total && (
          <div className="mt-6 text-center">
            <button type="button" onClick={() => setPages(pages + 1)} className="h-9 rounded-xl bg-white/8 px-4 text-sm hover:bg-white/14">
              加载更多
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
