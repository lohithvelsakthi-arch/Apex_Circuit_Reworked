import * as THREE from "three";

function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function canvasTexture(paint) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  paint(canvas.getContext("2d"), canvas);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/* ------------------------------------------------------------------ */
/*  Track builder – procedural Catmull-Rom road                       */
/* ------------------------------------------------------------------ */
export function createTrack(scene, weather = "dry") {
  const control = [];
  for (let i = 0; i < 32; i += 1) {
    const angle = (i / 32) * Math.PI * 2;
    const radius = 470 + 120 * Math.sin(2 * angle) + 70 * Math.cos(3 * angle) + 36 * Math.sin(5 * angle);
    control.push(new THREE.Vector3(Math.cos(angle) * radius * 1.32, 0, Math.sin(angle) * radius));
  }
  const curve = new THREE.CatmullRomCurve3(control, true, "catmullrom", 0.12);
  const count = 720;
  const samples = [];
  for (let i = 0; i < count; i += 1) {
    const p = curve.getPointAt(i / count);
    const q = curve.getPointAt(((i + 1) % count) / count);
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const seg = Math.hypot(dx, dz) || 0.001;
    samples.push({
      x: p.x,
      z: p.z,
      tx: dx / seg,
      tz: dz / seg,
      rx: -dz / seg,
      rz: dx / seg,
      dist: 0,
      width: 14,
      curvature: 0,
      wetness: weather === "wet" ? 1 : 0,
    });
  }

  let length = 0;
  for (let i = 0; i < count; i += 1) {
    samples[i].dist = length;
    const nxt = samples[(i + 1) % count];
    length += Math.hypot(nxt.x - samples[i].x, nxt.z - samples[i].z);
  }

  const raw = samples.map((sample, i) => {
    const prev = samples[(i - 1 + count) % count];
    const next = samples[(i + 1) % count];
    const yaw0 = Math.atan2(prev.tx, prev.tz);
    const yaw1 = Math.atan2(next.tx, next.tz);
    const dYaw = Math.atan2(Math.sin(yaw1 - yaw0), Math.cos(yaw1 - yaw0));
    let span = next.dist - prev.dist;
    if (span <= 0) span += length;
    return Math.abs(dYaw) / span;
  });
  samples.forEach((sample, i) => {
    let total = 0;
    for (let k = -5; k <= 5; k += 1) total += raw[(i + k + count) % count];
    sample.curvature = total / 11;
    const straight = 1 - Math.min(1, sample.curvature * 95);
    sample.width = 12.5 + straight * 4.5;
  });

  const group = new THREE.Group();
  group.add(buildRoad(samples, weather));
  group.add(buildStrip(samples, length, 0.0, 0.75, 0.045, curbColor));
  group.add(buildStrip(samples, length, -0.55, 0.16, 0.05, () => new THREE.Color("#f4f1ea")));
  group.add(buildCenterDashes(samples));
  group.add(buildStartLine(samples, length));
  addScenery(group, samples, length, weather);
  scene.add(group);
  return { group, samples, length, weather };
}

function buildRoad(samples, weather) {
  const isWet = weather === "wet";
  const geometry = ribbon(samples, (sample) => sample.width / 2, 0.02);
  const material = new THREE.MeshStandardMaterial({
    map: canvasTexture((ctx) => {
      ctx.fillStyle = isWet ? "#272a30" : "#3c3e43";
      ctx.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 5000; i += 1) {
        const shade = (isWet ? 18 : 30) + Math.random() * 50;
        ctx.fillStyle = `rgba(${shade},${shade},${shade},0.28)`;
        ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
      }
    }),
    roughness: isWet ? 0.28 : 0.86,
    metalness: isWet ? 0.18 : 0.04,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

function buildStartLine(samples, length) {
  const start = sampleAtDistance({ samples, length }, 0);
  const tex = canvasTexture((ctx) => {
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        ctx.fillStyle = (x + y) % 2 === 0 ? "#141414" : "#f4f1ea";
        ctx.fillRect(x * 16, y * 64, 16, 64);
      }
    }
  });
  tex.repeat.set(1, 1);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(start.width - 1.1, 2.4),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7 }),
  );
  mesh.rotation.order = "YXZ";
  mesh.rotation.y = Math.atan2(start.tx, start.tz);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(start.x, 0.032, start.z);
  mesh.receiveShadow = true;
  return mesh;
}

