/**
 * Video export: the film drawn frame by frame at a fixed size, encoded by the browser (WebCodecs)
 * and packed into an MP4 or WebM file. Runs faster or slower than real time, never drops a frame.
 */
import type { StageEngine } from '../engine/StageEngine.ts';
import { aspectRatio } from '../protocol/types.ts';
import type { AspectId } from '../protocol/types.ts';

export type VideoFormat = 'mp4' | 'webm';

export interface VideoJob {
  width: number;
  height: number;
  fps: number;
  duration: number;
  format: VideoFormat;
  signal: AbortSignal;
  /** Called after each frame with how much is done, 0 to 1. */
  onProgress: (done: number) => void;
}

/** What each kind of file can carry, best first. */
const CODECS = { mp4: ['avc', 'hevc', 'vp9', 'av1'], webm: ['vp9', 'vp8', 'av1'] } as const;

export const canEncodeVideo = (): boolean => typeof window !== 'undefined' && 'VideoEncoder' in window;

/** The video size for a frame shape: 1080 pixels on the short side, even numbers as encoders want. */
export function videoSize(aspect: AspectId): { width: number; height: number } {
  const ratio = aspectRatio(aspect);
  return ratio >= 1 ? { width: Math.round((1080 * ratio) / 2) * 2, height: 1080 } : { width: 1080, height: Math.round(1080 / ratio / 2) * 2 };
}

/** Renders the whole timeline into a video file. Throws with a readable reason when it cannot. */
export async function renderVideo(engine: StageEngine, job: VideoJob): Promise<Blob> {
  const { BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH, WebMOutputFormat, getFirstEncodableVideoCodec } = await import('mediabunny');
  const label = job.format === 'mp4' ? 'MP4' : 'WebM';
  const codec = await getFirstEncodableVideoCodec([...CODECS[job.format]], { width: job.width, height: job.height, quality: QUALITY_HIGH });
  if (!codec) throw new Error(`这个浏览器编不了 ${job.width}×${job.height} 的 ${label} 视频，换另一种格式试试`);
  const recorder = engine.filmRecorder(job.width, job.height);
  try {
    if (!recorder.frame(0)) throw new Error('场景里没有相机，拍不了视频');
    const target = new BufferTarget();
    const output = new Output({ format: job.format === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target });
    const source = new CanvasSource(recorder.canvas, { codec, quality: QUALITY_HIGH, keyFrameInterval: 2 });
    output.addVideoTrack(source, { frameRate: job.fps });
    try {
      await output.start();
      const frames = Math.max(1, Math.round(job.duration * job.fps));
      for (let index = 0; index < frames; index += 1) {
        job.signal.throwIfAborted();
        const time = index / job.fps;
        recorder.frame(time);
        await source.add(time, 1 / job.fps);
        job.onProgress((index + 1) / frames);
      }
      await output.finalize();
    } catch (error) {
      await output.cancel().catch(() => {});
      throw error;
    }
    if (!target.buffer) throw new Error('视频没有生成数据');
    return new Blob([target.buffer], { type: job.format === 'mp4' ? 'video/mp4' : 'video/webm' });
  } finally {
    recorder.done();
  }
}
