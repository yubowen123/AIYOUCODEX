/**
 * Which meshes are water. A mesh says so itself (`water: true` or `false`); when it says nothing,
 * its name decides. Water ripples on the stage; in a GLB it stays a flat mesh with the flag.
 */
import type { MeshNode } from './types.ts';

/** Whole words only: "sea" and "sea_01" are water, "seagull" and "watertower" are not. */
const WORDS = /(^|[^a-z])(ocean|sea|lake|river|pond|lagoon|water|waves?|surf)([^a-z]|$)/i;
/** Names a Chinese scene gives its water. Single characters would catch gulls (海鸥) and buckets (水桶). */
const PHRASES = /海面|海水|海洋|大海|湖面|湖水|河面|河水|河流|江面|江水|水面|池塘|水池|泳池|海浪|波浪|浪花/;

export function looksLikeWater(...names: (string | undefined)[]): boolean {
  return names.some((name) => name !== undefined && (WORDS.test(name) || PHRASES.test(name)));
}

/** Whether a mesh ripples. `moving`: something animates the mesh itself, which keeps it still as water. */
export function isWater(node: MeshNode, moving = false): boolean {
  return !moving && (node.water ?? looksLikeWater(node.name, node.id));
}
