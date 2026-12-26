import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { geometryFor } from './parts.ts';
import type { SceneDocument, SceneNode } from '../protocol/types.ts';

// The bundled blockout has a known neutral palette. Keep the source materials
// intact for save/undo and never recolour a user's paint or a different model.
export function isHarbor(doc: SceneDocument) {
  const town = doc.nodes.find(n => n.id === 'town');
  return town?.type === 'group' && ['terrain','lighthouse','houses'].every(id => town.children.some(n => n.id === id));
}

type Pattern = 'wall' | 'roof' | 'tower' | 'deck';
function surface(pattern: Pattern) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const c = canvas.getContext('2d')!;
  function rect(color: string, x: number, y: number, w: number, h: number) {
    c.fillStyle = color;
    c.fillRect(x,y,w,h);
  }
  rect('#ffffff',0,0,256,256);
  if (pattern === 'wall') {
    rect('#c2b8a9',0,0,256,10);
    rect('#91877d',0,238,256,18);
    for (const x of [29,109,189]) for (const y of [36,148]) {
      rect('#957968',x-6,y-6,50,68);
      rect('#fff5d9',x-4,y-4,46,64);
      rect('#30444d',x,y,38,56);
      rect('#648591',x+3,y+5,31,16);
      rect('#f7efdd',x+17,y,4,56);
      rect('#f7efdd',x,y+21,38,4);
      rect('#ac917e',x-9,y+59,56,6);
    }
  } else if (pattern === 'tower') {
    for (const y of [0,94,205]) rect('#bd3524',0,y,256,32);
    for (let x=0;x<256;x+=64) rect('#223444',x,57,7,12);
  } else {
    const step = pattern === 'roof' ? 14 : 6;
    for (let y=0;y<256;y+=step) {
      rect('#908782',0,y,256,2);
      for (let x=(y/step%2)*8;x<256;x+=pattern==='roof'?12:88) rect('#beb7aa',x,y,1,step);
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  if (pattern==='roof') {
    map.wrapS=map.wrapT=THREE.RepeatWrapping;
    map.repeat.set(.24,.24);
  }
  map.anisotropy = 4;
  return map;
}

const palette: Record<string,string[]> = {
  '7d8892':['#197485'], 'b4b6b2':['#86985b'], 'cecfcb':['#cfba9e'],
  'a3a6a5':['#827869','#999181','#69645d'], 'c8c9c5':['#ebc698','#efaa79','#e6dcc2'],
  'e7e7e4':['#fff6e6'], '565c62':['#263944'], '9ba1a6':['#d3913a'],
  '8a9096':['#99402c','#b85130','#804034'], 'b2ada5':['#905f40'],
  'dadbd7':['#fff5db','#e8dfc8','#b5d3d1'], 'adb2b2':['#485c66','#517478','#c16639'],
  'a9b0ab':['#345f37','#487c46','#284e3c','#67853c'], '6c7278':['#324658','#973e31','#e0ac55'],
};

function gallery() {
  const parts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(2.7,2.55,.4,48).translate(0,.2,0)];
  for (const y of [.8,1.26]) parts.push(new THREE.TorusGeometry(2.55,.045,6,48).rotateX(Math.PI/2).translate(0,y,0));
  for(let i=0;i<24;i++) {
    const angle = i*Math.PI/12;
    parts.push(new THREE.CylinderGeometry(.035,.035,.9,6).translate(2.55*Math.cos(angle),.82,2.55*Math.sin(angle)));
    if (i%2===0) parts.push(new THREE.CylinderGeometry(.063,.063,2.2,6).translate(1.31*Math.cos(angle),1.5,1.31*Math.sin(angle)));
  }
  const geometry=mergeGeometries(parts);
  parts.forEach(part=>part.dispose());
  return geometry;
}

export class HarborLook {
  private rail: THREE.BufferGeometry | null = null;
  private maps = new Map<Pattern,THREE.CanvasTexture>();
  private finishes = new Map<string,THREE.MeshStandardMaterial>();

