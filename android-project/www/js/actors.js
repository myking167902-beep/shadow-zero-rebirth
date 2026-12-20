// SHADOW ZERO: REBIRTH - characters, enemies, vehicles
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { clamp, angleDiff, TAU } from './core.js';

const CHAR_SCALE = 0.48;

export class Char {
  constructor(gltf, scale = CHAR_SCALE) {
    this.group = new THREE.Group();
    this.model = SkeletonUtils.clone(gltf.scene);
    this.mats = [];
    this.model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true; o.frustumCulled = false;
        o.material = o.material.clone();
        if (o.material.emissive) o.material.emissive = new THREE.Color(0, 0, 0);
        this.mats.push(o.material);
      }
    });
    this.model.scale.setScalar(scale);
    this.group.add(this.model);
    this.mixer = new THREE.AnimationMixer(this.model);
    this.actions = {};
    this.current = null;
    this.oneShot = null;
    this.flashT = 0;
    for (const clip of gltf.animations) {
      const a = this.mixer.clipAction(clip);
      this.actions[clip.name] = a;
    }
    this.mixer.addEventListener('finished', () => { this.oneShot = null; });
    this.hand = this.model.getObjectByName('RightHand') || null;
    this.scale = scale;
  }
  play(name, once = false, timeScale = 1) {
    const a = this.actions[name];
    if (!a) return;
    if (this.current === name && !once) { a.timeScale = timeScale; return; }
    if (once && this.oneShot === name) return;
    const prev = this.current ? this.actions[this.current] : null;
    if (prev) prev.fadeOut(0.14);
    a.reset();
    a.timeScale = timeScale;
    a.setEffectiveWeight(1);
    if (once) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; this.oneShot = name; }
    else { a.setLoop(THREE.LoopRepeat, Infinity); a.clampWhenFinished = false; }
    a.fadeIn(0.14).play();
    this.current = name;
  }
  locomotion(speed) {
    if (this.oneShot) return;
    if (speed > 5.2) this.play('run', false, clamp(speed / 7.6, 0.8, 1.3));
    else if (speed > 0.25) this.play('walk', false, clamp(speed / 4.2, 0.7, 1.5));
    else this.play('idle');
  }
  flash() {
    this.flashT = 0.12;
    for (const m of this.mats) if (m.emissive) m.emissive.setRGB(0.9, 0.12, 0.06);
  }
  update(dt) {
    this.mixer.update(dt);
    if (this.flashT > 0) {
      this.flashT -= dt;
      if (this.flashT <= 0) for (const m of this.mats) if (m.emissive) m.emissive.setRGB(0, 0, 0);
    }
  }
  attachWeapon(gltfBlaster, scale = 1.5) {
    if (!this.hand || !gltfBlaster) return;
    const w = SkeletonUtils.clone(gltfBlaster.scene);
    w.scale.setScalar(scale);
    w.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    const holder = new THREE.Group();
    holder.add(w);
    holder.position.set(0, 0.02, 0.02);
    holder.rotation.set(-Math.PI / 2, 0, 0);
    this.hand.add(holder);
    this.weaponHolder = holder;
  }
}

// push a circle out of AABB colliders
export function resolveCollisions(pos, radius, colliders, bounds = 126) {
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const cx = clamp(pos.x, c.x1, c.x2);
    const cz = clamp(pos.z, c.z1, c.z2);
    const dx = pos.x - cx, dz = pos.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 < radius * radius) {
      const d = Math.sqrt(d2);
      if (d > 0.0001) {
        const push = (radius - d);
        pos.x += (dx / d) * push; pos.z += (dz / d) * push;
      } else {
        // center inside box: push out via nearest edge
        const dl = pos.x - c.x1, dr = c.x2 - pos.x, dn = pos.z - c.z1, df = c.z2 - pos.z;
        const m = Math.min(dl, dr, dn, df);
        if (m === dl) pos.x = c.x1 - radius; else if (m === dr) pos.x = c.x2 + radius;
        else if (m === dn) pos.z = c.z1 - radius; else pos.z = c.z2 + radius;
      }
      pos.hit = true;
    }
  }
  if (pos.x > bounds) pos.x = bounds; else if (pos.x < -bounds) pos.x = -bounds;
  if (pos.z > bounds) pos.z = bounds; else if (pos.z < -bounds) pos.z = -bounds;
}

