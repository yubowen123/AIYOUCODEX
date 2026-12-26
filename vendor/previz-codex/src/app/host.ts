/** Build-time host mode; a query parameter cannot enable or disable the managed model path. */
export const embedded = import.meta.env?.MODE === 'host';

export function stageAsset(path: string): string {
  return embedded ? new URL(path.replace(/^\/+/, ''), window.location.href).href : path;
}

export function stageLocation(parameters: Record<string, string> = {}): string {
  const url = new URL(window.location.href);
  const identity = embedded ? url.searchParams.get('sessionId') : null;
  url.search = '';
  if (identity) url.searchParams.set('sessionId', identity);
  for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value);
  return url.href;
}

export function stageDatabase(): string {
  if (!embedded) return 'previz-stage';
  // The native panel URL carries the conversation identity; it is only used as a
  // storage namespace. The model backend independently verifies the actual session.
  const url = new URL(window.location.href);
  return 'aiyou-previz-stage:' + (url.searchParams.get('sessionId') ?? url.pathname);
}