  apply(def: SceneNode, object: THREE.Object3D) {
    if (def.type==='light' && object instanceof THREE.DirectionalLight) {
      const key = def.id === 'light-sun';
      const defaults = key ? 1.8 : def.id==='light-sky' ? 0.55 : def.id==='light-bounce' ? 0.3 : null;
      if (defaults !== null && object.color.getHex()===0xffffff && object.intensity===defaults && def.light.castShadow===undefined) {
        object.color.set(key ? '#ffe0b5' : '#aacfff');
        object.intensity = key ? 3.2 : defaults * 0.6;
        object.castShadow = key;
      }
      return;
    }
    if (def.type!=='mesh' || !(object instanceof THREE.Mesh)) return;
    const m = object.material;
    if (!(m instanceof THREE.MeshStandardMaterial) || m.map || m.roughness!==1 || m.metalness || m.opacity!==1) return;
    if (def.id.startsWith('lighthouse-') && def.shape && (def.shape.kind==='cylinder'||def.shape.kind==='cone')) {
      if (def.id==='lighthouse-gallery' && def.shape.radius===2.7 && def.shape.height===.4) {
        object.geometry = this.rail ??= gallery();
      } else object.geometry=geometryFor({...def.shape,sides:48});
    }
    const original = m.color.getHexString();
    const choices = palette[original];
    if (!choices) return;
    const index = Number(def.id.match(/-(\d+)$/)?.[1] ?? 1);
    const tower = def.id === 'lighthouse-tower';
    const pattern = tower ? 'tower' : def.name==='墙体' ? 'wall' : def.name==='屋顶' ? 'roof'
      : /^pier-(deck|head)$/.test(def.id) ? 'deck' : undefined;
    const color = def.id==='lighthouse-roof' ? '#b63020' : choices[index % choices.length];
    const key = [color,pattern,def.id==='lighthouse-lantern'].join('/');
    let finish = this.finishes.get(key);
    if (!finish) {
      finish = m.clone();
      finish.color.set(color);
      finish.roughness = original==='7d8892' ? 0.32 : original==='565c62' ? 0.4 : 0.78;
      if (original==='565c62') finish.metalness=0.55;
      if (def.id==='lighthouse-lantern') finish.emissive.set('#ffb54a').multiplyScalar(1.6);
      if (pattern) {
        if (!this.maps.has(pattern)) this.maps.set(pattern, surface(pattern));
        finish.map=this.maps.get(pattern)!;
        finish.bumpMap=finish.map;
        finish.bumpScale=pattern==='wall'?0.09:0.035;
      }
      this.finishes.set(key,finish);
    }
    object.material=finish;
  }
  dispose() {
    this.rail?.dispose();
    this.maps.forEach(map=>map.dispose());
    this.finishes.forEach(m=>m.dispose());
    this.maps.clear();
    this.finishes.clear();
  }
}

