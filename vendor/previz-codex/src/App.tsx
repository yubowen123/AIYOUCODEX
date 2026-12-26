import { publishTools } from './app/director.ts';
import { embedded } from './app/host.ts';
import { useEffect } from 'react';
import { askDelete, stage } from './app/controller.ts';
import { routeOf } from './app/route.ts';
import { ui, useUi } from './app/store.ts';
import type { GizmoMode } from './engine/StageEngine.ts';
import { ModelSettings } from './ui/ModelSettings.tsx';
import { MonitorPanel } from './ui/MonitorPanel.tsx';
import { ProjectsPage } from './ui/ProjectsPage.tsx';
import { ScenePanel } from './ui/ScenePanel.tsx';
import { Timeline } from './ui/Timeline.tsx';
import { ModeSwitch, ProjectBar, RightChrome, ViewTools } from './ui/TopBar.tsx';
import { Viewport } from './ui/Viewport.tsx';
import { DialogLayer, TipLayer, ToastLayer } from './ui/kit.tsx';

const FLY_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE']);
const GIZMO_KEYS: Record<string, GizmoMode> = { KeyT: 'translate', KeyR: 'rotate', KeyY: 'scale' };

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const engine = stage();
      const state = ui.get();
      if (document.querySelector('.director-review,.director-run') || !engine || isTyping(event.target) || state.dialog || state.annotating || state.modelSettingsOpen) return;
      const editing = state.mode === 'stage' && !state.readOnly;
      if (event.metaKey || event.ctrlKey) {
        const key = event.key.toLowerCase();
        if (key === 'z') {
          event.preventDefault();
          if (!editing) return;
          if (event.shiftKey) engine.redo();
          else engine.undo();
        } else if (key === 'y') {
          event.preventDefault();
          if (editing) engine.redo();
        } else if (key === 'd') {
          event.preventDefault();
          if (editing) engine.duplicate(state.selection);
        } else if (key === 'c') {
          if (editing && engine.copy(state.selection)) event.preventDefault();
        } else if (key === 'v') {
          if (editing && engine.paste()) event.preventDefault();
        }
        return;
      }
      if (event.altKey) {
        if (event.code === 'KeyI' && editing) {
          event.preventDefault();
          // A selected waypoint is the route's key at that moment.
          if (state.selection && state.values?.route?.points.some((point) => point.id === state.selection)) engine.remove(state.selection);
          else engine.removeKeyframe(state.selection);
        }
        return;
      }
      if (event.shiftKey) {
        if (event.code === 'ArrowRight' || event.code === 'ArrowLeft') {
          event.preventDefault();
          const step = event.code === 'ArrowRight' ? 1 : -1;
          // On a camera's route the steps are its waypoints; anywhere else, the selection's keys.
          const travel = state.values?.route;
          if (travel) {
            const now = engine.getTime();
            const ahead = step > 0 ? travel.points.find((point) => point.time > now + 1e-3) : [...travel.points].reverse().find((point) => point.time < now - 1e-3);
            if (ahead) {
              engine.select(ahead.id);
              engine.setTime(ahead.time);
            }
          } else engine.jumpKeyframe(step);
        } else if (event.code === 'KeyA' && editing) {
          event.preventDefault();
          ui.set({ rightOpen: true, addMenuTick: state.addMenuTick + 1 });
        } else if (event.code === 'KeyD' && editing) {
          event.preventDefault();
          engine.duplicate(state.selection);
        }
        return;
      }
      if (event.code === 'Space') {
        event.preventDefault();
        // A focused button would also fire on the same key: let go of it first.
        if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
        engine.setPlaying(!engine.isPlaying());
      } else if (event.code === 'Digit1') {
        engine.setMode('stage');
        engine.setView({ kind: 'orbit' });
      } else if (event.code === 'Digit2') {
        engine.setMode('film');
      } else if (event.code === 'Digit3') {
        engine.setMode('stage');
        engine.setView({ kind: 'top' });
      } else if (event.code === 'KeyI' && editing && state.selection) {
        // A camera on a route gets a new waypoint where it is now, as the timeline's "+" does.
        if (state.values?.route) engine.addRoutePoint(state.selection);
        else engine.addKeyframe(state.selection);
      } else if (event.code === 'Escape') {
        if (state.view.kind !== 'orbit') {
          event.preventDefault();
          engine.setView({ kind: 'orbit' });
        }
      } else if (event.code === 'KeyH' && editing && state.selection) {
        const item = state.tree.find((entry) => entry.id === state.selection);
        if (item) engine.setVisible(item.id, !item.visible);
      } else if (event.code === 'KeyC' && editing) {
        // Look through the previewed camera, or step back out of it.
        if (state.view.kind === 'camera') engine.setView({ kind: 'orbit' });
        else if (state.pipCamera) engine.setView({ kind: 'camera', id: state.pipCamera });
      } else if (GIZMO_KEYS[event.code] && editing) {
        const wanted = GIZMO_KEYS[event.code];
        engine.setGizmoMode(state.gizmoMode === wanted ? 'all' : wanted);
      } else if ((event.code === 'Delete' || event.code === 'Backspace') && editing && state.selection) {
        event.preventDefault();
        askDelete(state.selection);
      } else if (FLY_KEYS.has(event.code) && !event.repeat) {
        engine.setFlyKey(event.code, true);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (FLY_KEYS.has(event.code)) stage()?.setFlyKey(event.code, false);
    };
    const release = () => FLY_KEYS.forEach((code) => stage()?.setFlyKey(code, false));
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', release);
    };
  }, []);
}

const route = routeOf();

export function App() {
  if (route.page !== 'projects') return <Editor />;
  return (
    <>
      <ProjectsPage home={route.home} />
      <DialogLayer />
      <ToastLayer />
      <TipLayer />
    </>
  );
}

function Editor() {
  useShortcuts();
  const tree=useUi(s=>s.tree);
  const busy=useUi(s=>s.agentBusy);
  const status=useUi(s=>s.status);
  useEffect(()=>{if(embedded)publishTools()},[tree,busy,status]);
  const leftDocked = useUi((s) => s.mode === 'stage' && s.leftOpen);
  return (
    <main aria-label="预演台" className="fixed inset-0 overflow-hidden bg-stage text-white">
      <Viewport />
      <MonitorPanel />
      <ScenePanel />
      {!leftDocked && <ProjectBar floating />}
      <ViewTools />
      <ModeSwitch />
      <RightChrome />
      <Timeline />
      {!embedded && <ModelSettings />}
      <DialogLayer />
      <ToastLayer />
      <TipLayer />
    </main>
  );
}