export class Enemy {
  constructor(char, opts) {
    this.char = char;
    this.x = opts.x; this.z = opts.z; this.yaw = opts.yaw || 0;
    this.hp = opts.hp || 100; this.maxHp = this.hp;
    this.boss = !!opts.boss;
    this.speed = opts.speed || 4.3;
    this.damage = opts.damage || 8;
    this.attackRange = opts.attackRange || 2.2;
    this.aggroRange = opts.aggroRange || 46;
    this.dead = false;
    this.removed = false;
    this.deathT = 0;
    this.attackCd = 0;
    this.pendingHit = 0;
    this.aggro = false;
    this.chaseGoal = opts.chaseGoal !== false;
    this.side = opts.side || (Math.random() < 0.5 ? 1 : -1);
    this.name = opts.name || 'Thug';
    char.group.position.set(this.x, 0, this.z);
    char.group.rotation.y = this.yaw;
    char.play('idle');
  }
  takeDamage(n) {
    if (this.dead) return false;
    this.hp -= n;
    this.aggro = true;
    this.char.flash();
    if (this.hp <= 0) { this.die(); return true; }
    return false;
  }
  die() {
    this.dead = true; this.deathT = 0; this.pendingHit = 0;
    this.char.play('death', true);
  }
  update(dt, ctx) {
    this.char.update(dt);
    if (this.dead) {
      this.deathT += dt;
      if (this.deathT > 2.2) {
        const k = clamp(1 - (this.deathT - 2.2) / 1.2, 0, 1);
        this.char.group.position.y = -(1 - k) * 1.2;
        if (this.deathT > 3.4) { this.removed = true; }
      }
      return;
    }
    const dx = ctx.px - this.x, dz = ctx.pz - this.z;
    const dist = Math.hypot(dx, dz);
    if (dist < this.aggroRange) this.aggro = true;
    if (this.aggro && ctx.playerAlive && this.chaseGoal) {
      if (dist > this.attackRange) {
        let mx = dx / (dist || 1), mz = dz / (dist || 1);
        // spread out slightly so enemies do not stack
        mx += (-mz) * 0.18 * this.side; mz += mx * 0.18 * this.side;
        const sp = this.speed * (this.boss ? 1 : (dist < 12 ? 0.85 : 1));
        const pos = { x: this.x + mx * sp * dt, z: this.z + mz * sp * dt };
        resolveCollisions(pos, 0.5, ctx.colliders);
        this.x = pos.x; this.z = pos.z;
        const targetYaw = Math.atan2(mx, mz);
        this.yaw += angleDiff(this.yaw, targetYaw) * Math.min(1, dt * 10);
        this.char.locomotion(sp);
      } else {
        const targetYaw = Math.atan2(dx, dz);
        this.yaw += angleDiff(this.yaw, targetYaw) * Math.min(1, dt * 12);
        this.char.play('idle');
        if (this.attackCd <= 0) {
          this.attackCd = this.boss ? 1.3 : 1.5;
          this.pendingHit = 0.32;
          this.char.play('attack', true, this.boss ? 1.15 : 1.3);
        }
      }
    } else {
      this.char.play('idle');
    }
    if (this.attackCd > 0) this.attackCd -= dt;
    if (this.pendingHit > 0) {
      this.pendingHit -= dt;
      if (this.pendingHit <= 0 && ctx.playerAlive) {
        const d2 = Math.hypot(ctx.px - this.x, ctx.pz - this.z);
        if (d2 < this.attackRange + 0.9) ctx.onHitPlayer(this.damage, this);
      }
    }
    this.char.group.position.set(this.x, 0, this.z);
    this.char.group.rotation.y = this.yaw;
  }
}

