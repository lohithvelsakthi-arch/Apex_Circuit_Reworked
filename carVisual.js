import * as THREE from "three";

/* ------------------------------------------------------------------ */
/*  Style tokens – every car style gets a procedural body shape       */
/* ------------------------------------------------------------------ */
const STYLES = {
  wedge: { nose: 0.24, tail: 0.62, cabinZ: 0.02, cabinL: 0.30, hood: 0.32, wing: 0.36 },
  frontgt: { nose: 0.36, tail: 0.58, cabinZ: -0.16, cabinL: 0.34, hood: 0.46, wing: 0.08 },
  longhood: { nose: 0.34, tail: 0.56, cabinZ: -0.12, cabinL: 0.36, hood: 0.50, wing: 0.07 },
  coupe: { nose: 0.38, tail: 0.60, cabinZ: -0.05, cabinL: 0.38, hood: 0.40, wing: 0.10 },
  reareng: { nose: 0.30, tail: 0.68, cabinZ: 0.14, cabinL: 0.30, hood: 0.26, wing: 0.18 },
  hybrid: { nose: 0.22, tail: 0.52, cabinZ: 0.05, cabinL: 0.32, hood: 0.34, wing: 0.14 },
  sports: { nose: 0.32, tail: 0.60, cabinZ: -0.08, cabinL: 0.36, hood: 0.44, wing: 0.12 },
  muscle: { nose: 0.42, tail: 0.64, cabinZ: -0.06, cabinL: 0.40, hood: 0.48, wing: 0.06 },
  suv: { nose: 0.58, tail: 0.78, cabinZ: 0.00, cabinL: 0.46, hood: 0.36, wing: 0.04 },
};

function taperedBox(widthRear, widthFront, heightRear, heightFront, length) {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i += 1) {
    const z = position.getZ(i);
    const t = z + 0.5;
    const width = widthRear + (widthFront - widthRear) * t;
    const height = heightRear + (heightFront - heightRear) * t;
    position.setX(i, position.getX(i) * width);
    position.setY(i, (position.getY(i) + 0.5) * height);
    position.setZ(i, z * length);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function addBox(parent, w, h, d, x, y, z, material) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function makeWheel() {
  const pivot = new THREE.Group();
  const spin = new THREE.Group();
  const tire = new THREE.Mesh(
    new THREE.CylinderGeometry(0.348, 0.348, 0.26, 28),
    new THREE.MeshStandardMaterial({ color: 0x181818, roughness: 0.82 }),
  );
  tire.rotation.z = Math.PI / 2;
  tire.castShadow = true;
  tire.receiveShadow = true;

  const rimMat = new THREE.MeshStandardMaterial({ color: 0xe0e0e0, metalness: 0.92, roughness: 0.2 });
  const rim = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 0.27, 24),
    rimMat,
  );
  rim.rotation.z = Math.PI / 2;
  spin.add(tire, rim);

  const discMat = new THREE.MeshStandardMaterial({ color: 0x888888, metalness: 0.95, roughness: 0.28 });
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.03, 20), discMat);
  disc.rotation.z = Math.PI / 2;
  spin.add(disc);

  const caliperMat = new THREE.MeshStandardMaterial({ color: 0xd61818, roughness: 0.35, metalness: 0.6 });
  const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 0.10), caliperMat);
  caliper.position.set(0, 0.12, 0);
  pivot.add(caliper);

  for (let i = 0; i < 5; i += 1) {
    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.21, 0.036),
      rimMat,
    );
    spoke.position.y = 0.105;
    const wrap = new THREE.Group();
    wrap.rotation.x = (i / 5) * Math.PI * 2;
    wrap.add(spoke);
    spin.add(wrap);
  }
  pivot.add(spin);
  return { pivot, spin };
}

function numberMaterial(number) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, 128, 128);
  ctx.fillStyle = "#f7f4ee";
  ctx.font = "700 84px Segoe UI, Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(number), 64, 72);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
}