// Distant coastline only. No hit targets, extra lights, changes to framing or
// enlargement of the shadow frustum. The same sky is seen by all shot cameras.
export function coastSky() {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1,32,16),new THREE.ShaderMaterial({
    side:THREE.BackSide, depthWrite:false,
    vertexShader:`
      varying vec3 dir;
      void main() {
        dir=position;
        vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position=p.xyww;
      }`,
    fragmentShader:`
      varying vec3 dir;
      void main(){
        vec3 d=normalize(dir);
        float x=atan(d.z,d.x);
        float h=d.y;
        vec3 haze=vec3(1.2,1.03,.81);
        vec3 sky=mix(haze,vec3(.12,.38,.74),smoothstep(-.03,.30,h));
        float hill=.045+.025*sin(6.*x)+.013*sin(15.*x)+.005*sin(47.*x)+.002*sin(113.*x);
        float ridge=.027+.015*sin(9.*x+1.)+.006*cos(29.*x)+.002*sin(83.*x);
        sky=mix(sky,vec3(.39,.54,.6),1.-smoothstep(hill,hill+.003,h));
        sky=mix(sky,vec3(.19,.35,.4),1.-smoothstep(ridge,ridge+.002,h));
        vec3 water=mix(vec3(.012,.136,.18),vec3(.47,.67,.76),exp(min(0.,h)*7.));
        gl_FragColor=vec4(mix(water,sky,smoothstep(-.004,.001,h)),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }));
  sky.frustumCulled=false;
  sky.renderOrder=2;
  return sky;
}

// Stretch only the outer rows, keeping each central wave at full resolution.
// Detached from the editable root so it cannot alter selection or framing.
export function offshoreGeometry() {
  const geometry = new THREE.PlaneGeometry(1,1,192,176).rotateX(-Math.PI/2);
  const p=geometry.getAttribute('position');
  function shore(t:number, width:number) {
    const edge = Math.max(0,Math.abs(t)-width);
    return t + Math.sign(t)*edge*edge*0.28;
  }
  for(let i=0;i<p.count;i++) p.setXYZ(i,shore(p.getX(i)*384,80),0,shore(p.getZ(i)*352,60));
  return geometry;
}

// A seeded scenic surround for the sample, outside the editable footprint.
// Instance rocks and foliage instead of hundreds of extra scene nodes.
function fir() {
  const parts = [new THREE.CylinderGeometry(.07,.11,1,6).translate(0,-.5,0)];
  for(let i=0;i<4;i++){
    const tier=new THREE.ConeGeometry(.86-.14*i,1.06-i*.07,9);
    const pos=tier.getAttribute('position');
    for(let j=0;j<pos.count;j++) {
      const x=pos.getX(j),z=pos.getZ(j);
      pos.setY(j,pos.getY(j)+.1*Math.sin(x*12+z*8));
    }
    tier.rotateY(i*1.9).translate(0,i*.41,0);
    parts.push(tier);
  }
  const tree=mergeGeometries(parts);
  parts.forEach(part=>part.dispose());
  return tree;
}

export class CoastLandscape {
  readonly group = new THREE.Group();
  private readonly hillside = new THREE.Mesh(new THREE.PlaneGeometry(352,212,176,106).rotateX(-Math.PI/2),
    new THREE.MeshStandardMaterial({vertexColors:true,roughness:1}));
  private readonly groves = new THREE.InstancedMesh(fir(),
    new THREE.MeshStandardMaterial({roughness:1}),1400);
  private readonly rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1),
    new THREE.MeshStandardMaterial({roughness:.94}),440);

  constructor() {
    let seed=4721;
    const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
    const {sin,cos,abs}=Math;
    function height(x:number,z:number) {
      const shore=abs(x) < 72 && z > -52 ? -2 : 0;
      const rise=THREE.MathUtils.smoothstep(Math.max(-z-48,abs(x)-66),0,44);
      const edge=THREE.MathUtils.smoothstep(abs(x)+.35*z+8*sin(.17*z),84,145);
      const front=THREE.MathUtils.smoothstep(z+7*cos(.12*x),-27,12);
      const ridges=14+6*sin(.072*x+.055*z)+4*cos(.14*z)+3*cos(.18*x-.10*z)+1.4*sin(.43*x)*cos(.36*z);
      return -.12+shore + rise*ridges*(1-front) - edge*32 - front*6 - 33*THREE.MathUtils.smoothstep(-z,133,178);
    }
    const geo=this.hillside.geometry;
    geo.translate(0,0,-80);
    const p=geo.getAttribute('position');
    const colors=[];
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),z=p.getZ(i), y=height(x,z);
      p.setY(i,y);
      const tint=new THREE.Color(y>14?'#667859':y<-.3?'#ac9678':'#778743').multiplyScalar(.77+random()*.36);
      colors.push(tint.r,tint.g,tint.b);
    }
    geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    geo.computeVertexNormals();
    const item=new THREE.Object3D();
    let n=0;
    for(let i=0;i<4500 && n<this.groves.count;i++){
      const x=300*random()-150,z= -158+164*random(),y=height(x,z);
      if(y<.15 || (abs(x)<76 && z>-55)) continue;
      const r=.9+1.75*random();
      item.position.set(x,y+.77*r,z);
      item.scale.set(r,r*(.83+.42*random()),r);
      item.rotation.y=random()*6;
      item.updateMatrix();
      this.groves.setMatrixAt(n,item.matrix);
      this.groves.setColorAt(n++,new THREE.Color().setHSL(.212+random()*.145,.28+random()*.24,.055+random()*.105));
    }
    this.groves.count=n;
    for(let i=0;i<this.rocks.count;i++){
      const side=i%2===0?-1:1;
      const along=i<260;
      const x=along ? side*(75+random()*5) : side*(46+random()*30);
      const z=along ? 5-random()*56 : 6+random()*1.9;
      const r=.35+random()*(along?2.2:1.05);
      item.position.set(x,-.51,z);
      item.rotation.set(random(),random()*6,random());
      item.scale.set(r, .6*r, r*.85);
      item.updateMatrix();
      this.rocks.setMatrixAt(i,item.matrix);
      this.rocks.setColorAt(i,new THREE.Color('#887861').multiplyScalar(.6+.74*random()));
    }
    for(const obj of [this.hillside,this.groves,this.rocks]){
      obj.receiveShadow=true;
      obj.castShadow=true;
      this.group.add(obj);
    }
  }

  dispose(){
    this.group.removeFromParent();
    this.groves.dispose();
    this.rocks.dispose();
    for(const obj of [this.hillside,this.groves,this.rocks]){
      obj.geometry.dispose();
      obj.material.dispose();
    }
  }
}