export class Vehicle {
  constructor(gltf, opts) {
    this.name = opts.name;
    this.label = opts.label || opts.name;
    this.scale = opts.scale || 1.6;
    this.group = new THREE.Group();
    const model = gltf.scene.clone(true);
    model.scale.setScalar(this.scale);
    model.position.y = 0.3 * this.scale;
    this.wheels = [];
    model.traverse((o) => {
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
      if (o.parent && /wheel/i.test(o.name)) this.wheels.push(o);
    });
    this.model = model;
    this.group.add(model);
    this.x = opts.x || 0; this.z = opts.z || 0; this.yaw = opts.yaw || 0;
    this.speed = 0; this.steer = 0;
    this.driver = null;
    this.radius = 1.55 * (this.scale / 1.6);
    this.maxSpeed = opts.maxSpeed || 26;
    this.crashCd = 0;
    // route-following traffic data
    this.route = opts.route || null;
    this.routeIdx = 0;
    this.routeT = 0;
    this.group.position.set(this.x, 0, this.z);
    this.group.rotation.y = this.yaw;
  }
  placeRoute(t) {
    // t in 0..1 along route perimeter
    const pts = this.route.pts; const n = pts.length;
    const seg = Math.min(n - 1, Math.floor(t * n));
    const f = t * n - seg;
    const a = pts[seg], b = pts[(seg + 1) % n];
    this.x = a[0] + (b[0] - a[0]) * f; this.z = a[1] + (b[1] - a[1]) * f;
    this.yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
    this.routeIdx = (seg + 1) % n;
    this.group.position.set(this.x, 0, this.z);
    this.group.rotation.y = this.yaw;
  }
  updateTraffic(dt) {
    const route = this.route; const target = route.pts[this.routeIdx];
    const dx = target[0] - this.x, dz = target[1] - this.z;
    const d = Math.hypot(dx, dz);
    if (d < 2) { this.routeIdx = (this.routeIdx + 1) % route.pts.length; }
    const yawT = Math.atan2(dx, dz);
    this.yaw += angleDiff(this.yaw, yawT) * Math.min(1, dt * 4);
    const sp = route.speed;
    this.x += Math.sin(this.yaw) * sp * dt; this.z += Math.cos(this.yaw) * sp * dt;
    this.spinWheels(dt, sp);
    this.group.position.set(this.x, 0, this.z);
    this.group.rotation.y = this.yaw;
  }
  spinWheels(dt, speed) {
    for (const w of this.wheels) w.rotation.x -= (speed * dt) / (this.scale * 0.45);
  }
  drive(dt, throttle, steer, colliders, onCrash) {
    // throttle +1 forward, -1 reverse/brake
    const maxF = this.maxSpeed, maxR = 9;
    if (throttle > 0.05) this.speed += throttle * 11 * dt * (this.speed < 0 ? 1.6 : 1);
    else if (throttle < -0.05) this.speed += throttle * 9 * dt * (this.speed > 0 ? 1.8 : 1);
    else this.speed *= Math.max(0, 1 - 1.4 * dt);
    if (Math.abs(this.speed) < 0.05 && Math.abs(throttle) < 0.05) this.speed = 0;
    this.speed = clamp(this.speed, -maxR, maxF);
    const turn = clamp(Math.abs(this.speed) / 7, 0, 1);
    this.yaw += steer * 2.1 * dt * turn * Math.sign(this.speed || 1);
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const pos = { x: this.x + fx * this.speed * dt, z: this.z + fz * this.speed * dt };
    resolveCollisions(pos, this.radius, colliders, 126);
    if (pos.hit) {
      if (Math.abs(this.speed) > 6 && this.crashCd <= 0) { this.crashCd = 0.6; if (onCrash) onCrash(); }
      this.speed *= -0.25;
    }
    this.x = pos.x; this.z = pos.z;
    this.spinWheels(dt, this.speed);
    if (this.crashCd > 0) this.crashCd -= dt;
    this.group.position.set(this.x, 0, this.z);
    this.group.rotation.y = this.yaw;
  }
}
