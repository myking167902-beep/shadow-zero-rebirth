// SHADOW ZERO: REBIRTH - asset loading and city world builder
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { mulberry32, clamp } from './core.js';

export const ROAD_NODES = [-100, -60, -20, 20, 60, 100];
export const CITY_HALF = 110;

const BASE = './assets/models/';
const MODEL_LIST = {
  'city-kit-commercial': ['building-a', 'building-b', 'building-c', 'building-d', 'building-e', 'building-f', 'building-g', 'building-h',
    'building-i', 'building-j', 'building-k', 'building-l', 'building-m', 'building-n',
    'building-skyscraper-a', 'building-skyscraper-b', 'building-skyscraper-c', 'building-skyscraper-d', 'building-skyscraper-e',
    'low-detail-building-wide-a', 'low-detail-building-wide-b', 'low-detail-building-a', 'low-detail-building-b', 'low-detail-building-c',
    'low-detail-building-d', 'low-detail-building-e', 'low-detail-building-f', 'low-detail-building-g', 'low-detail-building-h',
    'detail-awning', 'detail-awning-wide', 'detail-parasol-a'],
  'city-kit-roads': ['road-straight', 'road-bend', 'road-crossroad', 'road-intersection', 'road-square', 'road-crossing', 'road-curve',
    'road-side', 'road-straight-half', 'road-crossroad-line', 'road-driveway-single', 'light-square', 'light-curved', 'traffic-light',
    'dumpster', 'road-sign-street', 'road-sign-stop', 'construction-cone'],
  'city-kit-suburban': ['building-type-a', 'building-type-b', 'building-type-d', 'building-type-f', 'building-type-h', 'building-type-j',
    'building-type-l', 'building-type-n', 'building-type-p', 'building-type-r', 'building-type-t'],
  'nature-kit': ['tree-pinetallb-detailed', 'tree-pinerounda', 'tree-pineroundd', 'tree-simple', 'tree-tall', 'tree-small',
    'cliff-rock', 'cliff-large-rock', 'rock-largea', 'rock-largeb', 'rock-largec', 'rock-smalla', 'rock-smallb', 'plant-bushlarge', 'grass-large'],
  'car-kit': ['sedan', 'sedan-sports', 'suv', 'taxi', 'police', 'van', 'truck', 'ambulance', 'firetruck', 'race'],
  'blaster-kit': ['blaster-a', 'blaster-f', 'blaster-p', 'blaster-r', 'crate-medium', 'crate-small', 'bullet-foam-tip'],
  'animated-characters-survivors': ['survivor-male-b', 'survivor-female-a', 'zombie-a', 'zombie-c'],
  'animated-characters-protagonists': ['criminal-masculine', 'adventurer'],
};

export function loadAll(onProgress) {
  const assets = { models: {}, tex: {}, sky: null };
  const jobs = [];
  for (const pack of Object.keys(MODEL_LIST)) {
    for (const name of MODEL_LIST[pack]) jobs.push({ kind: 'glb', key: name, url: BASE + pack + '/' + name + '.glb' });
  }
  jobs.push({ kind: 'tex', key: 'asphalt', url: './assets/textures/asphalt_02.jpg' });
  jobs.push({ kind: 'tex', key: 'grass', url: './assets/textures/aerial_grass_rock.jpg' });
  jobs.push({ kind: 'tex', key: 'rock', url: './assets/textures/aerial_rocks_02.jpg' });
  jobs.push({ kind: 'sky', key: 'sky', url: './assets/sky/evening_road_1k.hdr' });

  let done = 0; const total = jobs.length;
  let finish; const finished = new Promise((r) => { finish = r; });
  const tick = () => { done++; if (onProgress) onProgress(done / total); if (done >= total) setTimeout(() => finish(assets), 0); };
  {
    const gltfLoader = new GLTFLoader();
    const texLoader = new THREE.TextureLoader();
    const hdrLoader = new RGBELoader();
    for (const j of jobs) {
      if (j.kind === 'glb') {
        gltfLoader.load(j.url, (g) => { assets.models[j.key] = g; tick(); }, undefined, (e) => { console.warn('model fail', j.url); tick(); });
      } else if (j.kind === 'tex') {
        texLoader.load(j.url, (t) => {
          t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
          assets.tex[j.key] = t; tick();
        }, undefined, (e) => { console.warn('tex fail', j.url); tick(); });
      } else {
        hdrLoader.load(j.url, (t) => { t.mapping = THREE.EquirectangularReflectionMapping; assets.sky = t; tick(); }, undefined, (e) => { console.warn('sky fail', j.url); tick(); });
      }
    }
  }
  return finished;
}

