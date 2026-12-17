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
  const edge = sample.width * 0.44;
  const offCenter = Math.abs(lateral) > edge;
  const steerLook = offCenter ? 7 + speed * 0.18 : 11 + speed * 0.24;
  const steerSteps = Math.max(3, Math.round(steerLook / spacing));
  const ahead = track.samples[(sampleIndex + steerSteps) % n];

  /* ---- Physics-based braking horizon & corner speed target ---- */
  const aggro = personality === "aggressive" ? 1.02 : personality === "conservative" ? 0.84 : 0.93;
  const weatherMu = (track.weather === "wet" || car.weather === "wet") ? 0.62 : 1.0;
  const compoundMu = { soft: 1.06, medium: 1.0, hard: 0.94 }[car.compound || "soft"] ?? 1.0;
  const mu = state.spec.mu * weatherMu * compoundMu * skill * aggro;
  const brakeDecel = Math.max(4.0, Math.min(state.spec.brakeG, mu) * 9.81 * 0.74);
  const horizonDist = (speed * speed) / (2 * brakeDecel) + 32;
  const brakeHorizon = Math.min(Math.floor(n / 3), Math.max(16, Math.round(horizonDist / spacing)));

  let cornerSpeed = Math.sqrt((mu * 9.81 * 0.62) / Math.max(sample.curvature, 0.0020));
  for (let k = 1; k <= brakeHorizon; k += 1) {
    const s = track.samples[(sampleIndex + k) % n];
    const d = k * spacing;
    const sCorner = Math.sqrt((mu * 9.81 * 0.62) / Math.max(s.curvature, 0.0020));
    const maxEntry = Math.sqrt(sCorner * sCorner + 2 * brakeDecel * d);
    if (maxEntry < cornerSpeed) cornerSpeed = maxEntry;
  }

  const topScale = car.aiTopScale ?? 0.95;
  const throttleCap = car.aiThrottleCap ?? 0.95;
  const straightSpeed = (state.spec.topKmh / 3.6) * topScale;
  let target = Math.min(straightSpeed, cornerSpeed);

  /* ---- Target point on track ---- */
  const targetX = offCenter ? ahead.x - ahead.rx * Math.sign(lateral) * 0.8 : ahead.x;
  const targetZ = offCenter ? ahead.z - ahead.rz * Math.sign(lateral) * 0.8 : ahead.z;
  const desired = Math.atan2(targetX - state.x, targetZ - state.z);
  let error = desired - state.yaw;
  error = Math.atan2(Math.sin(error), Math.cos(error));

  /* Responsive, smooth steering gain */
  const steerGain = 1.7 * (personality === "aggressive" ? 1.08 : 1);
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
      steer = clamp(steer + overtakeDir * avoidUrgency * 0.42 * aggro, -1, 1);

      if (forwardDist < 14 && state.vx > other.state.vx + 3) {
        target = Math.min(target, other.state.vx * 0.92);
      }
    }
  }

  /* Drafting: slipstream boost from computed state.draft */
  if (state.draft > 0.05 && state.vx > 15) {
    target *= 1 + state.draft * 0.06;
  }

  /* ---- Throttle / brake - smooth proportional control without coasting gap ---- */
  let throttle = 0;
  let brake = 0;

  /* Stuck / barrier-nose recovery */
  if (Math.abs(error) > 1.9 && state.vx < 3.5) {
    brake = 0.7;
    steer = -Math.sign(error || 1);
    return { throttle: 0, brake, steer, handbrake: false, tc: true };
  }

  const speedDiff = state.vx - target;
  if (speedDiff > 1.2) {
    brake = clamp((speedDiff - 0.6) / 14, 0, 1);
  } else {
    throttle = clamp((0.35 + (target - state.vx) / 10) * throttleCap, 0, throttleCap);
  }

  /* Edge recovery */
  if (offCenter) {
    if (state.vx > 20) brake = Math.max(brake, 0.35);
    throttle = Math.min(throttle, 0.55 * throttleCap);
  }

  return { throttle, brake, steer, handbrake: false, tc: true };
}
