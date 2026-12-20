// SHADOW ZERO: REBIRTH - main game loop, missions, UI
import * as THREE from 'three';
import { clamp, angleDiff, TAU, GameAudio, Input, readSave, writeSave, clearSave, readSettings, writeSettings } from './core.js';
import { loadAll, buildWorld, ROAD_NODES } from './world.js';
import { Char, Enemy, Vehicle, resolveCollisions } from './actors.js';

const $ = (id) => document.getElementById(id);
const audio = new GameAudio();
let settings = readSettings();

// ------------------------------ renderer / scene ------------------------------
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, settings.quality === 'low' ? 1.25 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.82;
renderer.shadowMap.enabled = settings.quality !== 'low';
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 1800);
camera.position.set(0, 80, 160); camera.lookAt(0, 10, 0);

const sun = new THREE.DirectionalLight(0xffb27a, 2.1);
sun.position.set(55, 85, 40);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -75; sun.shadow.camera.right = 75; sun.shadow.camera.top = 75; sun.shadow.camera.bottom = -75;
sun.shadow.camera.near = 10; sun.shadow.camera.far = 280;
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
scene.add(sun); scene.add(sun.target);
const hemi = new THREE.HemisphereLight(0x9fb0e6, 0x3a2c22, 0.32);
scene.add(hemi);
scene.fog = new THREE.Fog(0x6a5966, 120, 560);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ------------------------------ game state ------------------------------
let assets = null, world = null;
const G = {
  mode: 'loading', missionIndex: 0, mission: null, missionDone: false, completedAll: false,
  money: 0, kills: 0, shots: 0, hits: 0, time: 0,
  enemies: [], crates: [], markers: [], vehicles: [], traffic: [], tracers: [], fx: [],
  cratesDone: 0, crateTotal: 0, talkReady: false, timerOn: false, timeLeft: 0, cpIndex: 0,
  boss: null, missionMarker: null, dyn: new THREE.Group(),
};
scene.add(G.dyn);
let camYaw = Math.PI, camPitch = 0.31;
const camTarget = new THREE.Vector3();
const camPos = new THREE.Vector3();
let mouseFire = false;
let maraChar = null;

const player = {
  char: null, x: 40, z: 102, y: 0, yaw: Math.PI, vy: 0, onGround: true,
  hp: 100, maxHp: 100, ammo: 30, mag: 30, reloadT: 0, shootCd: 0, attackT: 0, regenT: 10,
  inCar: null, dead: false, respawnT: 0,
};

// ------------------------------ helpers ------------------------------
const mm = $('minimap'); const mmCtx = mm.getContext('2d');
let mmFrame = 0, fpsAcc = 0, fpsFrames = 0, fpsVal = 60, lastT = performance.now(), toastT = 0;

function showScreen(id) {
  const ids = ['loading', 'menu', 'intro', 'pause', 'settings', 'controls', 'credits', 'complete', 'death'];
  for (const s of ids) $(s).classList.toggle('hidden', s !== id);
  $('hud').classList.toggle('hidden', !(id === 'game' || id === 'complete'));
}
function toast(main, sub = '', dur = 2.2) {
  $('toast-main').textContent = main;
  $('toast-sub').textContent = sub;
  $('toast').classList.add('show');
  toastT = dur;
}
function fmtTime(t) { const s = Math.max(0, Math.floor(t)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function money(v) { return '$' + Math.floor(v).toLocaleString('en-US'); }

// ------------------------------ markers ------------------------------
function addMarker(x, z, color = 0xc9a24a, radius = 2.2) {
  const grp = new THREE.Group();
  const ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 0.78, radius, 36), ringMat);
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.1; grp.add(ring);
  const beamMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.42, radius * 0.42, 28, 20, 1, true), beamMat);
  beam.position.y = 14; grp.add(beam);
  grp.position.set(x, 0, z);
  scene.add(grp);
  const mk = { grp, x, z, color, radius, ring, beam };
  G.markers.push(mk);
  return mk;
}
function removeMarker(mk) {
  if (!mk) return;
  if (mk.grp.parent) mk.grp.parent.remove(mk.grp);
  mk.grp.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  const i = G.markers.indexOf(mk); if (i >= 0) G.markers.splice(i, 1);
}
function clearMarkers() { for (const m of [...G.markers]) removeMarker(m); }
function clearDyn() {
  for (const c of G.crates) { if (c.grp.parent) c.grp.parent.remove(c.grp); if (c.marker) removeMarker(c.marker); }
  G.crates.length = 0;
  for (const e of G.enemies) if (e.char.group.parent) scene.remove(e.char.group);
  G.enemies.length = 0; G.boss = null;
  for (const t of G.tracers) if (t.obj.parent) scene.remove(t.obj);
  G.tracers.length = 0;
  for (const f of G.fx) if (f.obj.parent) scene.remove(f.obj);
  G.fx.length = 0;
}

// ------------------------------ entities ------------------------------
function spawnEnemy(modelKey, x, z, opts = {}) {
  const gltf = assets.models[modelKey];
  const ch = new Char(gltf, opts.scale || 0.48);
  ch.play('idle');
  scene.add(ch.group);
  const e = new Enemy(ch, { x, z, ...opts });
  G.enemies.push(e);
  return e;
}
function spawnCrate(x, z, color = 0x4fd07a, locked = false) {
  const grp = new THREE.Group();
  const gltf = assets.models['crate-medium'];
  if (gltf) {
    const m = gltf.scene.clone(true);
    m.scale.setScalar(2.4);
    m.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    grp.add(m);
  }
  grp.position.set(x, 0.05, z);
  grp.rotation.y = Math.random() * 6.28;
  grp.visible = !locked;
  scene.add(grp);
  const c = { x, z, grp, taken: false, locked, guards: [], marker: null, color };
  if (!locked) c.marker = addMarker(x, z, color, 2.4);
  return c;
}
function updateCrates() {
  for (const c of G.crates) {
    if (c.taken || c.locked) continue;
    if (Math.hypot(player.x - c.x, player.z - c.z) < 2.5) {
      c.taken = true; grpRemove(c.grp); if (c.marker) { removeMarker(c.marker); c.marker = null; }
      G.cratesDone++; audio.pickup();
      toast('SUPPLY SECURED', `${G.cratesDone} / ${G.crateTotal}`, 1.5);
    }
  }
}
function grpRemove(g) { if (g && g.parent) g.parent.remove(g); }