export function terrainHeight(x, z) {
  const r = Math.hypot(x, z);
  if (r <= 132) return 0;
  const t = clamp((r - 132) / 300, 0, 1.15);
  const s = t * t;
  const n = Math.sin(x * 0.021 + 1.3) * Math.cos(z * 0.018 - 0.7) + 0.5 * Math.sin(x * 0.047 + z * 0.031) + 0.28 * Math.sin(x * 0.11 - z * 0.07);
  return s * (16 + 52 * Math.max(0, n) * 0.9 + 26 * Math.abs(n));
}

function firstMesh(gltf) {
  let geo = null, mat = null;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => { if (o.isMesh && !geo) { geo = o.geometry.clone(); geo.applyMatrix4(o.matrixWorld); mat = o.material; } });
  return { geo, mat };
}

function prepModel(gltf, scale, opts = {}) {
  const g = new THREE.Group();
  const model = gltf.scene.clone(true);
  model.scale.setScalar(scale);
  model.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = opts.shadow !== false;
      o.receiveShadow = true;
      o.frustumCulled = true;
    }
  });
  g.add(model);
  return g;
}

export function buildWorld(scene, assets) {
  const rng = mulberry32(20261220);
  const colliders = [];
  const buildings = [];
  const parks = [];
  const trees = [];
  const world = { colliders, staticCars: [], trafficRoutes: [], buildings, parks, trees };

  // ---------------- terrain + ground ----------------
  const terrainGeo = new THREE.PlaneGeometry(1500, 1500, 110, 110);
  terrainGeo.rotateX(-Math.PI / 2);
  const pos = terrainGeo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = terrainHeight(x, z);
    pos.setY(i, h - 0.06);
    const t = clamp(h / 55, 0, 1);
    col[i * 3] = 0.66 - 0.12 * t; col[i * 3 + 1] = 0.7 - 0.16 * t; col[i * 3 + 2] = 0.55 - 0.02 * t;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  terrainGeo.computeVertexNormals();
  const grassTex = assets.tex.grass.clone(); grassTex.needsUpdate = true; grassTex.repeat.set(46, 46);
  const terrainMat = new THREE.MeshStandardMaterial({ map: grassTex, vertexColors: true, roughness: 1, metalness: 0 });
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.receiveShadow = true;
  scene.add(terrain);

  // city base slab
  const baseTex = assets.tex.asphalt.clone(); baseTex.needsUpdate = true; baseTex.repeat.set(26, 26);
  const baseMat = new THREE.MeshStandardMaterial({ map: baseTex, color: 0x9a948c, roughness: 0.95, metalness: 0 });
  const base = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), baseMat);
  base.rotation.x = -Math.PI / 2; base.position.y = 0.0; base.receiveShadow = true;
  scene.add(base);

  // ---------------- roads (instanced tiles) ----------------
  const tileSize = 10;
  const straight = firstMesh(assets.models['road-straight']);
  const cross = firstMesh(assets.models['road-crossroad']);
  const matsStraight = []; const matsCross = [];
  const q = new THREE.Quaternion(); const pv = new THREE.Vector3(); const sv = new THREE.Vector3(tileSize, tileSize, tileSize);
  // road-straight runs along X in the kit; for vertical roads rotate 90 degrees
  for (const n of ROAD_NODES) {
    for (let k = -11; k < 11; k++) {
      const c = k * tileSize + tileSize / 2;
      const isNode = ROAD_NODES.includes(c);
      // vertical road (along Z) at x = n, tile center z = c
      if (isNode) { matsCross.push(new THREE.Matrix4().compose(new THREE.Vector3(n, 0.03, c), new THREE.Quaternion(), sv)); }
      else { matsStraight.push(new THREE.Matrix4().compose(new THREE.Vector3(n, 0.03, c), q.setFromEuler(new THREE.Euler(0, Math.PI / 2, 0)), sv)); }
      // horizontal road (along X) at z = n, tile center x = c
      if (!isNode) { matsStraight.push(new THREE.Matrix4().compose(new THREE.Vector3(c, 0.03, n), new THREE.Quaternion(), sv)); }
    }
  }
  const mStraightMat = straight.mat.clone(); mStraightMat.roughness = 0.92; mStraightMat.metalness = 0; mStraightMat.color.setHex(0x8a8a8a);
  const iS = new THREE.InstancedMesh(straight.geo, mStraightMat, matsStraight.length);
  matsStraight.forEach((m, i) => iS.setMatrixAt(i, m));
  iS.receiveShadow = true; iS.instanceMatrix.needsUpdate = true; scene.add(iS);
  const mCrossMat = cross.mat.clone(); mCrossMat.roughness = 0.92; mCrossMat.metalness = 0; mCrossMat.color.setHex(0x8a8a8a);
  const iC = new THREE.InstancedMesh(cross.geo, mCrossMat, matsCross.length);
  matsCross.forEach((m, i) => iC.setMatrixAt(i, m));
  iC.receiveShadow = true; iC.instanceMatrix.needsUpdate = true; scene.add(iC);

  // ---------------- lamps (instanced) ----------------
  const lampData = firstMesh(assets.models['light-curved']);
  const lampMats = [];
  const rl = mulberry32(77);
  for (const x of ROAD_NODES) for (const z of ROAD_NODES) {
    const corner = [[5.6, 5.6], [-5.6, 5.6], [5.6, -5.6], [-5.6, -5.6]][Math.floor(rl() * 4)];
    const rot = Math.floor(rl() * 4) * Math.PI / 2;
    lampMats.push(new THREE.Matrix4().compose(new THREE.Vector3(x + corner[0], 0.05, z + corner[1]), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rot, 0)), new THREE.Vector3(10, 10, 10)));
  }
  const lampMat = lampData.mat.clone(); lampMat.roughness = 0.6; lampMat.metalness = 0.4;
  const iL = new THREE.InstancedMesh(lampData.geo, lampMat, lampMats.length);
  lampMats.forEach((m, i) => iL.setMatrixAt(i, m));
  iL.castShadow = true; scene.add(iL);

  // ---------------- city blocks ----------------
  const blockCenters = [-80, -40, 0, 40, 80];
  const parkSet = new Set(['0,0', '4,0', '2,2', '0,4', '4,4']);
  const safeBlock = '3,4';
  const commercial = ['building-a', 'building-b', 'building-c', 'building-d', 'building-e', 'building-f', 'building-g', 'building-h', 'building-i', 'building-j', 'building-k', 'building-l', 'building-m', 'building-n'];
  const skyscrapers = ['building-skyscraper-a', 'building-skyscraper-b', 'building-skyscraper-c', 'building-skyscraper-d', 'building-skyscraper-e'];
  const lowDetail = ['low-detail-building-wide-a', 'low-detail-building-wide-b', 'low-detail-building-a', 'low-detail-building-b', 'low-detail-building-c', 'low-detail-building-d', 'low-detail-building-e', 'low-detail-building-f', 'low-detail-building-g', 'low-detail-building-h'];
  const suburban = ['building-type-a', 'building-type-b', 'building-type-d', 'building-type-f', 'building-type-h', 'building-type-j', 'building-type-l', 'building-type-n', 'building-type-p', 'building-type-r', 'building-type-t'];
  const treeNames = ['tree-pinetallb-detailed', 'tree-pinerounda', 'tree-pineroundd', 'tree-simple', 'tree-tall', 'tree-small'];
  const rockNames = ['rock-largea', 'rock-largeb', 'rock-largec', 'rock-smalla', 'rock-smallb'];

  function addStatic(name, x, z, yaw, scale, opts = {}) {
    const gltf = assets.models[name];
    if (!gltf) return null;
    const obj = prepModel(gltf, scale, opts);
    obj.position.set(x, opts.y || 0, z);
    obj.rotation.y = yaw;
    obj.updateMatrixWorld(true);
    scene.add(obj);
    if (opts.collide !== false) {
      const box = new THREE.Box3().setFromObject(obj);
      colliders.push({ x1: box.min.x, x2: box.max.x, z1: box.min.z, z2: box.max.z });
      if (opts.track) buildings.push({ x1: box.min.x, x2: box.max.x, z1: box.min.z, z2: box.max.z, h: box.max.y });
    }
    if (opts.tree) trees.push({ x, z, s: scale, y: opts.y || 0 });
    return obj;
  }

  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
    const key = i + ',' + j;
    const bx = blockCenters[i], bz = blockCenters[j];
    if (parkSet.has(key)) {
      parks.push({ x1: bx - 15, x2: bx + 15, z1: bz - 15, z2: bz + 15 });
      for (let t = 0; t < 13; t++) {
        const tx = bx + (rng() * 26 - 13), tz = bz + (rng() * 26 - 13);
        addStatic(treeNames[Math.floor(rng() * treeNames.length)], tx, tz, rng() * 6.28, 4.6 + rng() * 2.6, { collide: false, tree: true });
      }
      for (let t = 0; t < 5; t++) addStatic(rockNames[Math.floor(rng() * rockNames.length)], bx + (rng() * 24 - 12), bz + (rng() * 24 - 12), rng() * 6.28, 3.4 + rng() * 2.2, { collide: false, shadow: false });
      for (let t = 0; t < 8; t++) addStatic(rng() < 0.5 ? 'plant-bushlarge' : 'grass-large', bx + (rng() * 28 - 14), bz + (rng() * 28 - 14), rng() * 6.28, 4 + rng() * 3, { collide: false, shadow: false });
      continue;
    }
    if (key === safeBlock) {
      // safehouse yard: two suburban houses, open yard toward south
      addStatic('building-type-f', bx - 7, bz - 8, 0, 6.2, { track: true });
      addStatic('building-type-j', bx + 8.5, bz - 7.5, Math.PI, 5.8, { track: true });
      addStatic('building-type-l', bx + 0.5, bz - 11.5, 0, 4.6, { track: true });
      addStatic('tree-tall', bx - 12.5, bz + 8, rng() * 6, 5.2, { collide: false, tree: true });
      addStatic('tree-simple', bx + 12.5, bz + 6, rng() * 6, 4.8, { collide: false, tree: true });
      continue;
    }
    const outer = i === 0 || i === 4 || j === 0 || j === 4;
    const quad = [[-7.9, -7.9], [7.9, -7.9], [-7.9, 7.9], [7.9, 7.9]];
    for (let k = 0; k < 4; k++) {
      const ox = quad[k][0] + (rng() * 1.4 - 0.7), oz = quad[k][1] + (rng() * 1.4 - 0.7);
      let name, scale;
      const r = rng();
      if (outer) {
        if (r < 0.55) { name = skyscrapers[Math.floor(rng() * skyscrapers.length)]; scale = 6.0 + rng() * 1.6; }
        else if (r < 0.85) { name = commercial[Math.floor(rng() * commercial.length)]; scale = 4.9 + rng() * 0.8; }
        else { name = lowDetail[Math.floor(rng() * lowDetail.length)]; scale = 5.0 + rng() * 0.6; }
      } else {
        if (r < 0.25) { name = skyscrapers[Math.floor(rng() * skyscrapers.length)]; scale = 5.6 + rng() * 1.4; }
        else if (r < 0.8) { name = commercial[Math.floor(rng() * commercial.length)]; scale = 4.7 + rng() * 0.8; }
        else { name = lowDetail[Math.floor(rng() * lowDetail.length)]; scale = 4.8 + rng() * 0.6; }
      }
      const yaw = Math.floor(rng() * 4) * Math.PI / 2;
      addStatic(name, bx + ox, bz + oz, yaw, scale, { track: true });
    }
  }

  // ---------------- hill trees + rocks ----------------
  const hillRng = mulberry32(9911);
  for (let t = 0; t < 90; t++) {
    const ang = hillRng() * 6.283;
    const r = 140 + hillRng() * 150;
    const x = Math.cos(ang) * r, z = Math.sin(ang) * r;
    const h = terrainHeight(x, z);
    const name = treeNames[Math.floor(hillRng() * treeNames.length)];
    const obj = addStatic(name, x, z, hillRng() * 6.28, 5.5 + hillRng() * 4.5, { collide: false, shadow: false, y: h - 0.4, tree: true });
  }
  for (let t = 0; t < 40; t++) {
    const ang = hillRng() * 6.283;
    const r = 138 + hillRng() * 130;
    const x = Math.cos(ang) * r, z = Math.sin(ang) * r;
    const h = terrainHeight(x, z);
    addStatic(rockNames[Math.floor(hillRng() * rockNames.length)], x, z, hillRng() * 6.28, 6 + hillRng() * 8, { collide: false, shadow: false, y: h - 0.6 });
  }

  // ---------------- parked (driveable) cars ----------------
  world.staticCars = [
    { name: 'sedan-sports', x: 58, z: 96, yaw: 0, label: 'Supercar' },
    { name: 'sedan', x: 46, z: 104, yaw: Math.PI / 2, label: 'Sedan' },
    { name: 'police', x: -60, z: 96, yaw: 0, label: 'Police Car' },
    { name: 'taxi', x: 96, z: 44, yaw: 0, label: 'Taxi' },
    { name: 'suv', x: -24, z: -96, yaw: Math.PI / 2, label: 'SUV' },
    { name: 'van', x: -8, z: 96, yaw: Math.PI / 2, label: 'Van' },
    { name: 'race', x: -96, z: -44, yaw: Math.PI, label: 'Race Car' },
    { name: 'ambulance', x: 64, z: -104, yaw: Math.PI / 2, label: 'Ambulance' },
    { name: 'firetruck', x: -64, z: 104, yaw: Math.PI / 2, label: 'Fire Truck' },
    { name: 'truck', x: 104, z: -64, yaw: 0, label: 'Truck' },
  ];

  // ---------------- traffic routes ----------------
  world.trafficRoutes = [
    { pts: [[100, -100], [100, 100], [-100, 100], [-100, -100]], speed: 9, cars: ['taxi', 'sedan'], start: [0, 0.5] },
    { pts: [[60, -60], [60, 60], [-60, 60], [-60, -60]], speed: 8, cars: ['suv', 'police'], start: [0.15, 0.65] },
    { pts: [[20, -20], [20, 20], [-20, 20], [-20, -20]], speed: 7, cars: ['van', 'sedan'], start: [0.3, 0.8] },
  ];

  world.spawn = { x: 40, z: 102, yaw: Math.PI };
  world.safehouse = { x: 40, z: 80 };
  world.mara = { x: 40, z: 91, yaw: 0 };
  world.supercarPos = { x: 58, z: 96 };
  return world;
}