/* ------------------------------------------------------------------ */
/*  Smoke particle system for tire screech / crashes                  */
/* ------------------------------------------------------------------ */
export function createSmokeSystem() {
  const maxParticles = 200;
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(maxParticles * 3);
  const colors = new Float32Array(maxParticles * 3);
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setDrawRange(0, 0);

  const sprite = document.createElement("canvas");
  sprite.width = 64;
  sprite.height = 64;
  const sctx = sprite.getContext("2d");
  const grad = sctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, "rgba(255, 255, 255, 0.9)");
  grad.addColorStop(0.5, "rgba(220, 220, 220, 0.45)");
  grad.addColorStop(1, "rgba(200, 200, 200, 0)");
  sctx.fillStyle = grad;
  sctx.fillRect(0, 0, 64, 64);
  const spriteTex = new THREE.CanvasTexture(sprite);

  const material = new THREE.PointsMaterial({
    size: 1.5,
    map: spriteTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;

  const particles = [];
  for (let i = 0; i < maxParticles; i += 1) {
    particles.push({
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      life: 0,
      maxLife: 0,
      active: false,
    });
  }
  let hadActive = false;

  function spawn(x, y, z, amount = 1) {
    let left = Math.max(1, Math.round(amount));
    for (let i = 0; i < particles.length && left > 0; i += 1) {
      if (!particles[i].active) {
        particles[i].active = true;
        particles[i].x = x + (Math.random() - 0.5) * 0.3;
        particles[i].y = y + 0.15;
        particles[i].z = z + (Math.random() - 0.5) * 0.3;
        const spread = 0.5 + Math.random() * 1.1;
        const angle = Math.random() * Math.PI * 2;
        particles[i].vx = Math.cos(angle) * spread;
        particles[i].vy = Math.random() * 0.6 + 0.2;
        particles[i].vz = Math.sin(angle) * spread;
        particles[i].life = 0;
        particles[i].maxLife = 0.65 + Math.random() * 0.9;
        left -= 1;
      }
    }
  }

  function clear() {
    for (const p of particles) p.active = false;
    hadActive = false;
    geometry.setDrawRange(0, 0);
  }

  function update(dt) {
    let anyActive = false;
    const damp = Math.exp(-2.4 * dt);
    for (const p of particles) {
      if (!p.active) continue;
      anyActive = true;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy += 0.35 * dt;
      p.vx *= damp;
      p.vz *= damp;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
      }
    }
    return anyActive || hadActive;
  }

  function draw() {
    let count = 0;
    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      if (!p.active) continue;
      const idx = count * 3;
      const t = p.life / p.maxLife;
      const fade = (1 - t) * 0.65;
      positions[idx] = p.x;
      positions[idx + 1] = p.y;
      positions[idx + 2] = p.z;
      colors[idx] = fade;
      colors[idx + 1] = fade;
      colors[idx + 2] = fade;
      count += 1;
    }
    hadActive = count > 0;
    geometry.setDrawRange(0, count);
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.color.needsUpdate = true;
    return hadActive;
  }

  return { points, spawn, clear, update, draw };
}