// ------------------------------ effects ------------------------------
function spawnTracer(from, to) {
  const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
  const mat = new THREE.LineBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 1 });
  const line = new THREE.Line(geo, mat);
  scene.add(line);
  G.tracers.push({ obj: line, t: 0.09, max: 0.09 });
}
function spawnFx(x, y, z, color, size = 0.35, dur = 0.16) {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 });
  const m = new THREE.Mesh(new THREE.SphereGeometry(size, 8, 8), mat);
  m.position.set(x, y, z);
  scene.add(m);
  G.fx.push({ obj: m, t: dur, max: dur, grow: 2.2 });
}
function updateFx(dt) {
  for (let i = G.tracers.length - 1; i >= 0; i--) {
    const t = G.tracers[i]; t.t -= dt; t.obj.material.opacity = Math.max(0, t.t / t.max);
    if (t.t <= 0) { scene.remove(t.obj); t.obj.geometry.dispose(); t.obj.material.dispose(); G.tracers.splice(i, 1); }
  }
  for (let i = G.fx.length - 1; i >= 0; i--) {
    const f = G.fx[i]; f.t -= dt;
    const k = clamp(f.t / f.max, 0, 1);
    f.obj.material.opacity = k; f.obj.scale.setScalar(1 + (1 - k) * f.grow);
    if (f.t <= 0) { scene.remove(f.obj); f.obj.geometry.dispose(); f.obj.material.dispose(); G.fx.splice(i, 1); }
  }
}

// ------------------------------ combat ------------------------------
function startReload() { if (player.reloadT <= 0) { player.reloadT = 1.4; audio.reload(); } }
function shoot() {
  if (player.ammo <= 0) { startReload(); return; }
  player.ammo--; player.shootCd = 0.17; G.shots++;
  audio.shoot();
  const dir = new THREE.Vector3(Math.sin(camYaw), 0, Math.cos(camYaw));
  const origin = new THREE.Vector3(player.x, 1.35, player.z);
  const right = new THREE.Vector3(-Math.cos(camYaw), 0, Math.sin(camYaw));
  const muzzle = origin.clone().addScaledVector(dir, 0.9).addScaledVector(right, 0.28);
  muzzle.y = 1.25 + player.y;
  origin.y += player.y;
  let best = null, bestD = 1e9;
  for (const e of G.enemies) {
    if (e.dead) continue;
    const ex = e.x - origin.x, ez = e.z - origin.z;
    const fwd = ex * dir.x + ez * dir.z;
    if (fwd < 0.6) continue;
    const d = Math.hypot(ex, ez);
    if (d > 58) continue;
    const perp = Math.sqrt(Math.max(0, d * d - fwd * fwd));
    const tol = e.boss ? 1.6 : 1.05;
    if (perp < tol && fwd < bestD) { best = e; bestD = fwd; }
  }
  let end = origin.clone().addScaledVector(dir, 55);
  if (best) {
    end.set(best.x, 1.2, best.z);
    G.hits++;
    const killed = best.takeDamage(34);
    audio.hit();
    spawnFx(best.x, 1.25, best.z, 0xffa040, 0.3, 0.14);
    if (killed) {
      G.kills++; G.money += best.boss ? 500 : 50; audio.kill();
      toast(best.boss ? 'RED VIPER DOWN' : 'THUG DOWN', best.boss ? '+$500' : '+$50', 1.4);
    }
  }
  spawnFx(muzzle.x, muzzle.y, muzzle.z, 0xffe08a, 0.22, 0.06);
  spawnTracer(muzzle, end);
  if (player.ammo <= 0) startReload();
  updateHud();
}
function doKick() {
  player.attackT = 0.75;
  player.char.play('kick', true);
  audio.punch();
  const fx = Math.sin(player.yaw), fz = Math.cos(player.yaw);
  for (const e of G.enemies) {
    if (e.dead) continue;
    const dx = e.x - player.x, dz = e.z - player.z;
    const d = Math.hypot(dx, dz);
    if (d < 2.9 && (dx * fx + dz * fz) / (d || 1) > 0.15) {
      const killed = e.takeDamage(45);
      spawnFx(e.x, 1.2, e.z, 0xffd27a, 0.35, 0.16);
      if (killed) { G.kills++; G.money += e.boss ? 500 : 50; audio.kill(); toast(e.boss ? 'RED VIPER DOWN' : 'THUG DOWN', e.boss ? '+$500' : '+$50', 1.4); }
      // small knockback
      const kx = player.x + (dx / (d || 1)) * 0.8, kz = player.z + (dz / (d || 1)) * 0.8;
      const pos = { x: kx, z: kz }; resolveCollisions(pos, 0.5, world.colliders); e.x = pos.x; e.z = pos.z;
    }
  }
}
function damagePlayer(dmg) {
  if (player.dead || G.mode !== 'play') return;
  player.hp -= dmg; player.regenT = 0; audio.damage();
  if (player.hp <= 0) { player.hp = 0; onPlayerDeath(); }
  updateHud();
}
function onPlayerDeath() {
  player.dead = true; player.respawnT = 2.8;
  player.char.play('death', true);
  if (player.inCar) exitCar(true);
  audio.engineOff();
  $('death').classList.remove('hidden');
  Input.reset();
}
function respawnPlayer() {
  player.dead = false; player.hp = player.maxHp; player.ammo = player.mag; player.reloadT = 0; player.regenT = 10;
  player.char.group.visible = true;
  setPlayerPos(world.spawn.x, world.spawn.z, world.spawn.yaw);
  player.char.play('idle');
  $('death').classList.add('hidden');
  toast('BACK ON YOUR FEET', 'Stay sharp, Zero.', 2);
}
function setPlayerPos(x, z, yaw = null) {
  player.x = x; player.z = z; player.y = 0; player.vy = 0; player.onGround = true;
  if (yaw !== null) player.yaw = yaw;
  player.char.group.position.set(x, 0, z);
  player.char.group.rotation.y = player.yaw;
}

