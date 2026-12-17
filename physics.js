/* ------------------------------------------------------------------ */
/*  Constants                                                         */
/* ------------------------------------------------------------------ */
const WHEEL_R = 0.34;
const G = 9.81;
const AIR_DENSITY = 1.225;

/* ------------------------------------------------------------------ */
/*  Tiny utilities                                                    */
/* ------------------------------------------------------------------ */
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function buildGearRatios(topMps, redline, finalDrive) {
  const topGear = (redline / 9.549296) * WHEEL_R / topMps / finalDrive;
  const relative = [3.55, 2.28, 1.66, 1.29, 1.05, 0.88, 0.74];
  const scale = topGear / relative[relative.length - 1];
  return relative.map((ratio) => ratio * scale);
}

/* Torque curve interpolation (Nm vs rpm). */
function getTorque(spec, rpm) {
  if (!spec.torqueCurve || spec.torqueCurve.length === 0) return spec.torqueNm;
  const curve = spec.torqueCurve;
  if (rpm <= curve[0].rpm) return curve[0].torque;
  if (rpm >= curve[curve.length - 1].rpm) return curve[curve.length - 1].torque;
  for (let i = 0; i < curve.length - 1; i += 1) {
    const p1 = curve[i];
    const p2 = curve[i + 1];
    if (rpm >= p1.rpm && rpm <= p2.rpm) {
      const t = (rpm - p1.rpm) / (p2.rpm - p1.rpm);
      return p1.torque + t * (p2.torque - p1.torque);
    }
  }
  return spec.torqueNm;
}

/* ------------------------------------------------------------------ */
/*  Car state                                                         */
/* ------------------------------------------------------------------ */
export function createState(spec, pose) {
  const wheelbase = spec.wheelbase;
  const frontBias = spec.frontBias;
  return {
    spec,
    x: pose.x,
    z: pose.z,
    yaw: pose.yaw,
    vx: 0,          // longitudinal m/s
    vy: 0,          // lateral m/s
    yawRate: 0,
    gear: 1,
    gears: buildGearRatios(spec.topKmh / 3.6, spec.redline, spec.finalDrive),
    shiftTimer: 0,
    justShifted: false,
    rpm: 900,
    wheelAngle: 0,
    ax: 0,
    ay: 0,
    slip: 0,
    mu: spec.mu,
    downforce: 0,
    a: (1 - frontBias) * wheelbase,   // CG to front axle
    b: frontBias * wheelbase,         // CG to rear axle
    inertia: spec.mass * (wheelbase * 0.42) ** 2,
    topMps: spec.topKmh / 3.6,
    // Damage / wear / systems
    damage: 0,
    tireWear: { fl: 0, fr: 0, rl: 0, rr: 0 },
    engineTemp: 90,      // celsius
    brakeTemp: [100, 100, 100, 100],
    fuel: 100,
    // Drafting
    draft: 0,
  };
}

