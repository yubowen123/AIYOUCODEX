/** Building blocks the stage is drawn from: geometry, materials, helper icons, the ground grid. */
import * as THREE from 'three';
import { DEFAULTS } from '../protocol/types.ts';
import type { MaterialDef, Shape } from '../protocol/types.ts';

const geometries = new Map<string, THREE.BufferGeometry>();
const materials = new Map<string, THREE.MeshStandardMaterial>();

/**
 * Triangle list with optional authored normals. Triangles with no area (cone tips, capsule poles)
 * are dropped: they have no normal, and a GLB should not carry them.
 */
function triangles(source: THREE.BufferGeometry, smooth: boolean): THREE.BufferGeometry {
  const flat = source.index ? source.toNonIndexed() : source;
  const position = flat.getAttribute('position');
  const uv = flat.getAttribute('uv');
  const normals: number[] = [];
  const positions: number[] = [];
  const uvs: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let corner = 0; corner + 2 < position.count; corner += 3) {
    a.fromBufferAttribute(position, corner);
    b.fromBufferAttribute(position, corner + 1);
    c.fromBufferAttribute(position, corner + 2);
    if (b.clone().sub(a).cross(c.clone().sub(a)).lengthSq() < 1e-16) continue;
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    if (smooth) for (let i = corner; i < corner + 3; i++) {
      const n=flat.getAttribute('normal');
      normals.push(n.getX(i),n.getY(i),n.getZ(i));
    }
    if (uv) for (let offset = 0; offset < 3; offset += 1) uvs.push(uv.getX(corner + offset), uv.getY(corner + offset));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (uv) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (smooth) geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  else geometry.computeVertexNormals();
  if (flat !== source) flat.dispose();
  source.dispose();
  return geometry;
}

function buildGeometry(shape: Shape): THREE.BufferGeometry {
  let geometry: THREE.BufferGeometry;
  switch (shape.kind) {
    case 'box':
      geometry = new THREE.BoxGeometry(shape.size[0], shape.size[1], shape.size[2]);
      break;
    case 'sphere': {
      const segments = shape.segments ?? 20;
      geometry = new THREE.SphereGeometry(shape.radius, segments, Math.max(6, Math.round(segments * 0.6)));
      break;
    }
    case 'cylinder':
      geometry = new THREE.CylinderGeometry(shape.radiusTop ?? shape.radius, shape.radius, shape.height, shape.sides ?? 20);
      break;
    case 'cone':
      geometry = new THREE.ConeGeometry(shape.radius, shape.height, shape.sides ?? 20);
      break;
    case 'pyramid': {
      const [baseX, baseZ] = typeof shape.base === 'number' ? [shape.base, shape.base] : shape.base;
      // A 4-sided cone of radius 1/√2 turned 45° is a unit square pyramid.
      geometry = new THREE.ConeGeometry(Math.SQRT1_2, shape.height, 4);
      geometry.rotateY(Math.PI / 4);
      geometry.scale(baseX, 1, baseZ);
      break;
    }
    case 'capsule':
      geometry = new THREE.CapsuleGeometry(shape.radius, Math.max(0.001, shape.height - 2 * shape.radius), 4, 10);
      break;
    case 'plane':
      geometry = new THREE.PlaneGeometry(shape.size[0], shape.size[1]);
      geometry.rotateX(-Math.PI / 2);
      break;
    case 'prism': {
      const [width, height, depth] = shape.size;
      const profile = new THREE.Shape([new THREE.Vector2(-width / 2, 0), new THREE.Vector2(width / 2, 0), new THREE.Vector2(0, height)]);
      geometry = new THREE.ExtrudeGeometry(profile, { depth, bevelEnabled: false });
      geometry.translate(0, -height / 2, -depth / 2);
      break;
    }
    case 'torus':
      geometry = new THREE.TorusGeometry(shape.radius, shape.tube, 8, 28, THREE.MathUtils.degToRad(shape.arc ?? 360));
      break;
    case 'extrude': {
      // The outline is given in [x, z]; extrusion runs along +Z, so flip z and stand the result up.
      const outline = new THREE.Shape(shape.outline.map(([x, z]) => new THREE.Vector2(x, -z)));
      geometry = new THREE.ExtrudeGeometry(outline, { depth: shape.height, bevelEnabled: false });
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, -shape.height / 2, 0);
      break;
    }
  }
  // Preserve the legacy triangle count/order for GLB round trips. Keep
  // separate cap normals and smooth the sides of high-resolution primitives.
  const smooth = (shape.kind==='sphere' && (shape.segments??20)>=16)
    || ((shape.kind==='cone'||shape.kind==='cylinder') && (shape.sides??20)>=12)
    || shape.kind==='torus' || shape.kind==='capsule';
  if (shape.kind !== 'box' && shape.kind !== 'plane') geometry = triangles(geometry,smooth);
  if (shape.kind !== 'plane' && shape.anchor === 'bottom') {
    geometry.computeBoundingBox();
    geometry.translate(0, -(geometry.boundingBox?.min.y ?? 0), 0);
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Shapes with the same parameters share one geometry. */
export function geometryFor(shape: Shape): THREE.BufferGeometry {
  const key = JSON.stringify(shape);
  let geometry = geometries.get(key);
  if (!geometry) {
    geometry = buildGeometry(shape);
    geometries.set(key, geometry);
  }
  return geometry;
}

/** Materials with the same look share one instance. */
export function materialFor(def: MaterialDef | undefined): THREE.MeshStandardMaterial {
  const color = (def?.color ?? DEFAULTS.material.color).toLowerCase();
  const roughness = def?.roughness ?? DEFAULTS.material.roughness;
  const metalness = def?.metalness ?? DEFAULTS.material.metalness;
  const opacity = def?.opacity ?? DEFAULTS.material.opacity;
  const key = `${color}|${roughness}|${metalness}|${opacity}`;
  let material = materials.get(key);
  if (!material) {
    material = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      opacity,
      transparent: opacity < 1,
      side: THREE.DoubleSide,
    });
    materials.set(key, material);
  }
  return material;
}