// ------------------------------ vehicles ------------------------------
function getInCar(v) {
  if (!v || player.inCar) return;
  v.driver = 'player'; player.inCar = v;
  player.char.group.visible = false;
  audio.engineOn();
  toast(v.label.toUpperCase(), 'Drive with the joystick / WASD', 1.6);
}
function exitCar(silent = false) {
  const v = player.inCar; if (!v) return;
  v.driver = null; player.inCar = null; v.speed = 0;
  const pos = { x: v.x - Math.cos(v.yaw) * 2.5, z: v.z + Math.sin(v.yaw) * 2.5 };
  resolveCollisions(pos, 0.5, world.colliders);
  player.x = pos.x; player.z = pos.z; player.y = 0; player.vy = 0; player.onGround = true;
  player.char.group.visible = true;
  player.char.play('idle');
  player.char.group.position.set(player.x, 0, player.z);
  audio.engineOff();
  if (!silent) audio.ui();
}
function nearestVehicle(maxD) {
  let best = null, bd = maxD;
  for (const v of G.vehicles) {
    const d = Math.hypot(v.x - player.x, v.z - player.z);
    if (d < bd) { bd = d; best = v; }
  }
  return best;
}

// ------------------------------ missions ------------------------------
const MISSIONS = [
  {
    id: 'm1', title: 'New in Town', desc: 'Talk to Mara at the safehouse yard.', reward: 100,
    start() { G.talkReady = true; G.missionMarker = addMarker(world.mara.x, world.mara.z, 0x4fd07a, 2.0); },
    tick() {},
    progress() { return 'Mara is waiting at the green marker'; },
  },
  {
    id: 'm2', title: 'Supply Drop', desc: 'Collect the 3 supply crates across the city.', reward: 150,
    start() {
      G.crateTotal = 3;
      for (const p of [[-60, 60], [60, 20], [-20, -60]]) G.crates.push(spawnCrate(p[0], p[1]));
    },
    tick() { updateCrates(); if (G.cratesDone >= 3) completeMission(); },
    progress() { return `Crates secured: ${G.cratesDone} / 3`; },
  },
  {
    id: 'm3', title: 'Street Sweep', desc: 'Defeat the 4 Blackout thugs at the plaza.', reward: 200,
    start() {
      G.missionMarker = addMarker(-20, 20, 0xe0432f, 3.0);
      for (const p of [[-24, 16], [-16, 24], [-16, 16], [-24, 24]]) spawnEnemy('criminal-masculine', p[0], p[1], { hp: 100, speed: 4.4 });
    },
    tick() { if (G.enemies.every((e) => e.dead)) completeMission(); },
    progress() { return `Thugs left: ${G.enemies.filter((e) => !e.dead).length} / 4`; },
  },
  {
    id: 'm4', title: 'Wheels', desc: 'Get into the supercar parked north of the safehouse.', reward: 150,
    start() {
      const car = G.vehicles.find((v) => v.name === 'sedan-sports') || G.vehicles[0];
      G.supercar = car;
      G.missionMarker = addMarker(car.x, car.z, 0x59a7ff, 2.6);
    },
    tick() { if (player.inCar) completeMission(); },
    progress() { return 'Reach the blue marker and press USE'; },
  },
  {
    id: 'm5', title: 'Getaway', desc: 'Drive through the 3 checkpoints before the timer ends.', reward: 300,
    start() {
      G.checkpoints = [[100, -100], [-100, -100], [-100, 100]];
      G.cpIndex = 0; G.timeLeft = 140; G.timerOn = true;
      G.cpMarkers = G.checkpoints.map((p) => addMarker(p[0], p[1], 0x59a7ff, 5));
    },
    tick(dt) {
      G.timeLeft -= dt;
      if (G.timeLeft <= 0) {
        G.timeLeft = 140; G.cpIndex = 0; audio.fail();
        toast('TIME UP', 'Checkpoints reset. Hurry!', 2.2);
        for (const m of G.cpMarkers) removeMarker(m);
        G.cpMarkers = G.checkpoints.map((p) => addMarker(p[0], p[1], 0x59a7ff, 5));
        return;
      }
      if (G.cpIndex < 3 && player.inCar) {
        const p = G.checkpoints[G.cpIndex];
        if (Math.hypot(player.x - p[0], player.z - p[1]) < 8.5) {
          removeMarker(G.cpMarkers[G.cpIndex]);
          G.cpIndex++; audio.pickup();
          toast('CHECKPOINT', `${G.cpIndex} / 3`, 1.3);
          if (G.cpIndex >= 3) completeMission();
        }
      }
    },
    progress() { return player.inCar ? `Next checkpoint: ${Math.min(G.cpIndex + 1, 3)} / 3` : 'Get into a car first'; },
  },
  {
    id: 'm6', title: 'Data Heist', desc: 'Clear the guards and grab 2 data cores.', reward: 350,
    start() {
      G.crateTotal = 2;
      for (const p of [[-60, -60], [60, -60]]) {
        const c = spawnCrate(p[0], p[1], 0x59a7ff, true);
        c.guards.push(spawnEnemy('zombie-a', p[0] - 3, p[1] - 2, { hp: 100, speed: 4.2 }));
        c.guards.push(spawnEnemy('zombie-c', p[0] + 3, p[1] + 2, { hp: 100, speed: 4.2 }));
        G.crates.push(c);
      }
    },
    tick() {
      for (const c of G.crates) {
        if (c.taken || !c.locked) continue;
        if (c.guards.every((e) => e.dead)) {
          c.locked = false; c.grp.visible = true; c.marker = addMarker(c.x, c.z, 0x59a7ff, 2.4);
          toast('DATA CORE EXPOSED', 'Grab it now', 1.6);
        }
      }
      updateCrates();
      if (G.cratesDone >= 2) completeMission();
    },
    progress() { return `Data cores: ${G.cratesDone} / 2`; },
  },
  {
    id: 'm7', title: 'Red Viper', desc: 'Defeat the Blackout boss and his guards at the north plaza.', reward: 1000,
    start() {
      G.missionMarker = addMarker(-20, 60, 0xe0432f, 3.4);
      G.boss = spawnEnemy('criminal-masculine', -20, 60, { hp: 340, boss: true, speed: 4.9, damage: 16, attackRange: 2.6, name: 'Red Viper' });
      for (const p of [[-27, 55], [-13, 65], [-13, 55], [-27, 65]]) spawnEnemy('zombie-c', p[0], p[1], { hp: 100, speed: 4.3 });
    },
    tick() { if (G.boss && G.boss.dead && G.enemies.every((e) => e.dead)) completeMission(); },
    progress() {
      if (G.boss && !G.boss.dead) return `Red Viper HP: ${Math.max(0, Math.ceil(G.boss.hp))} / ${G.boss.maxHp}`;
      return `Guards left: ${G.enemies.filter((e) => !e.dead).length}`;
    },
  },
];

