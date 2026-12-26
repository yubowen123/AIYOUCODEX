/**
 * Small pictures of the catalogue's props: drawn once each, on a canvas of their own (the stage's canvas
 * keeps drawing the scene), then kept for as long as the page is open.
 */
import * as THREE from 'three';
import { applyNodeTransform, createNodeObject, emptyAssets } from '../model/build.ts';
import type { PropInfo } from '../protocol/props.ts';
import type { SceneNode } from '../protocol/types.ts';

const SIZE = 160;
const pictures = new Map<string, string>();

function build(node: SceneNode): THREE.Object3D {
  const object = createNodeObject(node, {}, emptyAssets());
  applyNodeTransform(object, node);
  if (node.type === 'group') for (const child of node.children) object.add(build(child));
  return object;
}

/**
 * Hands over each prop's picture, drawing the ones not drawn yet one at a time between frames.
 * Stops when `cancelled` turns true.
 */
export async function drawPictures(props: readonly PropInfo[], onPicture: (id: string, url: string) => void, cancelled: () => boolean): Promise<void> {
  const missing: PropInfo[] = [];
  for (const prop of props) {
    const known = pictures.get(prop.id);
    if (known) onPicture(prop.id, known);
    else missing.push(prop);
  }
  if (missing.length === 0) return;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(SIZE, SIZE, false);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.8));
  const sun = new THREE.DirectionalLight(0xffffff, 2.4);
  sun.position.set(3, 6, 4);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 500);
  const sphere = new THREE.Sphere();
  // Seen from the front, a little to the right and above.
  const view = new THREE.Vector3(0.75, 0.6, 1).normalize();
  try {
    for (const prop of missing) {
      if (cancelled()) return;
      const object = build(prop.node);
      scene.add(object);
      object.updateMatrixWorld(true);
      new THREE.Box3().setFromObject(object).getBoundingSphere(sphere);
      const distance = (sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.02;
      camera.position.copy(sphere.center).addScaledVector(view, distance);
      camera.near = distance / 50;
      camera.far = distance * 4;
      camera.updateProjectionMatrix();
      camera.lookAt(sphere.center);
      renderer.render(scene, camera);
      const url = renderer.domElement.toDataURL('image/png');
      scene.remove(object);
      pictures.set(prop.id, url);
      onPicture(prop.id, url);
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    }
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