// ---------------------------------------------------------------- helper icons

export type IconKind = 'light' | 'camera' | 'marker' | 'waypoint';

const ICON_COLORS: Record<IconKind, number> = { light: 0xffd58a, camera: 0x7cc0ff, marker: 0xff9fd0, waypoint: 0x7cc0ff };
/** Approximate on-screen size of each icon, in pixels. */
export const ICON_PIXELS: Record<IconKind, number> = { light: 22, camera: 46, marker: 13, waypoint: 13 };

function iconMaterial(color: number, opacity = 1): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false });
}

function iconMesh(geometry: THREE.BufferGeometry, material: THREE.Material, order: number): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = order;
  return mesh;
}

const iconGeometry = {
  lightCore: new THREE.IcosahedronGeometry(0.34, 1),
  lightHalo: new THREE.RingGeometry(0.46, 0.56, 24),
  cameraBody: new THREE.BoxGeometry(0.62, 0.46, 0.7),
  cameraLens: new THREE.CylinderGeometry(0.2, 0.27, 0.34, 14).rotateX(Math.PI / 2).translate(0, 0, -0.5),
  cameraReel: new THREE.CylinderGeometry(0.17, 0.17, 0.2, 14).rotateZ(Math.PI / 2).translate(0, 0.36, 0.12),
  diamond: new THREE.OctahedronGeometry(0.5, 0),
};

/** A small always-visible marker for things that have no body of their own. Unit size is 1; the stage scales it per frame. */
export function buildIcon(kind: IconKind): THREE.Group {
  const group = new THREE.Group();
  const color = ICON_COLORS[kind];
  if (kind === 'light') {
    group.add(iconMesh(iconGeometry.lightCore, iconMaterial(color), 1000));
    const haloMaterial = iconMaterial(color, 0.55);
    haloMaterial.side = THREE.DoubleSide;
    group.add(iconMesh(iconGeometry.lightHalo, haloMaterial, 999));
  } else if (kind === 'camera') {
    group.add(iconMesh(iconGeometry.cameraBody, iconMaterial(color), 999));
    group.add(iconMesh(iconGeometry.cameraLens, iconMaterial(0x2f5f8f), 1000));
    group.add(iconMesh(iconGeometry.cameraReel, iconMaterial(0x4f93d0), 1000));
    const reach = 1.6;
    const half = 0.62;
    const corners = [
      [-half, half * 0.5625, -reach], [half, half * 0.5625, -reach], [half, -half * 0.5625, -reach], [-half, -half * 0.5625, -reach],
    ];
    const points: number[] = [];
    corners.forEach((corner, index) => {
      const next = corners[(index + 1) % corners.length];
      points.push(0, 0, -0.5, ...corner, ...corner, ...next);
    });
    const frustum = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.5, depthTest: false, toneMapped: false }),
    );
    frustum.renderOrder = 998;
    frustum.raycast = () => {};
    group.add(frustum);
  } else {
    group.add(iconMesh(iconGeometry.diamond, iconMaterial(color), 999));
  }
  return group;
}

export function createPathLine(): THREE.Line {
  const line = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0x7cc0ff, transparent: true, opacity: 0.6, depthTest: false, toneMapped: false }),
  );
  line.renderOrder = 997;
  line.frustumCulled = false;
  line.matrixAutoUpdate = false;
  line.raycast = () => {};
  return line;
}