function snapshot(nextMission) {
  return {
    mission: nextMission, money: G.money, kills: G.kills, shots: G.shots, hits: G.hits, time: G.time,
    pos: [Math.round(player.x * 10) / 10, Math.round(player.z * 10) / 10], hp: Math.round(player.hp),
  };
}
function startMission(i) {
  clearDyn(); clearMarkers();
  G.missionIndex = i; G.mission = MISSIONS[i]; G.missionDone = false; G.timerOn = false;
  G.talkReady = false; G.cratesDone = 0; G.crateTotal = 0; G.boss = null; G.cpIndex = 0; G.cpMarkers = [];
  $('timer').classList.add('hidden');
  $('obj-title').textContent = `MISSION ${i + 1}/${MISSIONS.length} — ${G.mission.title}`;
  $('obj-desc').textContent = G.mission.desc;
  G.mission.start();
  updateHud();
}
function freeRoam() {
  clearDyn(); clearMarkers();
  G.mission = null; G.missionIndex = MISSIONS.length; G.missionDone = true; G.timerOn = false;
  $('timer').classList.add('hidden');
  $('obj-title').textContent = 'FREE ROAM — NOVA CITY';
  $('obj-desc').textContent = 'The city is free. Explore, drive and build your score.';
  $('obj-prog').textContent = '';
  updateHud();
}
function completeMission() {
  if (G.missionDone || !G.mission) return;
  G.missionDone = true; G.timerOn = false;
  const m = G.mission;
  G.money += m.reward;
  audio.success(); clearMarkers(); audio.engineOff();
  const last = G.missionIndex >= MISSIONS.length - 1;
  if (last) {
    G.completedAll = true;
    writeSave(snapshot(MISSIONS.length));
    showComplete(true, m.title, m.reward);
  } else {
    writeSave(snapshot(G.missionIndex + 1));
    showComplete(false, m.title, m.reward);
  }
}
function statsHtml() {
  const acc = G.shots ? Math.round((G.hits / G.shots) * 100) : 0;
  return `<span>Time played</span><b>${fmtTime(G.time)}</b>
    <span>Enemies defeated</span><b>${G.kills}</b>
    <span>Accuracy</span><b>${acc}%</b>
    <span>Money</span><b>${money(G.money)}</b>`;
}
function showComplete(final, title, reward) {
  G.mode = 'complete';
  Input.reset(); mouseFire = false;
  $('comp-kicker').textContent = final ? 'CITY LIBERATED' : 'MISSION PASSED';
  $('comp-title').textContent = final ? 'SHADOW ZERO WINS' : title.toUpperCase();
  $('comp-sub').textContent = final
    ? 'Blackout is finished. Nova City is free. You can keep exploring in free roam.'
    : `Reward: ${money(reward)}. Next mission is ready.`;
  $('comp-stats').innerHTML = statsHtml();
  $('comp-next').textContent = final ? 'Continue — Free Roam' : 'Next Mission';
  $('comp-next').dataset.final = final ? '1' : '0';
  showScreen('complete');
}