function buildStrip(samples, length, inset, breadth, y, colorAt) {
  const positions = [];
  const colors = [];
  const indices = [];
  samples.forEach((sample, i) => {
    const inner = sample.width / 2 + inset;
    const outer = inner + breadth;
    for (const side of [1, -1]) {
      positions.push(
        sample.x + sample.rx * side * inner, y, sample.z + sample.rz * side * inner,
        sample.x + sample.rx * side * outer, y, sample.z + sample.rz * side * outer,
      );
      const color = colorAt(sample, side);
      colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
    }
    const base = i * 4;
    const next = ((i + 1) % samples.length) * 4;
    for (let side = 0; side < 2; side += 1) {
      const a = base + side * 2;
      const b = a + 1;
      const c = next + side * 2;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }),
  );
}

function curbColor(sample) {
  return Math.floor(sample.dist / 3) % 2 === 0 ? new THREE.Color("#d83a2e") : new THREE.Color("#f4f1ea");
}

function buildCenterDashes(samples) {
  const positions = [];
  const indices = [];
  let vertex = 0;
  samples.forEach((sample, i) => {
    if (sample.curvature > 0.0035 || Math.floor(sample.dist / 8) % 2 === 0) return;
    const half = 0.12;
    const next = samples[(i + 1) % samples.length];
    const a = [sample.x + sample.rx * half, 0.055, sample.z + sample.rz * half];
    const b = [sample.x - sample.rx * half, 0.055, sample.z - sample.rz * half];
    const c = [next.x + next.rx * half, 0.055, next.z + next.rz * half];
    const d = [next.x - next.rx * half, 0.055, next.z - next.rz * half];
    positions.push(...a, ...b, ...c, ...d);
    indices.push(vertex, vertex + 2, vertex + 1, vertex + 1, vertex + 2, vertex + 3);
    vertex += 4;
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ color: 0xf4f1ea, side: THREE.DoubleSide }),
  );
}

