/**
 * Frames the agent asks to look at while it works, drawn by a stage of their own, out of sight, from
 * the scene the agent is making rather than the one on screen. The stage is let go a minute after
 * the last frame.
 */
import type { RenderJob } from '../backend/types.ts';
import { StageEngine } from '../engine/StageEngine.ts';
import { readGlb } from '../glb/read.ts';
import { aspectRatio, sceneAspect } from '../protocol/types.ts';
import type { SceneDocument } from '../protocol/types.ts';

const IDLE = 60_000;
let held: { engine: StageEngine; version: number; doc: SceneDocument } | null = null;
let idleTimer = 0;

export async function renderShot(job: RenderJob): Promise<string> {
  window.clearTimeout(idleTimer);
  if (!held || held.version !== job.version) {
    const scene = await readGlb(job.glb);
    if (!scene.ok || !scene.doc) throw new Error('agent 做的场景打不开');
    const engine = held?.engine ?? new StageEngine(document.createElement('canvas'));
    engine.load(scene.doc, { assets: scene.assets });
    held = { engine, version: job.version, doc: scene.doc };
  }
  const { engine, doc } = held;
  const shots = doc.timeline?.shots ?? [];
  const shot = typeof job.shot === 'number' ? shots[job.shot] : shots.find((item) => item.name === job.shot || item.camera === job.shot);
  if (!shot) throw new Error('没有这个镜头');
  const time = Math.min(Math.max(job.time, shot.start), Math.max(shot.start, shot.end - 0.01));
  const width = Math.max(2, Math.round(job.width / 2) * 2);
  const height = Math.max(2, Math.round(width / aspectRatio(sceneAspect(doc)) / 2) * 2);
  const recorder = engine.filmRecorder(width, height);
  try {
    if (!recorder.frame(time)) throw new Error('这一刻没有镜头');
    return recorder.canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    recorder.done();
    idleTimer = window.setTimeout(() => {
      held?.engine.dispose();
      held = null;
    }, IDLE);
  }
}