// ------------------------------ interaction ------------------------------
function currentInteract() {
  if (player.dead || G.mode !== 'play') return null;
  if (player.inCar) return { type: 'exit', label: 'Exit ' + player.inCar.label };
  if (G.mission && G.mission.id === 'm1' && G.talkReady) {
    if (Math.hypot(player.x - world.mara.x, player.z - world.mara.z) < 2.9) return { type: 'talk', label: 'Talk to Mara' };
  }
  const v = nearestVehicle(3.6);
  if (v) return { type: 'enter', label: 'Enter ' + v.label, arg: v };
  return null;
}
function updateInteract() {
  const act = currentInteract();
  const hint = $('hint'), use = $('btn-use');
  if (act) {
    hint.innerHTML = `<b>USE</b> — ${act.label}`; hint.classList.remove('hidden');
    use.style.display = 'flex'; use.textContent = act.type.toUpperCase();
    if (Input.consumeUse()) doInteract(act);
  } else {
    hint.classList.add('hidden'); use.style.display = 'none'; Input.useReq = false;
  }
}
function doInteract(act) {
  Input.useReq = false;
  if (act.type === 'talk') {
    G.talkReady = false;
    audio.ui();
    toast('MARA', '"Blackout took the city. The supply crates are our first step. Go!"', 3.2);
    completeMission();
  } else if (act.type === 'enter') getInCar(act.arg);
  else if (act.type === 'exit') exitCar();
}

// ------------------------------ HUD ------------------------------
function updateHud(dt = 0) {
  $('hp-fill').style.width = clamp(player.hp / player.maxHp * 100, 0, 100) + '%';
  $('hp-text').textContent = Math.ceil(player.hp);
  $('money').textContent = money(G.money);
  $('ammo').textContent = player.reloadT > 0 ? 'RELOADING' : `${player.ammo} / ${player.mag}`;
  if (G.mission && !G.missionDone) {
    $('obj-prog').textContent = G.mission.progress ? G.mission.progress() : '';
  } else if (G.missionDone && G.mode !== 'complete' && !G.completedAll) {
    $('obj-prog').textContent = '';
  }
  const timer = $('timer');
  if (G.timerOn) { timer.classList.remove('hidden'); timer.textContent = fmtTime(G.timeLeft); }
  else timer.classList.add('hidden');
}

function drawMinimap() {
  const W = 264, ctx = mmCtx, s = 1.12, cx = W / 2, cy = W / 2;
  ctx.fillStyle = '#0d1117'; ctx.fillRect(0, 0, W, W);
  const tx = (x) => cx + (x - player.x) * s, ty = (z) => cy + (z - player.z) * s;
  ctx.fillStyle = '#16281d';
  for (const p of world.parks) ctx.fillRect(tx(p.x1), ty(p.z1), (p.x2 - p.x1) * s, (p.z2 - p.z1) * s);
  ctx.strokeStyle = '#3c434f'; ctx.lineWidth = 10 * s;
  for (const n of ROAD_NODES) {
    ctx.beginPath(); ctx.moveTo(tx(n), ty(-112)); ctx.lineTo(tx(n), ty(112)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(tx(-112), ty(n)); ctx.lineTo(tx(112), ty(n)); ctx.stroke();
  }
  ctx.fillStyle = '#273041';
  for (const b of world.buildings) ctx.fillRect(tx(b.x1), ty(b.z1), (b.x2 - b.x1) * s, (b.z2 - b.z1) * s);
  ctx.fillStyle = '#59a7ff';
  for (const v of G.vehicles) if (v !== player.inCar) ctx.fillRect(tx(v.x) - 2.5, ty(v.z) - 2.5, 5, 5);
  ctx.fillStyle = '#ff5646';
  for (const e of G.enemies) if (!e.dead) { ctx.beginPath(); ctx.arc(tx(e.x), ty(e.z), e.boss ? 6 : 3.5, 0, 6.283); ctx.fill(); }
  for (const c of G.crates) if (!c.taken && !c.locked) { ctx.fillStyle = '#4fd07a'; ctx.beginPath(); ctx.arc(tx(c.x), ty(c.z), 4.5, 0, 6.283); ctx.fill(); }
  for (const m of G.markers) {
    const col = '#' + m.color.toString(16).padStart(6, '0');
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(tx(m.x), ty(m.z), 5.5, 0, 6.283); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6; ctx.stroke();
  }
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.PI - player.yaw);
  ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3.5); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
}

// ------------------------------ update loop ------------------------------
function updatePlayer(dt) {
  const ch = player.char;
  if (player.dead) {
    player.respawnT -= dt; ch.update(dt);
    if (player.respawnT <= 0) respawnPlayer();
    return;
  }
  player.regenT += dt;
  if (player.regenT > 6 && player.hp < player.maxHp) player.hp = Math.min(player.maxHp, player.hp + 8 * dt);
  if (player.shootCd > 0) player.shootCd -= dt;
  if (player.attackT > 0) player.attackT -= dt;
  if (player.reloadT > 0) {
    player.reloadT -= dt;
    if (player.reloadT <= 0) { player.ammo = player.mag; audio.reload(); }
  }
  const k = Input.keys;
  let ix = Input.joy.x + ((k.KeyD || k.ArrowRight) ? 1 : 0) - ((k.KeyA || k.ArrowLeft) ? 1 : 0);
  let iz = Input.joy.y + ((k.KeyW || k.ArrowUp) ? 1 : 0) - ((k.KeyS || k.ArrowDown) ? 1 : 0);
  const il = Math.hypot(ix, iz); if (il > 1) { ix /= il; iz /= il; }
  const jump = Input.consumeJump();

  if (player.inCar) {
    const v = player.inCar;
    v.drive(dt, iz, ix, world.colliders, () => { audio.crash(); spawnFx(v.x, 1.0, v.z, 0xffd27a, 0.4, 0.2); });
    player.x = v.x; player.z = v.z; player.yaw = v.yaw;
    audio.engineSet(v.speed / v.maxSpeed, true);
    ch.update(dt);
    return;
  }

  const sprint = Input.run || k.ShiftLeft || k.ShiftRight;
  const speed = sprint ? 7.6 : 4.3;
  const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
  const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
  let mx = fx * iz + rx * ix, mz = fz * iz + rz * ix;
  const ml = Math.hypot(mx, mz);
  let moveSpeed = 0;
  if (ml > 0.05) {
    mx /= ml; mz /= ml;
    const mag = Math.min(1, il);
    moveSpeed = speed * mag;
    const pos = { x: player.x + mx * moveSpeed * dt, z: player.z + mz * moveSpeed * dt };
    resolveCollisions(pos, 0.5, world.colliders);
    player.x = pos.x; player.z = pos.z;
    const firing = Input.fire || mouseFire;
    if (!firing && player.attackT <= 0.3) player.yaw += angleDiff(player.yaw, Math.atan2(mx, mz)) * Math.min(1, dt * 12);
  }
  if (jump && player.onGround) {
    player.vy = 7.2; player.onGround = false; audio.jump(); ch.play('jump', true);
  }
  if (!player.onGround) {
    player.vy -= 20 * dt; player.y += player.vy * dt;
    if (player.y <= 0) { player.y = 0; player.vy = 0; player.onGround = true; }
  }
  const firing = Input.fire || mouseFire;
  if (firing && player.shootCd <= 0 && player.reloadT <= 0) { player.yaw = camYaw; shoot(); }
  if (Input.attack && player.attackT <= 0 && player.onGround) doKick();

  ch.group.position.set(player.x, player.y, player.z);
  ch.group.rotation.y = player.yaw;
  if (player.onGround) ch.locomotion(moveSpeed);
  ch.update(dt);
}