/* ------------------------------------------------------------------ */
/*  Car visual builder                                                */
/* ------------------------------------------------------------------ */
export function createCarVisual(spec, number) {
  const styleName = (spec.style && STYLES[spec.style]) ? spec.style : "coupe";
  const style = STYLES[styleName];

  const paint = new THREE.MeshPhysicalMaterial({
    color: spec.color,
    metalness: 0.62,
    roughness: 0.28,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.15,
  });
  const trim = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.55, metalness: 0.35 });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x101418,
    metalness: 0,
    roughness: 0.04,
    transmission: 0.45,
    thickness: 0.12,
    transparent: true,
    opacity: 0.92,
  });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x2a0000, emissive: 0xff2418, emissiveIntensity: 0.35 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xf2f2ea, emissive: 0xfff1d2, emissiveIntensity: 0.55 });
  const exhaustMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xff6a2a, emissiveIntensity: 0.15 });

  const root = new THREE.Group();
  const chassis = new THREE.Group();
  root.add(chassis);

  const L = spec.length;
  const W = spec.width;
  const H = spec.height;
  const floor = 0.14;
  const noseH = Math.max(0.28, H * style.nose);
  const tailH = Math.max(noseH + 0.12, H * style.tail);

  const body = new THREE.Mesh(taperedBox(W * 0.9, W * 0.74, tailH, noseH, L * 0.9), paint);
  body.position.y = floor;
  body.castShadow = true;
  body.receiveShadow = true;
  chassis.add(body);

  // Ground shadow
  const shadowGeo = new THREE.PlaneGeometry(W * 1.15, L * 1.05);
  const shadowCanvas = document.createElement("canvas");
  shadowCanvas.width = 64;
  shadowCanvas.height = 64;
  const sCtx = shadowCanvas.getContext("2d");
  const grad = sCtx.createRadialGradient(32, 32, 8, 32, 32, 32);
  grad.addColorStop(0, "rgba(0, 0, 0, 0.75)");
  grad.addColorStop(0.65, "rgba(0, 0, 0, 0.35)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  sCtx.fillStyle = grad;
  sCtx.fillRect(0, 0, 64, 64);
  const shadowTex = new THREE.CanvasTexture(shadowCanvas);
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.8, depthWrite: false });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = 0.035;
  chassis.add(shadowMesh);

  // Damage overlay (red tint + slight distortion when damaged)
  const damageMat = new THREE.MeshBasicMaterial({
    color: 0xff0000,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
  });
  const damageOverlay = new THREE.Mesh(taperedBox(W * 0.95, W * 0.78, tailH * 1.05, noseH * 1.05, L * 0.92), damageMat);
  damageOverlay.position.y = floor;
  chassis.add(damageOverlay);

  const cabinH = H * 0.46;
  const cabin = new THREE.Mesh(
    taperedBox(W * 0.68, W * 0.5, cabinH, cabinH * 0.45, L * style.cabinL),
    glass,
  );
  cabin.position.set(0, floor + tailH * 0.62, L * style.cabinZ);
  cabin.castShadow = true;
  chassis.add(cabin);
  addBox(chassis, W * 0.6, 0.05, L * style.cabinL * 0.86, 0, floor + tailH * 0.62 + cabinH, L * style.cabinZ, trim);
  addBox(chassis, W * 0.62, 0.07, L * style.hood, 0, floor + noseH * 0.92, L * 0.2, paint);
  addBox(chassis, W * 0.78, 0.05, L * 0.16, 0, floor + 0.02, L * 0.4, trim);

  // Rear wing / spoiler
  if (style.wing >= 0.2) {
    addBox(chassis, W * 0.96, 0.045, L * 0.11, 0, floor + tailH + style.wing, -L * 0.4, paint);
    addBox(chassis, 0.05, style.wing, 0.05, W * 0.32, floor + tailH + style.wing / 2, -L * 0.4, trim);
    addBox(chassis, 0.05, style.wing, 0.05, -W * 0.32, floor + tailH + style.wing / 2, -L * 0.4, trim);
  } else {
    addBox(chassis, W * 0.7, 0.045, 0.12, 0, floor + tailH + 0.04, -L * 0.4, paint);
  }

  // Style-specific details
  if (styleName === "coupe") {
    addBox(chassis, 0.2, 0.28, 0.08, 0.13, floor + 0.32, L * 0.45, trim);
    addBox(chassis, 0.2, 0.28, 0.08, -0.13, floor + 0.32, L * 0.45, trim);
  } else if (styleName === "longhood") {
    const grille = new THREE.Mesh(new THREE.SphereGeometry(0.18, 18, 12), trim);
    grille.scale.set(1.45, 0.72, 0.28);
    grille.position.set(0, floor + 0.34, L * 0.45);
    chassis.add(grille);
  } else if (styleName === "frontgt") {
    addBox(chassis, W * 0.42, 0.32, 0.08, 0, floor + 0.36, L * 0.45, trim);
  } else if (styleName === "wedge") {
    addBox(chassis, 0.34, 0.08, 0.1, 0.28, floor + 0.32, L * 0.4, trim);
    addBox(chassis, 0.34, 0.08, 0.1, -0.28, floor + 0.32, L * 0.4, trim);
    addBox(chassis, 0.16, 0.1, 0.7, W * 0.42, floor + tailH * 0.45, -L * 0.02, trim);
    addBox(chassis, 0.16, 0.1, 0.7, -W * 0.42, floor + tailH * 0.45, -L * 0.02, trim);
  } else if (styleName === "reareng") {
    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), headMat);
      lamp.scale.set(1.3, 0.7, 0.45);
      lamp.position.set(side * W * 0.28, floor + 0.34, L * 0.44);
      chassis.add(lamp);
      const hip = new THREE.Mesh(new THREE.SphereGeometry(0.36, 16, 12), paint);
      hip.scale.set(1.1, 0.62, 1.5);
      hip.position.set(side * W * 0.32, floor + 0.28, -L * 0.16);
      hip.castShadow = true;
      chassis.add(hip);
    }
    addBox(chassis, W * 0.7, 0.08, 0.28, 0, floor + tailH * 0.95, -L * 0.3, paint);
  } else if (styleName === "hybrid") {
    addBox(chassis, 0.08, 0.16, L * 0.22, W * 0.22, floor + tailH * 0.7 + cabinH * 0.4, -L * 0.12, paint);
    addBox(chassis, 0.08, 0.16, L * 0.22, -W * 0.22, floor + tailH * 0.7 + cabinH * 0.4, -L * 0.12, paint);
  } else if (styleName === "sports") {
    addBox(chassis, W * 0.96, 0.06, 0.18, 0, floor + 0.06, L * 0.44, trim);
    for (const side of [-1, 1]) {
      addBox(chassis, 0.06, 0.12, L * 0.72, side * W * 0.46, floor + 0.08, 0, trim);
    }
    for (const ox of [-0.14, 0.14]) {
      const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.10, 10), exhaustMat);
      ex.rotation.x = Math.PI / 2;
      ex.position.set(ox, floor + 0.18, -L * 0.47);
      chassis.add(ex);
    }
  } else if (styleName === "muscle") {
    addBox(chassis, W * 0.14, 0.09, L * 0.18, 0.09, floor + noseH * 1.02, L * 0.26, trim);
    addBox(chassis, W * 0.14, 0.09, L * 0.18, -0.09, floor + noseH * 1.02, L * 0.26, trim);
    addBox(chassis, W * 0.74, 0.10, 0.08, 0, floor + 0.26, L * 0.46, trim);
    for (const side of [-1, 1]) {
      addBox(chassis, 0.07, 0.14, L * 0.60, side * W * 0.44, floor + 0.09, 0, trim);
    }
  } else if (styleName === "suv") {
    addBox(chassis, W * 0.86, 0.06, L * 0.68, 0, floor + tailH + 0.04, 0, trim);
    for (const side of [-1, 1]) {
      addBox(chassis, 0.08, 0.12, L * 0.78, side * W * 0.46, floor + 0.04, 0, trim);
    }
    for (let i = 0; i < 3; i++) {
      addBox(chassis, W * 0.70, 0.04, 0.06, 0, floor + 0.26 + i * 0.10, L * 0.46, trim);
    }
  }

  // Wheel arches
  if (styleName === "longhood" || styleName === "frontgt" || styleName === "muscle") {
    for (const side of [-1, 1]) {
      const arch = new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 10), paint);
      arch.scale.set(1.05, 0.55, 1.35);
      arch.position.set(side * W * 0.36, floor + 0.3, L * 0.18);
      chassis.add(arch);
      const rearArch = arch.clone();
      rearArch.position.z = -L * 0.2;
      chassis.add(rearArch);
    }
  }

  // Headlights & tail lights
  addBox(chassis, W * 0.55, 0.08, 0.08, 0, floor + 0.22, L * 0.47, headMat);
  addBox(chassis, W * 0.62, 0.07, 0.06, 0, floor + 0.28, -L * 0.45, tailMat);

  // Exhausts
  const exhausts = [];
  for (const side of [-0.28, 0.28]) {
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.12, 10), exhaustMat);
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(side, floor + 0.2, -L * 0.47);
    chassis.add(exhaust);
    exhausts.push(exhaust);
  }

  // Door number plates
  const plateMat = numberMaterial(number);
  for (const side of [-1, 1]) {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.42), plateMat);
    plate.position.set(side * (W * 0.47), floor + tailH * 0.55, L * style.cabinZ);
    plate.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    chassis.add(plate);
  }

  // Wheels
  const wheels = [];
  const wx = W * 0.4;
  const zf = spec.wheelbase * 0.5;
  const zr = -spec.wheelbase * 0.5;
  for (const [x, z, steer] of [[wx, zf, true], [-wx, zf, true], [wx, zr, false], [-wx, zr, false]]) {
    const wheel = makeWheel();
    wheel.pivot.position.set(x, 0.348, z);
    wheel.steer = steer;
    root.add(wheel.pivot);
    wheels.push(wheel);
  }

  return {
    root, chassis, wheels, tailMat, exhausts,
    paint, damageOverlay, damageMat,
    wheelLeft: wheels[0], wheelRight: wheels[1],
  };
}