/* ------------------------------------------------------------------ */
/*  Vehicle step (per dt seconds, fixed substep)                      */
/* ------------------------------------------------------------------ */
export function stepVehicle(state, input, dt, muScale = 1, powerScale = 1) {
  const spec = state.spec;
  const throttle = input.throttle;
  const brake = input.brake;
  const handbrake = input.handbrake;
  const tc = input.tc && !handbrake;
  state.justShifted = false;
  state.shiftTimer = Math.max(0, state.shiftTimer - dt);

  const speed = Math.abs(state.vx);
  if (speed < 1.6) state.gear = 1;
  const ratio = state.gears[state.gear - 1];

  /* ---- Engine RPM from road speed (with launch clutch slip in 1st) ---- */
  let rpm = (speed / WHEEL_R) * ratio * spec.finalDrive * 9.549296;
  if (state.gear === 1 && speed < 5 && throttle > 0.05) {
    const launchRpm = 900 + throttle * spec.redline * 0.40;
    rpm = Math.max(rpm, launchRpm * (1 - speed / 5) + rpm * (speed / 5));
  }

  /* ---- Auto-shift ---- */
  if (state.shiftTimer <= 0 && speed > 2 && state.vx >= 0) {
    if (state.gear < state.gears.length && rpm > spec.redline * 0.96 && throttle > 0.4) {
      state.gear += 1;
      state.shiftTimer = 0.18;
      state.justShifted = true;
      rpm = (speed / WHEEL_R) * state.gears[state.gear - 1] * spec.finalDrive * 9.549296;
    } else if (state.gear > 1 && rpm < spec.redline * 0.34) {
      state.gear -= 1;
      state.shiftTimer = 0.14;
      state.justShifted = true;
      rpm = (speed / WHEEL_R) * state.gears[state.gear - 1] * spec.finalDrive * 9.549296;
    }
  }
  state.rpm = Math.max(900, Math.min(rpm, spec.redline));

  const liveRatio = state.gears[state.gear - 1];

  /* ---- Tyre grip: compound × weather × wear ---- */
  const compound = input.compound || "soft";
  const weather = input.weather || "dry";
  const baseMu = spec.mu;
  const weatherMu = weather === "wet" ? 0.62 : 1.0;
  const compoundMu = { soft: 1.06, medium: 1.0, hard: 0.94 }[compound] ?? 1.0;
  const wearFactor = 1 - ((state.tireWear.rl + state.tireWear.rr) * 0.5) * 0.22;
  const mu = baseMu * weatherMu * compoundMu * wearFactor * muScale;
  state.mu = mu;

  /* ---- Steering: speed-sensitive, good turning lock ---- */
  const maxSteer = 0.46 / (1 + speed * 0.042);
  const delta = input.steer * maxSteer;
  state.wheelAngle = delta;

  /* ---- Slip angles (bicycle model) ---- */
  const vxSafe = Math.max(1.2, Math.abs(state.vx));
  const af = Math.atan2(state.vy + state.yawRate * state.a, vxSafe) - delta;
  const ar = Math.atan2(state.vy - state.yawRate * state.b, vxSafe);
  state.slip = state.vx < -0.1 ? 0 : Math.max(Math.abs(af), Math.abs(ar));

  /* ---- Mild high-speed understeer ---- */
  const understeer = 1 - Math.min(0.22, speed * 0.0025);

  /* ---- Load transfer: longitudinal + lateral (in G's, clamped positive) ---- */
  const h = spec.height * 0.45;
  const longG = clamp((state.ax || 0) / G, -2.5, 2.5);
  const latG = clamp((state.ay || 0) / G, -2.5, 2.5);
  const longTransfer = (spec.mass * G * h * longG) / spec.wheelbase;

  const nFrontStatic = spec.mass * G * spec.frontBias;
  const nRearStatic = spec.mass * G * (1 - spec.frontBias);
  const minWheelLoad = spec.mass * G * 0.08;
  const maxWheelLoad = spec.mass * G * 1.4;

  const nFront = clamp(nFrontStatic - longTransfer, minWheelLoad, maxWheelLoad);
  const nRear = clamp(nRearStatic + longTransfer, minWheelLoad, maxWheelLoad);
  const latLoadFactor = 1 - Math.min(0.28, Math.abs(latG) * 0.12);

  /* ---- Aerodynamics: drag + speed-dependent downforce ---- */
  const cd = spec.cd;
  const area = spec.area;
  const dragK = 0.5 * AIR_DENSITY * cd * area;
  const draftReduction = 1 - state.draft * 0.45;   // slipstream cuts drag up to 45%
  const aeroDrag = dragK * state.vx * Math.abs(state.vx) * draftReduction;

  /* Downforce in Newtons, quadratic in speed; split front/rear by aero bias */
  const damageAero = 1 - (state.damage / 100) * 0.12;
  const downforce = 0.5 * AIR_DENSITY * (spec.downforceCd ?? 1.4) * area * state.vx * state.vx * damageAero;
  state.downforce = downforce;
  const dfFront = downforce * (spec.aeroBias ?? 0.4);
  const dfRear = downforce * (1 - (spec.aeroBias ?? 0.4));
  const nFrontAero = nFront + dfFront;
  const nRearAero = nRear + dfRear;

  const rearMu = handbrake ? mu * 0.28 : mu * 1.08;
  const cfA = (nFrontAero * mu) / 0.085;
  const crA = (nRearAero * mu * 1.12 * latLoadFactor) / (handbrake ? 0.45 : 0.085);
  let fyFront = clamp(-cfA * af, -mu * nFrontAero, mu * nFrontAero) * understeer;
  let fyRear = clamp(-crA * ar, -rearMu * nRearAero, rearMu * nRearAero);

  /* ---- Powertrain ---- */
  const currentRpm = state.rpm;
  const lowEndMul = (() => {
    const u = clamp(Math.max(currentRpm, 1100) / spec.redline, 0, 1);
    return u < 0.3 ? 1 + (spec.lowEnd - 1) * (1 - u / 0.3) : 1;
  })();

  let drive = 0;
  const damagePower = 1 - (state.damage / 100) * 0.15;
  if (throttle > 0) {
    const engineTorque = getTorque(spec, currentRpm);
    drive = (throttle * engineTorque * lowEndMul * liveRatio * spec.finalDrive * 0.94 * powerScale * damagePower) / WHEEL_R;
    if (state.shiftTimer > 0.08) drive *= 0.45;   // shift interruption
    if (state.vx > state.topMps * powerScale) drive = 0;
  } else if (brake > 0 && state.vx <= 0.35) {
    const revTorque = spec.torqueNm * 0.85;
    drive = -(brake * revTorque * 3.4 * spec.finalDrive * 0.9) / WHEEL_R;
    if (state.vx < -10) drive = 0;
  }
  const rearGrip = nRearAero * (tc ? mu * 1.02 : mu * 1.28);
  drive = clamp(drive, -rearGrip, rearGrip);

  /* ---- Forces ---- */
  let fx = drive - fyFront * Math.sin(delta);
  fx -= aeroDrag;
  const rollingResistance = spec.mass * G * 0.016 * Math.sign(state.vx);
  if (Math.abs(state.vx) > 0.25) fx -= rollingResistance;
  if (throttle === 0 && brake === 0 && state.vx > 3) {
    fx -= (spec.torqueNm * 0.16 * liveRatio * spec.finalDrive) / WHEEL_R;            // engine braking
  }
  if (state.vx > 0.35 && brake > 0) {
    fx -= brake * spec.mass * G * spec.brakeG;
  } else if (state.vx < -0.35 && throttle > 0) {
    fx += throttle * spec.mass * G * spec.brakeG;
  }
  if (handbrake && state.vx > 1) fx -= spec.mass * 5.5;
  if (state.vx < -9) fx = Math.max(0, fx);
  fx = clamp(fx, -mu * spec.mass * G, mu * spec.mass * G);

  const fy = fyFront * Math.cos(delta) + fyRear;
  const longAccel = clamp(fx / spec.mass, -40, 40);
  const latAccel = clamp(fy / spec.mass, -40, 40);
  const ax = clamp(longAccel + state.yawRate * state.vy, -40, 40);
  const ay = clamp(latAccel - state.yawRate * state.vx, -40, 40);
  const yawAcc = (state.a * fyFront * Math.cos(delta) - state.b * fyRear) / state.inertia;

  state.vx += ax * dt;
  state.vy += ay * dt;
  state.yawRate += yawAcc * dt;

  /* Traction control / stability damping & reverse kinematics */
  if (state.vx < -0.1) {
    state.yawRate = (state.vx / spec.wheelbase) * Math.tan(delta);
    state.vy *= Math.exp(-8 * dt);
  } else if (state.vx < 3.5) {
    const blend = Math.max(0, state.vx) / 3.5;
    const kinematic = (state.vx / spec.wheelbase) * Math.tan(delta);
    state.yawRate = state.yawRate * blend + kinematic * (1 - blend);
    state.vy *= blend;
  } else if (tc) {
    state.vy *= Math.exp(-3.4 * dt);
    if (state.slip > 0.22) state.yawRate *= Math.exp(-2.8 * dt);
  }
  if (Math.abs(state.vx) < 0.12 && throttle === 0 && brake === 0) {
    state.vx = 0;
    state.vy *= 0.8;
    state.yawRate *= 0.8;
  }
  state.yaw += state.yawRate * dt;
  state.x += (Math.sin(state.yaw) * state.vx + Math.cos(state.yaw) * state.vy) * dt;
  state.z += (Math.cos(state.yaw) * state.vx - Math.sin(state.yaw) * state.vy) * dt;
  state.ax = longAccel;
  state.ay = latAccel;

  /* Defensive: clamp to finite values to prevent physics explosion */
  if (!Number.isFinite(state.vx)) state.vx = 0;
  if (!Number.isFinite(state.vy)) state.vy = 0;
  if (!Number.isFinite(state.yawRate)) state.yawRate = 0;
  if (!Number.isFinite(state.x)) state.x = 0;
  if (!Number.isFinite(state.z)) state.z = 0;
  if (!Number.isFinite(state.yaw)) state.yaw = 0;

  /* ---- Systems simulation: wear, temps, fuel (damage is collision-only) ---- */
  const compoundWear = { soft: 0.0022, medium: 0.0013, hard: 0.0007 }[compound] ?? 0.0013;
  const slipWear = 1 + Math.min(2.5, state.slip * 4);
  const activeFactor = speed > 1 ? 1 : 0;
  state.tireWear.rl = Math.min(1, state.tireWear.rl + dt * compoundWear * slipWear * activeFactor * (throttle > 0.5 ? 1.3 : 1));
  state.tireWear.rr = Math.min(1, state.tireWear.rr + dt * compoundWear * slipWear * activeFactor * (throttle > 0.5 ? 1.3 : 1));
  state.tireWear.fl = Math.min(1, state.tireWear.fl + dt * compoundWear * 0.7 * slipWear * activeFactor);
  state.tireWear.fr = Math.min(1, state.tireWear.fr + dt * compoundWear * 0.7 * slipWear * activeFactor);
  state.engineTemp = clamp(state.engineTemp + (throttle * 0.6 - 0.15) * dt, 70, 120);
  state.brakeTemp = state.brakeTemp.map((t, i) => {
    const b = brake > 0 ? (i < 2 ? 1 : 0.6) : -0.4;   // fronts work harder
    return clamp(t + b * dt, 80, 900);
  });
  state.fuel = Math.max(0, state.fuel - dt * 0.12 * throttle);

  if (!Number.isFinite(state.vx) || !Number.isFinite(state.x)) {
    state.vx = 0;
    state.vy = 0;
    state.yawRate = 0;
  }
}

/* ------------------------------------------------------------------ */
/*  Drafting / slipstream helper                                      */
/* ------------------------------------------------------------------ */
export function computeDraft(state, allCars, lookAhead = 25) {
  let draft = 0;
  const fx = Math.sin(state.yaw);
  const fz = Math.cos(state.yaw);
  for (const other of allCars) {
    if (other.state === state) continue;
    const dx = other.state.x - state.x;
    const dz = other.state.z - state.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1.5 || dist > lookAhead) continue;
    const forward = fx * dx + fz * dz;
    const side = fz * dx - fx * dz;
    if (forward > 2 && forward < lookAhead && Math.abs(side) < 2.2) {
      const d = 1 - forward / lookAhead;
      draft = Math.max(draft, d);
    }
  }
  return draft;
}