function updateEnemies(dt) {
  const ctx = {
    px: player.x, pz: player.z, colliders: world.colliders,
    playerAlive: !player.dead && G.mode === 'play',
    onHitPlayer: (d) => damagePlayer(d),
  };
  for (const e of G.enemies) {
    if (e.removed) continue;
    e.update(dt, ctx);
    if (e.removed && e.char.group.parent) scene.remove(e.char.group);
  }
  if (G.enemies.some((e) => e.removed)) G.enemies = G.enemies.filter((e) => !e.removed);
  if (maraChar) maraChar.update(dt);
}

function updateCamera(dt) {
  const inCar = !!player.inCar;
  const ty = player.y + (inCar ? 2.0 : 1.55);
  camTarget.set(player.x, ty, player.z);
  const dist = inCar ? 10.5 : 6.6;
  const cp = Math.cos(camPitch), sp = Math.sin(camPitch);
  camPos.set(camTarget.x - Math.sin(camYaw) * cp * dist, camTarget.y + sp * dist + 0.7, camTarget.z - Math.cos(camYaw) * cp * dist);
  if (camPos.y < 0.7) camPos.y = 0.7;
  const a = 1 - Math.exp(-dt * 9);
  camera.position.lerp(camPos, a);
  camera.lookAt(camTarget);
}

function updateGame(dt) {
  G.time += dt;
  const [cdx, cdy] = Input.consumeCam();
  if (cdx || cdy) {
    camYaw -= cdx * 0.0032 * settings.sens;
    camPitch = clamp(camPitch + cdy * 0.0024 * settings.sens, -0.08, 1.05);
  }
  updatePlayer(dt);
  updateEnemies(dt);
  for (const v of G.traffic) v.updateTraffic(dt);
  updateFx(dt);
  if (G.mission && !G.missionDone) G.mission.tick(dt);
  if (G.mode !== 'play') return; // mission may have completed this frame
  updateCamera(dt);
  updateInteract();
  updateHud(dt);
  if (mmFrame++ % 2 === 0) drawMinimap();
  const t = performance.now() * 0.001;
  for (const m of G.markers) {
    m.ring.rotation.z = t * 0.7;
    m.beam.material.opacity = 0.16 + Math.sin(t * 3 + m.x) * 0.06;
  }
  sun.position.set(player.x + 55, 85, player.z + 40);
  sun.target.position.set(player.x, 0, player.z);
  sun.target.updateMatrixWorld();
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').classList.remove('show'); }
}

function updateMenuCam(t) {
  const a = t * 0.06 + 0.6;
  camera.position.set(Math.sin(a) * 175, 62 + Math.sin(t * 0.13) * 6, Math.cos(a) * 175);
  camera.lookAt(0, 14, 0);
  if (maraChar) maraChar.update(0.016);
}

// ------------------------------ input wiring ------------------------------
window.addEventListener('keydown', (e) => {
  if (e.repeat) { if (['Space', 'KeyE'].includes(e.code)) e.preventDefault(); return; }
  Input.keys[e.code] = true;
  if (e.code === 'Space') { Input.jumpReq = true; e.preventDefault(); }
  if (e.code === 'KeyE') Input.useReq = true;
  if (e.code === 'KeyQ') Input.attack = true;
  if (e.code === 'Escape') { if (G.mode === 'play') pauseGame(); else if (G.mode === 'pause') resumeGame(); }
  if (e.code === 'KeyF') Input.fire = true;
});
window.addEventListener('keyup', (e) => {
  Input.keys[e.code] = false;
  if (e.code === 'KeyQ') Input.attack = false;
  if (e.code === 'KeyF') Input.fire = false;
});
window.addEventListener('blur', () => { Input.reset(); mouseFire = false; });