const TRAIL_COLOR = 0xffb547;

/** The line and dots that show where an animated object goes over the whole timeline, and where its keys sit. */
export function createTrail(): { line: THREE.Line; keys: THREE.Points } {
  const line = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: TRAIL_COLOR, transparent: true, opacity: 0.85, depthTest: false, toneMapped: false }),
  );
  const keys = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({ color: TRAIL_COLOR, size: 7, sizeAttenuation: false, transparent: true, depthTest: false, toneMapped: false }),
  );
  for (const part of [line, keys]) {
    part.renderOrder = 998;
    part.frustumCulled = false;
    part.matrixAutoUpdate = false;
    part.raycast = () => {};
    part.visible = false;
  }
  return { line, keys };
}

// ---------------------------------------------------------------- ground grid

const GRID_VERTEX = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const GRID_FRAGMENT = /* glsl */ `
  uniform vec3 uCellColor;
  uniform vec3 uSectionColor;
  uniform vec3 uAxisXColor;
  uniform vec3 uAxisZColor;
  uniform vec3 uCenter;
  uniform float uCell;
  uniform float uFadeNear;
  uniform float uFadeFar;
  varying vec3 vWorld;

  float lines(vec2 point, float size, float width) {
    vec2 scaled = point / size;
    vec2 perPixel = fwidth(scaled);
    vec2 edge = abs(fract(scaled - 0.5) - 0.5) / perPixel;
    float line = 1.0 - min(min(edge.x, edge.y) / width, 1.0);
    // Cells only a few pixels wide would merge into a solid sheet near the horizon: fade them out instead.
    return line * (1.0 - smoothstep(0.1, 0.4, max(perPixel.x, perPixel.y)));
  }

  void main() {
    vec2 point = vWorld.xz;
    float cell = lines(point, uCell, 1.0);
    float section = lines(point, uCell * 10.0, 1.4);
    vec2 pixel = fwidth(point);
    float axisX = 1.0 - min(abs(point.y) / (pixel.y * 1.6), 1.0);
    float axisZ = 1.0 - min(abs(point.x) / (pixel.x * 1.6), 1.0);
    float fade = 1.0 - smoothstep(uFadeNear, uFadeFar, distance(point, uCenter.xz));
    vec3 color = mix(uCellColor, uSectionColor, section);
    float alpha = max(cell * 0.5, section * 0.85);
    color = mix(color, uAxisXColor, axisX);
    alpha = max(alpha, axisX * 0.9);
    color = mix(color, uAxisZColor, axisZ);
    alpha = max(alpha, axisZ * 0.9);
    alpha *= fade * 0.48;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(color, alpha);
  }
`;

export interface Grid {
  mesh: THREE.Mesh;
  /** Re-centres the grid and picks a cell size that suits how far the viewer is. */
  update(center: THREE.Vector3, viewDistance: number): void;
}

export function createGrid(): Grid {
  const material = new THREE.ShaderMaterial({
    vertexShader: GRID_VERTEX,
    fragmentShader: GRID_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 8,
    uniforms: {
      uCellColor: { value: new THREE.Color(0x2e333c) },
      uSectionColor: { value: new THREE.Color(0x454c58) },
      uAxisXColor: { value: new THREE.Color(0xa64a44) },
      uAxisZColor: { value: new THREE.Color(0x4166ad) },
      uCenter: { value: new THREE.Vector3() },
      uCell: { value: 10 },
      uFadeNear: { value: 100 },
      uFadeFar: { value: 400 },
    },
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  mesh.raycast = () => {};
  return {
    mesh,
    update(center, viewDistance) {
      const distance = Math.max(viewDistance, 0.5);
      // Cells follow a 1-2-5 ladder so there are always about fifteen of them between the viewer and the target.
      const raw = distance / 15;
      const decade = 10 ** Math.floor(Math.log10(raw));
      const step = raw / decade;
      const cell = (step < 1.5 ? 1 : step < 3.5 ? 2 : step < 7.5 ? 5 : 10) * decade;
      material.uniforms.uCell.value = cell;
      material.uniforms.uCenter.value.set(center.x, 0, center.z);
      material.uniforms.uFadeNear.value = distance * 0.6;
      material.uniforms.uFadeFar.value = distance * 2.4;
      mesh.position.set(center.x, 0, center.z);
      mesh.scale.setScalar(distance * 20);
    },
  };
}

/** The rectangle a shot occupies inside a viewport: as large as fits, with a margin all round. */
export function frameRect(width: number, height: number, aspect: number, margin = 0.1): { x: number; y: number; w: number; h: number } {
  const h = Math.max(1, Math.min(height * (1 - 2 * margin), (width * (1 - 2 * margin)) / aspect));
  const w = h * aspect;
  return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}