function ribbon(samples, halfWidth, y) {
  const positions = [];
  const uvs = [];
  const indices = [];
  samples.forEach((sample) => {
    const half = halfWidth(sample);
    positions.push(sample.x + sample.rx * half, y, sample.z + sample.rz * half);
    positions.push(sample.x - sample.rx * half, y, sample.z - sample.rz * half);
    uvs.push(0, sample.dist / 14, 1, sample.dist / 14);
  });
  for (let i = 0; i < samples.length; i += 1) {
    const n = ((i + 1) % samples.length) * 2;
    const a = i * 2;
    indices.push(a, n, a + 1, a + 1, n, n + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function addScenery(scene, samples, length, weather) {
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(1600, 80),
    new THREE.MeshStandardMaterial({ color: weather === "wet" ? 0x2a4a3a : 0x3f6a38, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.08;
  ground.receiveShadow = true;
  scene.add(ground);

  const rand = mulberry32(19);
  const treeCount = 280;
  const trunks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.16, 0.24, 1.5, 5),
    new THREE.MeshStandardMaterial({ color: 0x5c4032, roughness: 1 }),
    treeCount,
  );
  const leaves = new THREE.InstancedMesh(
    new THREE.ConeGeometry(1.7, 5.2, 6),
    new THREE.MeshStandardMaterial({ color: weather === "wet" ? 0x1a3826 : 0x234d2e, roughness: 1 }),
    treeCount,
  );
  const dummy = new THREE.Object3D();
  let placed = 0;
  for (let i = 0; i < samples.length && placed < treeCount; i += 2) {
    for (const side of [-1, 1]) {
      if (placed >= treeCount || rand() < 0.42) continue;
      const sample = samples[i];
      const dist = sample.width / 2 + 7 + rand() * 16;
      const scale = 0.75 + rand() * 1.15;
      dummy.position.set(sample.x + sample.rx * side * dist, 0.75 * scale, sample.z + sample.rz * side * dist);
      dummy.scale.setScalar(scale);
      dummy.rotation.set(0, rand() * 6, 0);
      dummy.updateMatrix();
      trunks.setMatrixAt(placed, dummy.matrix);
      dummy.position.y = 3.5 * scale;
      dummy.updateMatrix();
      leaves.setMatrixAt(placed, dummy.matrix);
      placed += 1;
    }
  }
  trunks.count = placed;
  leaves.count = placed;
  trunks.instanceMatrix.needsUpdate = true;
  leaves.instanceMatrix.needsUpdate = true;
  scene.add(trunks, leaves);

  const barrier = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.35, 0.72, 6.8),
    new THREE.MeshStandardMaterial({ color: 0xd5d8dc, metalness: 0.65, roughness: 0.32 }),
    Math.ceil(samples.length / 2) * 2,
  );
  let barriers = 0;
  for (let i = 0; i < samples.length; i += 2) {
    const sample = samples[i];
    for (const side of [-1, 1]) {
      const reach = sample.width / 2 + 1.45;
      dummy.position.set(sample.x + sample.rx * side * reach, 0.36, sample.z + sample.rz * side * reach);
      dummy.scale.set(1, 1, 1);
      dummy.rotation.set(0, Math.atan2(sample.tx, sample.tz), 0);
      dummy.updateMatrix();
      barrier.setMatrixAt(barriers, dummy.matrix);
      barriers += 1;
    }
  }
  barrier.count = barriers;
  barrier.instanceMatrix.needsUpdate = true;
  barrier.castShadow = true;
  scene.add(barrier);

  const start = sampleAtDistance({ samples, length }, 0);
  const gantry = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0x22262b, metalness: 0.4, roughness: 0.5 });
  const checker = canvasTexture((ctx) => {
    for (let x = 0; x < 16; x += 1) {
      ctx.fillStyle = x % 2 === 0 ? "#161616" : "#f4f1ea";
      ctx.fillRect(x * 16, 0, 16, 64);
    }
  });
  const span = start.width + 2;
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.45, 5.2, 0.45), steel);
    post.position.set(start.rx * side * span * 0.5, 2.6, start.rz * side * span * 0.5);
    post.castShadow = true;
    gantry.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(span, 0.7, 0.35), new THREE.MeshStandardMaterial({ map: checker, roughness: 0.6 }));
  beam.position.y = 5.1;
  gantry.add(beam);
  gantry.position.set(start.x, 0, start.z);
  gantry.rotation.y = Math.atan2(start.tx, start.tz);
  scene.add(gantry);

  const paint = new THREE.MeshStandardMaterial({ color: 0x8d97a1, roughness: 0.7, metalness: 0.2 });
  for (let i = 0; i < 28; i += 1) {
    const angle = (i / 28) * Math.PI * 2;
    const height = 18 + ((i * 53) % 70);
    const block = new THREE.Mesh(new THREE.BoxGeometry(16 + (i % 4) * 6, height, 16), paint);
    block.position.set(Math.cos(angle) * 1180, height / 2, Math.sin(angle) * 980);
    scene.add(block);
  }

  const standMat = new THREE.MeshStandardMaterial({ color: 0x243044, roughness: 0.8 });
  const stand = new THREE.Mesh(new THREE.BoxGeometry(8, 4.5, 42), standMat);
  const standOffset = start.width / 2 + 9;
  stand.position.set(
    start.x + start.rx * standOffset + start.tx * 12,
    2.25,
    start.z + start.rz * standOffset + start.tz * 12,
  );
  stand.rotation.y = Math.atan2(start.tx, start.tz);
  stand.castShadow = true;
  scene.add(stand);
}

export function sampleAtDistance(track, distance) {
  const { samples, length } = track;
  let d = ((distance % length) + length) % length;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].dist < d) lo = mid + 1;
    else hi = mid;
  }
  const i1 = lo % samples.length;
  const i0 = (i1 - 1 + samples.length) % samples.length;
  const a = samples[i0];
  const b = samples[i1];
  let span = b.dist - a.dist;
  if (span <= 0) span += length;
  let t = (d - a.dist) / span;
  if (a.dist > d) t = (d + length - a.dist) / span;
  t = Math.max(0, Math.min(1, t));
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    tx: a.tx,
    tz: a.tz,
    rx: a.rx,
    rz: a.rz,
    width: a.width,
    dist: d,
    index: i0,
    curvature: a.curvature,
  };
}

export function poseOnTrack(track, distance, lane) {
  const sample = sampleAtDistance(track, distance);
  return {
    x: sample.x + sample.rx * lane,
    z: sample.z + sample.rz * lane,
    yaw: Math.atan2(sample.tx, sample.tz),
    dist: sample.dist,
    index: sample.index,
  };
}

export function nearestSample(track, x, z, hint = 0) {
  const { samples } = track;
  const n = samples.length;
  const base = ((hint % n) + n) % n;
  let best = base;
  let bestD = Infinity;
  for (let k = -50; k <= 50; k += 1) {
    const i = (base + k + n) % n;
    const d = (samples[i].x - x) ** 2 + (samples[i].z - z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  if (bestD > 1600) {
    for (let i = 0; i < n; i += 1) {
      const d = (samples[i].x - x) ** 2 + (samples[i].z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  }
  return best;
}