// pointer look + mouse fire on canvas
let lookId = null, lookTouch = false, lx = 0, ly = 0, mouseDown = false;
canvas.addEventListener('pointerdown', (e) => {
  if (G.mode !== 'play') return;
  audio.init();
  if (e.pointerType === 'mouse') {
    mouseDown = true; mouseFire = true; lx = e.clientX; ly = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  } else if (lookId === null) {
    lookId = e.pointerId; lookTouch = true; lx = e.clientX; ly = e.clientY;
  }
});
window.addEventListener('pointermove', (e) => {
  if (G.mode !== 'play') return;
  if (e.pointerType === 'mouse' && mouseDown) {
    Input.camDX += e.clientX - lx; Input.camDY += e.clientY - ly; lx = e.clientX; ly = e.clientY;
  } else if (e.pointerId === lookId) {
    Input.camDX += e.clientX - lx; Input.camDY += e.clientY - ly; lx = e.clientX; ly = e.clientY;
  }
});
function endPointer(e) {
  if (e.pointerType === 'mouse') { mouseDown = false; mouseFire = false; }
  if (e.pointerId === lookId) { lookId = null; lookTouch = false; }
}
window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// joystick
const joyEl = $('joy'), knob = $('joy-knob');
let joyId = null;
function joyMove(e) {
  const r = joyEl.getBoundingClientRect();
  let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
  const max = r.width * 0.34;
  const len = Math.hypot(dx, dy);
  if (len > max) { dx = (dx / len) * max; dy = (dy / len) * max; }
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
  Input.joy.x = dx / max; Input.joy.y = -dy / max;
}
joyEl.addEventListener('pointerdown', (e) => {
  e.preventDefault(); audio.init(); joyId = e.pointerId;
  joyEl.setPointerCapture(e.pointerId); joyMove(e);
});
joyEl.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) { e.preventDefault(); joyMove(e); } });
function joyEnd(e) {
  if (e.pointerId !== joyId) return;
  joyId = null; knob.style.transform = 'translate(0px,0px)'; Input.joy.x = 0; Input.joy.y = 0;
}
joyEl.addEventListener('pointerup', joyEnd);
joyEl.addEventListener('pointercancel', joyEnd);

function holdBtn(id, onDown, onUp) {
  const el = $(id);
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault(); audio.init(); el.classList.add('on');
    try { el.setPointerCapture(e.pointerId); } catch (err) {}
    onDown && onDown();
  });
  const up = (e) => { el.classList.remove('on'); onUp && onUp(); };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('lostpointercapture', up);
}
holdBtn('btn-fire', () => { Input.fire = true; }, () => { Input.fire = false; });
holdBtn('btn-run', () => { Input.run = true; }, () => { Input.run = false; });
holdBtn('btn-jump', () => { Input.jumpReq = true; });
holdBtn('btn-use', () => { Input.useReq = true; });
holdBtn('btn-punch', () => { Input.attack = true; }, () => { Input.attack = false; });
// show KICK button on touch devices
if ('ontouchstart' in window || navigator.maxTouchPoints > 0) $('btn-punch').style.display = 'flex';

// ------------------------------ menu / flow ------------------------------
function refreshContinue() {
  const s = readSave();
  $('m-continue').classList.toggle('hidden', !s);
}
function resetStats() {
  G.money = 0; G.kills = 0; G.shots = 0; G.hits = 0; G.time = 0; G.completedAll = false; G.missionIndex = 0;
  player.hp = player.maxHp; player.ammo = player.mag; player.dead = false;
}
function startNew() {
  audio.init(); audio.ui();
  clearSave(); resetStats();
  G.mode = 'intro';
  $('story').innerHTML = `
    <b>NOVA CITY — 03:12 AM</b><br><br>
    The syndicate called <b>BLACKOUT</b> sealed every bridge and shut down the power grid. Their boss, <b>Red Viper</b>, rules the streets with thugs and stolen tech.<br><br>
    You are <b>AGENT ZERO</b> — the last shadow the city has left. Mara, your handler, is waiting at the safehouse.<br><br>
    <b>7 missions. One city. Take it back.</b>`;
  showScreen('intro');
}
function beginPlay() {
  G.mode = 'play';
  setPlayerPos(world.spawn.x, world.spawn.z, world.spawn.yaw);
  camYaw = world.spawn.yaw; camPitch = 0.31;
  player.char.group.visible = true;
  showScreen('game');
  startMission(0);
  toast('NOVA CITY', 'Talk to Mara at the safehouse', 2.6);
  audio.ui();
}
function continueGame() {
  audio.init(); audio.ui();
  const s = readSave();
  if (!s) { startNew(); return; }
  resetStats();
  G.money = s.money || 0; G.kills = s.kills || 0; G.shots = s.shots || 0; G.hits = s.hits || 0; G.time = s.time || 0;
  player.hp = clamp(s.hp || 100, 20, player.maxHp); player.ammo = player.mag; player.reloadT = 0;
  const px = s.pos && isFinite(s.pos[0]) ? s.pos[0] : world.spawn.x;
  const pz = s.pos && isFinite(s.pos[1]) ? s.pos[1] : world.spawn.z;
  G.mode = 'play';
  setPlayerPos(px, pz, world.spawn.yaw);
  camYaw = world.spawn.yaw; camPitch = 0.31;
  showScreen('game');
  if (s.mission >= MISSIONS.length) freeRoam(); else startMission(clamp(s.mission, 0, MISSIONS.length - 1));
  toast('WELCOME BACK, ZERO', G.mission ? `Mission ${G.missionIndex + 1}: ${G.mission.title}` : 'Free roam', 2.2);
}
function pauseGame() {
  if (G.mode !== 'play') return;
  G.mode = 'pause'; Input.reset(); mouseFire = false;
  audio.engineSet(0, false);
  $('pause-obj').textContent = $('obj-title').textContent;
  showScreen('pause');
}
function resumeGame() {
  if (G.mode !== 'pause') return;
  G.mode = 'play'; showScreen('game'); audio.ui();
}
function exitToMenu() {
  writeSave(snapshot(G.missionIndex));
  if (player.inCar) exitCar(true);
  audio.engineOff(); Input.reset();
  G.mode = 'menu'; showScreen('menu'); refreshContinue();
}
let backTo = 'menu';
function openSub(id) {
  backTo = G.mode === 'pause' ? 'pause' : 'menu';
  if (id === 'settings') {
    $('s-vol').value = settings.vol; $('s-sens').value = settings.sens; $('s-quality').value = settings.quality;
  }
  showScreen(id);
}
function closeSub() {
  writeSettings(settings);
  showScreen(backTo === 'pause' ? 'pause' : 'menu');
}

