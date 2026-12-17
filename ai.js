export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/* ------------------------------------------------------------------ */
/*  AI driver with personalities – smooth, competent, not twitchy     */
/* ------------------------------------------------------------------ */
export function aiInput(car, track, sampleIndex, lateral, allCars = []) {
  const n = track.samples.length;
  const sample = track.samples[sampleIndex];
  const state = car.state;
  const spacing = track.length / n;
  const speed = Math.max(0, state.vx);
  const personality = car.personality || "balanced";
  const skill = clamp(car.skill || 1, 0.5, 1.2);

  /* ---- Steering look-ahead: smooth target point on track ---- */
  const edge = sample.width * 0.45;
  const offCenter = Math.abs(lateral) > edge;
  const steerLook = offCenter ? 7 + speed * 0.20 : 12 + speed * 0.30;
  const steerSteps = Math.max(4, Math.round(steerLook / spacing));
  const ahead = track.samples[(sampleIndex + steerSteps) % n];

  /* ---- Corner speed target with skill-based safety margin ---- */
  const brakeHorizon = Math.max(16, Math.round((32 + speed * 1.3) / spacing));
  let maxCurv = sample.curvature;
  for (let k = 1; k <= brakeHorizon; k += 1) {
    const s = track.samples[(sampleIndex + k) % n];
    if (s.curvature > maxCurv) maxCurv = s.curvature;
  }

  /* Personality affects corner aggression */
  const aggro = personality === "aggressive" ? 1.05 : personality === "conservative" ? 0.70 : 0.88;
  const mu = state.spec.mu * skill * aggro;
  const cornerSpeed = Math.sqrt((mu * 9.81 * 0.62) / Math.max(maxCurv, 0.0022));

  const topScale = car.aiTopScale ?? 0.96;
  const straightSpeed = (state.spec.topKmh / 3.6) * topScale * skill * 0.9;
  let target = Math.min(straightSpeed, cornerSpeed);

  /* ---- Target point on track ---- */
  const targetX = offCenter ? ahead.x - ahead.rx * Math.sign(lateral) * 0.8 : ahead.x;
  const targetZ = offCenter ? ahead.z - ahead.rz * Math.sign(lateral) * 0.8 : ahead.z;
  const desired = Math.atan2(targetX - state.x, targetZ - state.z);
  let error = desired - state.yaw;
  error = Math.atan2(Math.sin(error), Math.cos(error));

  /* Smoother steering gain - less twitchy */
  const steerGain = 1.5 * (personality === "aggressive" ? 1.1 : 1);
  let steer = clamp(error * steerGain, -1, 1);

  /* ---- Collision avoidance & overtaking - smoother, gentler ---- */
  for (const other of allCars) {
    if (other === car) continue;
    const dx = other.state.x - state.x;
    const dz = other.state.z - state.z;
    const forwardDist = Math.sin(state.yaw) * dx + Math.cos(state.yaw) * dz;
    const sideDist = Math.cos(state.yaw) * dx - Math.sin(state.yaw) * dz;

    if (forwardDist > 0.5 && forwardDist < 26 && Math.abs(sideDist) < 4.0) {
      const overtakeDir = sideDist >= 0 ? -1 : 1;
      const avoidUrgency = 1 - forwardDist / 26;
      steer = clamp(steer + overtakeDir * avoidUrgency * 0.40 * aggro, -1, 1);

      if (forwardDist < 16 && state.vx > other.state.vx + 3) {
        target = Math.min(target, other.state.vx * 0.90);
      }
    }
  }

  /* ---- Throttle / brake - smooth progressive control ---- */
  let throttle = 0;
  let brake = 0;

  const speedDiff = state.vx - target;
  if (speedDiff > 1.5) {
    brake = clamp(speedDiff / 16, 0, 1);
  } else if (speedDiff < -1.5) {
    throttle = clamp((0.20 + (target - state.vx) / 14) * 0.90, 0, 0.90);
  }

  /* Edge recovery */
  if (offCenter) {
    if (state.vx > 20) brake = Math.max(brake, 0.45);
    throttle = Math.min(throttle, 0.55);
  }

  /* Drafting: small slipstream boost when behind another car */
  const player = allCars.find((c) => c.isPlayer);
  if (player && state.vx > 15) {
    const fx = Math.sin(state.yaw);
    const fz = Math.cos(state.yaw);
    const dx = player.state.x - state.x;
    const dz = player.state.z - state.z;
    const dist = Math.hypot(dx, dz);
    const forward = fx * dx + fz * dz;
    if (dist < 35 && forward > 3 && forward < 22) {
      target *= 1.05;
    }
  }

  return { throttle, brake, steer, handbrake: false, tc: true };
}
