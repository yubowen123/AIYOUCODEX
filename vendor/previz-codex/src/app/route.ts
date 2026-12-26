import { embedded, stageDatabase, stageLocation } from './host.ts';

/**
 * Which page the address asks for: a project in the editor (`?project=<id>`, the sample project when
 * none is named; `?scene=<url>` shows a scene file instead), the read-only copy behind a share link
 * (`?share=<id>`), or the projects (`?view=home`, `?view=projects`).
 */
export type Route =
  | { page: 'editor'; project: string; scene: string | null }
  | { page: 'shared'; share: string }
  | { page: 'projects'; home: boolean };

export const DEFAULT_PROJECT = 'demo';
export const lastProject = () => stageDatabase() + ':last-project';

export function routeOf(search: string = window.location.search): Route {
  const query = new URLSearchParams(search);
  const share = query.get('share');
  if (share) return { page: 'shared', share };
  const view = query.get('view');
  if (view === 'home' || view === 'projects') return { page: 'projects', home: view === 'home' };
  return { page: 'editor', project: query.get('project') || (embedded && localStorage.getItem(lastProject())) || DEFAULT_PROJECT, scene: query.get('scene') };
}

export const projectUrl = (id: string) => stageLocation({project:id});
export const projectsUrl = (home = false) => stageLocation({ view: home ? 'home' : 'projects' });