/* ------------------------------------------------------------------ */
/*  Per-frame visual update                                           */
/* ------------------------------------------------------------------ */
export function updateCarVisual(visual, state, dt, smoke) {
  visual.root.position.set(state.x, 0, state.z);
  visual.root.rotation.y = state.yaw;
  visual.chassis.rotation.x = Math.max(-0.05, Math.min(0.05, -state.ax * 0.012));
  visual.chassis.rotation.z = Math.max(-0.07, Math.min(0.07, state.ay * 0.018));

  const spinning = (state.vx / 0.34) * dt;
  for (const wheel of visual.wheels) {
    wheel.spin.rotation.x += spinning;
    wheel.pivot.rotation.y = wheel.steer ? state.wheelAngle : 0;
  }

  // Brake lights & exhaust glow
  const braking = state.ax < -2.5;
  visual.tailMat.emissiveIntensity = braking ? 2.4 : 0.35;
  const glow = 0.15 + Math.max(0, state.ax) * 0.08;
  for (const exhaust of visual.exhausts) exhaust.material.emissiveIntensity = glow;

  // Damage overlay pulse
  if (state.damage > 5) {
    visual.damageMat.opacity = Math.min(0.6, state.damage / 100);
    visual.damageOverlay.visible = true;
  } else {
    visual.damageOverlay.visible = false;
  }

  // Tire smoke when slipping hard
  if (smoke && state.slip > 0.35 && Math.abs(state.vx) > 3) {
    const emit = Math.min(2, Math.ceil((state.slip - 0.35) * 4));
    for (const wheel of visual.wheels) {
      if (wheel.pivot.position.z > 0 && state.slip < 0.55) continue;
      const wx = wheel.pivot.position.x;
      const wz = wheel.pivot.position.z;
      const wxWorld = Math.sin(state.yaw) * wz + Math.cos(state.yaw) * wx;
      const wzWorld = Math.cos(state.yaw) * wz - Math.sin(state.yaw) * wx;
      smoke.spawn(state.x + wxWorld, 0.1, state.z + wzWorld, emit);
    }
  }

  // Exhaust puff on shift
  if (smoke && state.justShifted && state.vx > 5) {
    const rearOffset = state.spec.length * 0.47;
    const exX = state.x - Math.sin(state.yaw) * rearOffset;
    const exZ = state.z - Math.cos(state.yaw) * rearOffset;
    smoke.spawn(exX, 0.2, exZ, 2);
  }
}