$('m-new').addEventListener('click', startNew);
$('m-continue').addEventListener('click', continueGame);
$('m-settings').addEventListener('click', () => openSub('settings'));
$('m-controls').addEventListener('click', () => openSub('controls'));
$('m-credits').addEventListener('click', () => openSub('credits'));
$('c-close').addEventListener('click', closeSub);
$('cr-close').addEventListener('click', closeSub);
$('s-close').addEventListener('click', closeSub);
$('intro-start').addEventListener('click', beginPlay);
$('btn-pause').addEventListener('click', () => { if (G.mode === 'play') pauseGame(); });
$('p-resume').addEventListener('click', resumeGame);
$('p-save').addEventListener('click', () => {
  const ok = writeSave(snapshot(G.missionIndex));
  $('pause-obj').textContent = ok ? 'Game saved.' : 'Could not save on this device.';
});
$('p-settings').addEventListener('click', () => openSub('settings'));
$('p-exit').addEventListener('click', exitToMenu);
$('comp-next').addEventListener('click', () => {
  audio.ui();
  const fin = $('comp-next').dataset.final === '1';
  if (fin) { G.mode = 'play'; showScreen('game'); freeRoam(); return; }
  const next = G.missionIndex + 1;
  G.mode = 'play'; showScreen('game');
  startMission(next);
  camPitch = 0.31;
});
$('s-vol').addEventListener('input', (e) => { settings.vol = parseFloat(e.target.value); audio.setVolume(settings.vol); });
$('s-sens').addEventListener('input', (e) => { settings.sens = parseFloat(e.target.value); });
$('s-quality').addEventListener('change', (e) => {
  settings.quality = e.target.value;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, settings.quality === 'low' ? 1.25 : 2));
  renderer.shadowMap.enabled = settings.quality !== 'low';
  renderer.shadowMap.needsUpdate = true;
  sun.castShadow = settings.quality !== 'low';
  scene.traverse((o) => { if (o.material) { if (Array.isArray(o.material)) o.material.forEach((m) => m.needsUpdate = true); else o.material.needsUpdate = true; } });
});
document.addEventListener('visibilitychange', () => { if (document.hidden && G.mode === 'play') pauseGame(); });

// ------------------------------ boot ------------------------------
async function boot() {
  assets = await loadAll((p) => {
    $('bar-fill').style.width = Math.round(p * 100) + '%';
    $('load-status').textContent = 'Loading assets... ' + Math.round(p * 100) + '%';
  });
  $('load-status').textContent = 'Building Nova City...';
  await new Promise((r) => setTimeout(r, 30));

  // environment
  if (assets.sky) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromEquirectangular(assets.sky).texture;
    scene.environment = env;
    scene.background = assets.sky;
    scene.backgroundIntensity = 0.72;
    scene.environmentIntensity = 0.55;
    pmrem.dispose();
  }

  world = buildWorld(scene, assets);
  audio.setVolume(settings.vol);

  // player
  player.char = new Char(assets.models['survivor-male-b']);
  player.char.attachWeapon(assets.models['blaster-r'], 1.5);
  scene.add(player.char.group);
  setPlayerPos(world.spawn.x, world.spawn.z, world.spawn.yaw);

  // Mara
  maraChar = new Char(assets.models['survivor-female-a']);
  maraChar.group.position.set(world.mara.x, 0, world.mara.z);
  maraChar.group.rotation.y = world.mara.yaw;
  maraChar.play('idle');
  scene.add(maraChar.group);

  // vehicles
  for (const def of world.staticCars) {
    const gltf = assets.models[def.name];
    if (!gltf) continue;
    const v = new Vehicle(gltf, { name: def.name, label: def.label, x: def.x, z: def.z, yaw: def.yaw, scale: 1.6 });
    scene.add(v.group);
    G.vehicles.push(v);
  }
  for (const route of world.trafficRoutes) {
    for (let i = 0; i < route.cars.length; i++) {
      const gltf = assets.models[route.cars[i]];
      if (!gltf) continue;
      const v = new Vehicle(gltf, { name: route.cars[i], label: route.cars[i], scale: 1.6, route });
      v.placeRoute(route.start[i]);
      scene.add(v.group);
      G.traffic.push(v);
    }
  }

  // debug / test hook
  window.__szr = { player, G, Input, world, startMission, setPlayerPos, getInCar, exitCar, shoot, doInteract, resumeGame };

  // prime renderer
  renderer.compile(scene, camera);
  showScreen('menu');
  refreshContinue();
  G.mode = 'menu';
  requestAnimationFrame(frame);
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
  lastT = now;
  if (G.mode === 'play') updateGame(dt);
  else if (G.mode === 'menu' || G.mode === 'intro') updateMenuCam(now / 1000);
  else if (toastT > 0) { /* keep toast while paused */ }
  renderer.render(scene, camera);
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc >= 0.5) { fpsVal = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; if (G.mode === 'play') $('fps').textContent = fpsVal + ' FPS'; }
}

boot().catch((err) => {
  console.error(err);
  $('load-status').textContent = 'Load error: ' + (err && err.message ? err.message : err);
});
