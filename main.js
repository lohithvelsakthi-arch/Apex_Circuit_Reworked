/* ========================================================================
   Apex Circuit — Enhanced (Robust Rework)
   Debug logging + defensive error handling throughout
   ======================================================================== */

/* ---------- Debug ---------- */
let debugLines = ["Initializing...", "Loading modules...", "Ready."];
function dbg(msg, isError) {
  const line = (new Date().toLocaleTimeString().split(' ')[0]) + " " + msg;
  debugLines.push(line);
  if (debugLines.length > 12) debugLines.shift();
  try {
    const debugEl = document.getElementById("debug");
    if (isError && debugEl) debugEl.classList.add("has-error");
    const els = [];
    for (let i = 1; i <= 12; i += 1) {
      const el = document.getElementById("dbg-" + i);
      if (el) els.push(el);
    }
    for (let i = 0; i < els.length; i += 1) {
      const idx = debugLines.length - els.length + i;
      if (idx >= 0 && idx < debugLines.length) {
        els[i].textContent = debugLines[idx];
        els[i].className = "debug-line" + (isError ? " debug-error" : "");
      }
    }
  } catch (e) {}
  if (isError) console.error("[ERR] " + msg);
  else console.log("[DBG] " + msg);
}

function safe(fn, label, fallback) {
  return function(...args) {
    try { return fn.apply(this, args); }
    catch (e) { dbg(label + " failed: " + e.message, true); return fallback; }
  };
}

/* ---------- Imports ---------- */
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { gridOrder } from "./cars.js";
import { createState, stepVehicle, computeDraft } from "./physics.js";
import { createTrack, nearestSample, poseOnTrack } from "./track.js";
import { createCarVisual, updateCarVisual, createSmokeSystem } from "./carVisual.js";
import { aiInput } from "./ai.js";
import { createAudio } from "./audio.js";

/* ---------- Constants ---------- */
const LAPS = 1;
const DRIVERS = ["Adler", "Costa", "Berg", "Iyer", "Nwosu", "Sato"];
const SKILL = [0.95, 0.93, 0.94, 0.92, 0.91, 0.90];
const DIFFICULTIES = {
  easy: { label: "Easy", skillScale: 0.80, topScale: 0.82, throttleCap: 0.84, powerScale: 0.85 },
  medium: { label: "Medium", skillScale: 0.94, topScale: 0.95, throttleCap: 0.95, powerScale: 0.96 },
  hard: { label: "Hard", skillScale: 1.03, topScale: 1.04, throttleCap: 1.0, powerScale: 1.06 },
};

/* ---------- DOM refs (safe) ---------- */
const $ = (id) => document.getElementById(id);
const menu = $("menu");
const hud = $("hud");
const roster = $("roster");
const dossier = $("dossier");
const difficultyGroup = $("difficulty");
const startBtn = $("start");
const raceAgainBtn = $("race-again");
const againBtn = $("again");
const countdownEl = $("countdown");
const pauseEl = $("pause");
const finishEl = $("finish");
const bootEl = $("boot");
const mapCanvas = $("map");
const telemetryEl = $("telemetry");

/* ---------- State ---------- */
const keys = new Set();
const audio = createAudio();
let selected = 0;
let difficulty = "medium";
let compound = "soft";
let weather = "dry";
let mode = "menu";
let traction = true;
let muted = false;
let cameraMode = 0;
let showTelemetry = false;
let menuAngle = 0.8;
let raceTime = 0;
let score = 0;
let countdown = 0;
let countdownBeepStage = -1;
let goBannerTimer = 0;
let racers = [];
let track = null;
let skyUniforms = null;
let mapProj = null;
let mapCtx = null;
let ring = null;
let sun = null;
let camera = null;
let renderer = null;
let scene = null;
let smoke = null;
const gamepads = {};
let gamepadConnected = false;

/* ---------- Audio unlock ---------- */
function unlockAudio() { try { audio.unlock(); } catch (e) {} }

/* ---------- Boot ---------- */
function boot() {
  dbg("Boot: step 1 - scene");
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xc5d4e4, 140, 980);

  camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.1, 2800);

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  document.body.prepend(renderer.domElement);

  skyUniforms = {
    uTop: { value: new THREE.Color(0.31, 0.52, 0.78) },
    uHor: { value: new THREE.Color(0.93, 0.78, 0.64) },
  };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1900, 28, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: skyUniforms,
      vertexShader: "varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: "uniform vec3 uTop; uniform vec3 uHor; varying vec3 vP; void main(){ float h=normalize(vP).y; gl_FragColor=vec4(mix(uHor, uTop, smoothstep(-0.02,0.45,h)),1.0); }",
    }),
  );
  scene.add(sky);

  scene.add(new THREE.HemisphereLight(0xd5e4f5, 0x3d5c34, 0.9));
  scene.add(new THREE.AmbientLight(0xffffff, 0.22));
  sun = new THREE.DirectionalLight(0xfff3df, 3.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -70;
  sun.shadow.camera.right = 70;
  sun.shadow.camera.top = 70;
  sun.shadow.camera.bottom = -70;
  sun.shadow.camera.near = 8;
  sun.shadow.camera.far = 260;
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  const pmrem = new THREE.PMREMGenerator(renderer);
  try { scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; } catch (e) { dbg("Env map failed: " + e.message); }

  dbg("Boot: step 2 - track");
  applyWeatherTrack(weather);
  dbg("Boot: step 3 - map");
  if (mapCanvas) {
    mapCanvas.width = 210;
    mapCanvas.height = 210;
    mapCtx = mapCanvas.getContext("2d");
  }

  const rosterCars = gridOrder();
  const slots = [
    { back: 18, lane: -2.35 }, { back: 18, lane: 2.35 },
    { back: 28, lane: -2.35 }, { back: 28, lane: 2.35 },
    { back: 38, lane: -2.35 }, { back: 38, lane: 2.35 },
  ];
  racers = rosterCars.map((spec, index) => {
    const pose = poseOnTrack(track, track.length - slots[index].back, slots[index].lane);
    const visual = createCarVisual(spec, index + 1);
    scene.add(visual.root);
    return {
      spec, driver: DRIVERS[index], skill: SKILL[index], number: index + 1,
      backOffset: slots[index].back, pose,
      state: createState(spec, pose), visual,
      hint: pose.index, progress: pose.dist,
      raceDistance: -slots[index].back, travel: 0, canLap: false,
      laps: 0, lapTimes: [], lastLap: null, bestLap: Infinity,
      lapStart: 0, finishTime: null, topSpeedKmh: 0, acc: 0,
      isPlayer: false, personality: spec.personality, carRef: null,
    };
  });
  for (const car of racers) car.carRef = car.state;

  ring = new THREE.Mesh(
    new THREE.TorusGeometry(2.5, 0.045, 8, 40),
    new THREE.MeshBasicMaterial({ color: 0xf0a202 }),
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.08;
  scene.add(ring);

  dbg("Boot: step 5 - smoke + menu");
  smoke = createSmokeSystem();
  scene.add(smoke.points);
  buildMenu(rosterCars);

  // Event listeners
  window.addEventListener("resize", onResize);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("pointerdown", unlockAudio);
  window.addEventListener("blur", () => keys.clear());
  renderer.domElement.addEventListener("click", () => window.focus());

  startBtn.addEventListener("click", () => beginRace());
  raceAgainBtn.addEventListener("click", () => beginRace());
  againBtn.addEventListener("click", returnToGarage);
  const pauseResumeBtn = $("pause-resume");
  const pauseRestartBtn = $("pause-restart");
  const pauseGarageBtn = $("pause-garage");
  if (pauseResumeBtn) pauseResumeBtn.addEventListener("click", togglePause);
  if (pauseRestartBtn) pauseRestartBtn.addEventListener("click", () => beginRace());
  if (pauseGarageBtn) pauseGarageBtn.addEventListener("click", returnToGarage);

  difficultyGroup.querySelectorAll("button[data-diff]").forEach((btn) => {
    btn.addEventListener("click", () => {
      difficulty = btn.dataset.diff;
      setSelected(difficultyGroup, btn);
    });
  });
  document.querySelectorAll("button[data-compound]").forEach((btn) => {
    btn.addEventListener("click", () => {
      compound = btn.dataset.compound;
      setSelected(btn.parentElement, btn);
    });
  });
  document.querySelectorAll("button[data-weather]").forEach((btn) => {
    btn.addEventListener("click", () => {
      weather = btn.dataset.weather;
      setSelected(btn.parentElement, btn);
      applyWeatherTrack(weather);
    });
  });

  window.addEventListener("gamepadconnected", (e) => {
    gamepads[e.gamepad.index] = e.gamepad;
    gamepadConnected = true;
    bootEl.textContent = "Gamepad: " + e.gamepad.id;
    setTimeout(() => { bootEl.textContent = ""; }, 2000);
  });
  window.addEventListener("gamepaddisconnected", (e) => {
    delete gamepads[e.gamepad.index];
    gamepadConnected = Object.keys(gamepads).length > 0;
  });

  renderer.setAnimationLoop(frame);
  bootEl.classList.add("done");
  dbg("Boot complete. Ready to race.");
}

function applyWeatherTrack(nextWeather) {
  if (track && track.weather === nextWeather) return;
  if (track && track.group) {
    track.group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m.map) m.map.dispose();
          m.dispose();
        }
      }
    });
    scene.remove(track.group);
  }
  const isWet = nextWeather === "wet";
  if (scene.fog) {
    scene.fog.color.setHex(isWet ? 0x7d8d9e : 0xc5d4e4);
    scene.fog.near = isWet ? 110 : 140;
    scene.fog.far = isWet ? 740 : 980;
  }
  if (skyUniforms) {
    skyUniforms.uTop.value.setRGB(isWet ? 0.25 : 0.31, isWet ? 0.33 : 0.52, isWet ? 0.42 : 0.78);
    skyUniforms.uHor.value.setRGB(isWet ? 0.55 : 0.93, isWet ? 0.62 : 0.78, isWet ? 0.68 : 0.64);
  }
  track = createTrack(scene, nextWeather);
  mapProj = mapProjection(track);
}

function setSelected(group, activeBtn) {
  group.querySelectorAll("button").forEach((b) => {
    const active = b === activeBtn;
    b.classList.toggle("selected", active);
    b.setAttribute("aria-pressed", String(active));
  });
}

/* ---------- Menu ---------- */
function buildMenu(rosterCars) {
  roster.innerHTML = "";
  rosterCars.forEach((car, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "car-card" + (index === selected ? " selected" : "");
    const hex = car.color.toString(16).padStart(6, "0");
    button.innerHTML = `<i class="swatch" style="background:#${hex}"></i>
      <span><strong>${car.make} ${car.model}</strong><span>${car.layout}</span></span>
      <em>P${index + 1}</em>`;
    button.addEventListener("click", () => { selected = index; buildMenu(rosterCars); });
    roster.appendChild(button);
  });
  const car = rosterCars[selected];
  const rows = [
    ["Power", car.powerLabel],
    ["Torque", car.torqueNm + " Nm"],
    ["Mass", car.mass.toLocaleString() + " kg " + car.massNote],
    ["0-100", car.zeroToHundred.toFixed(1) + " s"],
    ["Top speed", car.topKmh + " km/h"],
    ["Layout", car.layout],
    ["Size", car.length.toFixed(2) + " × " + car.width.toFixed(2) + " × " + car.height.toFixed(2) + " m"],
    ["Personality", car.personality.charAt(0).toUpperCase() + car.personality.slice(1)],
  ];
  dossier.innerHTML = rows.map(([label, value], i) =>
    `<div class="${i > 5 ? 'wide' : ''}"><span>${label}</span><strong>${value}</strong></div>`).join("");
}

/* ---------- Input ---------- */
function registerKey(code, key, active) {
  if (code) { if (active) keys.add(code); else keys.delete(code); }
  if (key) {
    const k = key.toLowerCase();
    if (active) { keys.add(key); keys.add(k); }
    else { keys.delete(key); keys.delete(k); }
  }
}

function onKeyDown(event) {
  registerKey(event.code, event.key, true);
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(event.code)) event.preventDefault();
  audio.unlock();
  if ((event.code === "Enter" || event.key === "Enter") && mode === "menu") {
    event.preventDefault();
    beginRace();
  }
  if ((event.code === "KeyC" || event.key === "c") && mode !== "menu") cameraMode = (cameraMode + 1) % 3;
  if ((event.code === "KeyT" || event.key === "t") && mode !== "menu") {
    traction = !traction;
    const tcEl = $("tc");
    if (tcEl) {
      tcEl.textContent = traction ? "TC ON" : "TC OFF";
      tcEl.classList.toggle("off", !traction);
    }
  }
  if (event.code === "KeyM" || event.key === "m") muted = !audio.toggle();
  if ((event.code === "KeyR" || event.key === "r") && mode === "race") resetPlayer();
  if ((event.code === "Escape" || event.key === "Escape") && (mode === "race" || mode === "paused")) togglePause();
  if ((event.code === "KeyV" || event.key === "v") && mode !== "menu") {
    showTelemetry = !showTelemetry;
    telemetryEl.classList.toggle("hidden", !showTelemetry);
  }
  if (event.code === "F9" || event.code === "Backquote") {
    const debugEl = $("debug");
    if (debugEl) debugEl.classList.toggle("visible");
  }
  if (mode === "menu" && /^Digit[1-6]$/.test(event.code)) {
    selected = Number(event.code.slice(5)) - 1;
    buildMenu(gridOrder());
  }
}

function onKeyUp(event) { registerKey(event.code, event.key, false); }

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

/* ---------- Gamepad ---------- */
function readGamepad() {
  if (!gamepadConnected) return null;
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (let i = 0; i < pads.length; i += 1) {
    const pad = pads[i];
    if (pad) { gamepads[i] = pad; return pad; }
  }
  return null;
}

function gamepadInput() {
  const pad = readGamepad();
  if (!pad) return null;
  const dz = 0.15;
  const rawSteer = pad.axes[0] ?? 0;
  const steer = Math.abs(rawSteer) > dz ? rawSteer : 0;
  let throttle = 0;
  let brake = 0;
  if (pad.mapping === "standard" || pad.buttons.length >= 8) {
    throttle = pad.buttons[7] ? pad.buttons[7].value : 0;
    brake = pad.buttons[6] ? pad.buttons[6].value : 0;
  } else if (pad.axes.length >= 6) {
    throttle = (1 - pad.axes[5]) / 2;
    brake = (1 - pad.axes[2]) / 2;
  }
  const handbrake = !!(pad.buttons[1] && pad.buttons[1].pressed);
  if (steer === 0 && throttle < 0.05 && brake < 0.05 && !handbrake) return null;
  return {
    steer,
    throttle: Math.max(0, Math.min(1, throttle)),
    brake: Math.max(0, Math.min(1, brake)),
    handbrake,
    tc: traction,
  };
}

function isDown(...names) { for (const n of names) { if (keys.has(n)) return true; } return false; }

function playerInput() {
  const gp = gamepadInput();
  if (gp) return {
    throttle: gp.throttle, brake: gp.brake, steer: -gp.steer,
    handbrake: gp.handbrake, tc: gp.tc, compound, weather,
  };

  let steer = 0;
  if (isDown("KeyA", "ArrowLeft", "a", "A")) steer += 1;
  if (isDown("KeyD", "ArrowRight", "d", "D")) steer -= 1;
  return {
    throttle: isDown("KeyW", "ArrowUp", "w", "W") ? 1 : 0,
    brake: isDown("KeyS", "ArrowDown", "s", "S") ? 1 : 0,
    steer, handbrake: isDown("Space", " "), tc: traction, compound, weather,
  };
}

function playerThrottle() {
  const gp = gamepadInput();
  if (gp) return gp.throttle;
  return isDown("KeyW", "ArrowUp", "w", "W") ? 1 : 0;
}

/* ---------- Race flow ---------- */
function beginRace() {
  dbg("beginRace: starting countdown");
  audio.unlock();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  window.focus();
  applyWeatherTrack(weather);
  if (smoke && smoke.clear) smoke.clear();
  const cfg = DIFFICULTIES[difficulty] || DIFFICULTIES.medium;
  racers.forEach((car, index) => {
    placeCar(car, car.pose);
    car.isPlayer = index === selected;
    car.driver = car.isPlayer ? "You" : DRIVERS[index];
    car.skill = SKILL[index] * cfg.skillScale;
    car.aiTopScale = cfg.topScale;
    car.aiThrottleCap = cfg.throttleCap;
    car.aiPowerScale = cfg.powerScale;
    car.compound = compound;
    car.weather = weather;
    car.crashCooldown = 0;
  });
  mode = "countdown";
  score = 0;
  countdown = 3.0;
  countdownBeepStage = -1;
  goBannerTimer = 0;
  raceTime = 0;
  menu.style.display = 'none';
  hud.style.display = 'block';
  if (mapCanvas) mapCanvas.style.display = 'block';
  finishEl.style.display = 'none';
  pauseEl.style.display = 'none';
  countdownEl.style.display = 'block';
  telemetryEl.classList.toggle("hidden", !showTelemetry);
  const tcEl = $("tc");
  if (tcEl) {
    tcEl.textContent = traction ? "TC ON" : "TC OFF";
    tcEl.classList.toggle("off", !traction);
  }
  ring.visible = false;

  const player = racers[selected];
  if (player) {
    const fx = Math.sin(player.state.yaw);
    const fz = Math.cos(player.state.yaw);
    camera.position.set(player.state.x - fx * 7.4, 2.45, player.state.z - fz * 7.4);
    camera.lookAt(player.state.x + fx * 7, 0.85, player.state.z + fz * 7);
    updateHud(player);
  }
  dbg("beginRace: mode=countdown, player=" + (player ? player.spec.model : "none"));
}

function returnToGarage() {
  mode = "menu";
  audio.silence();
  keys.clear();
  if (smoke && smoke.clear) smoke.clear();
  racers.forEach((car) => placeCar(car, car.pose));
  menu.style.display = '';
  hud.style.display = 'none';
  if (mapCanvas) mapCanvas.style.display = 'none';
  telemetryEl.classList.add("hidden");
  finishEl.style.display = 'none';
  pauseEl.style.display = 'none';
  countdownEl.style.display = 'none';
  ring.visible = true;
  buildMenu(gridOrder());
}

function placeCar(car, pose) {
  car.state = createState(car.spec, pose);
  car.hint = pose.index;
  car.progress = pose.dist;
  car.raceDistance = -car.backOffset;
  car.travel = 0;
  car.canLap = false;
  car.laps = 0;
  car.lapTimes = [];
  car.lastLap = null;
  car.bestLap = Infinity;
  car.lapStart = 0;
  car.finishTime = null;
  car.topSpeedKmh = 0;
  car.acc = 0;
}

function resetPlayer() {
  const car = racers.find((e) => e.isPlayer);
  if (!car) return;
  const index = nearestSample(track, car.state.x, car.state.z, car.hint);
  const sample = track.samples[index];
  car.state.x = sample.x;
  car.state.z = sample.z;
  car.state.yaw = Math.atan2(sample.tx, sample.tz);
  car.state.vx *= 0.25;
  car.state.vy = 0;
  car.state.yawRate = 0;
  car.hint = index;
  car.progress = sample.dist;
}

function togglePause() {
  if (mode === "race") {
    mode = "paused";
    keys.clear();
    goBannerTimer = 0;
    countdownEl.style.display = 'none';
    pauseEl.style.display = 'block';
    audio.silence();
  } else if (mode === "paused") {
    mode = "race";
    pauseEl.style.display = 'none';
  }
}

function finishRace() {
  mode = "finished";
  audio.silence();
  audio.playFinish();
  hud.style.display = 'none';
  if (mapCanvas) mapCanvas.style.display = 'none';
  telemetryEl.classList.add("hidden");
  pauseEl.style.display = 'none';
  countdownEl.style.display = 'none';

  const ranked = standings();
  const place = ranked.findIndex((c) => c.isPlayer) + 1;
  const player = racers.find((c) => c.isPlayer);
  const ordinals = ["1ST", "2ND", "3RD", "4TH", "5TH", "6TH"];
  const headline = place === 1 ? "Victory!" : place <= 3 ? "Podium Finish" : "Race Complete";
  const diffLabel = (DIFFICULTIES[difficulty] || DIFFICULTIES.medium).label;
  $("finish-title").textContent = "P" + place + " — " + headline;
  $("finish-badge").textContent = ordinals[place - 1] || "P" + place;
  $("finish-detail").textContent =
    player.spec.make + " " + player.spec.model + " · " + diffLabel + " · " +
    compound.charAt(0).toUpperCase() + compound.slice(1) + " tyres · " +
    weather.toUpperCase() + " · " + LAPS + (LAPS === 1 ? " Lap" : " Laps") + " · " +
    (track.length * LAPS / 1000).toFixed(2) + " km";

  const lapLabel = LAPS === 1 ? "Lap Time" : "Lap Splits";
  const lapSplits = player.lapTimes.length ? player.lapTimes.map(formatTime).join(" / ") : formatTime(raceTime);
  $("finish-stats").innerHTML = [
    ["Total Time", formatTime(raceTime)],
    ["Best Lap", formatTime(player.bestLap)],
    [lapLabel, lapSplits],
    ["Top Speed", Math.round(player.topSpeedKmh) + " km/h"],
    ["Damage", Math.round(player.state.damage) + "%"],
    ["Score", Math.round(score)],
  ].map(([l, v]) => `<div class="finish-stat"><span>${l}</span><strong>${v}</strong></div>`).join("");

  const leaderDist = ranked[0].raceDistance;
  $("results").innerHTML = ranked.map((car, index) => {
    const pos = index + 1;
    const swatch = "#" + car.spec.color.toString(16).padStart(6, "0");
    const bestText = formatTime(car.bestLap);
    let timeText;
    if (car.finishTime != null) timeText = formatTime(car.finishTime);
    else {
      const gapM = Math.max(0, leaderDist - car.raceDistance);
      const sp = Math.max(20, Math.abs(car.state.vx));
      timeText = "+" + (gapM / sp).toFixed(2) + "s";
    }
    const cls = "result-row" + (car.isPlayer ? " me" : "") + (pos <= 3 ? " p" + pos : "");
    return `<div class="${cls}">
      <span class="col-pos">P${pos}</span>
      <span class="result-driver"><i class="swatch" style="background:${swatch}"></i>
        <span><strong>${car.driver}</strong><small>${car.spec.make} ${car.spec.model}</small></span>
      </span>
      <span class="col-lap">${bestText}</span>
      <span class="col-time">${timeText}</span>
    </div>`;
  }).join("");
  finishEl.style.display = 'block';
}

/* ---------- Simulation ---------- */
let previous = performance.now();
function clockDelta(now) {
  const dt = (now - previous) / 1000;
  previous = now;
  return dt;
}

function frame(now) {
  const dt = Math.min(0.033, clockDelta(now));
  try {
    if (mode === "menu") {
      menuAngle += dt * 0.28;
      const car = racers[selected];
      camera.position.set(car.state.x + Math.sin(menuAngle) * 8.5, 2.15, car.state.z + Math.cos(menuAngle) * 8.5);
      camera.lookAt(car.state.x, 0.7, car.state.z);
      ring.position.x = car.state.x;
      ring.position.z = car.state.z;
    } else if (mode === "countdown") {
      countdown -= dt;
      const numeral = Math.max(0, Math.min(3, Math.ceil(countdown)));
      countdownEl.textContent = numeral > 0 ? String(numeral) : "GO";
      if (numeral !== countdownBeepStage && numeral >= 0 && numeral <= 3) {
        countdownBeepStage = numeral;
        audio.playCountdown(numeral);
      }
      const throttle = playerThrottle();
      const player = racers.find((c) => c.isPlayer);
      if (player) {
        const targetRpm = throttle ? player.spec.redline * (0.45 + 0.35 * throttle) : 900;
        player.state.rpm += (targetRpm - player.state.rpm) * Math.min(1, dt * 8);
      }
      audio.update(player ? player.state.rpm : 1500, throttle, 0, player ? player.spec.redline : 8500);
      if (countdown <= 0) {
        mode = "race";
        goBannerTimer = 0.65;
        countdownEl.textContent = "GO";
        if (countdownBeepStage !== 0) {
          countdownBeepStage = 0;
          audio.playCountdown(0);
        }
        raceTime = 0;
        racers.forEach((c) => { c.lapStart = 0; });
        dbg("Race started!");
      }
    } else if (mode === "race") {
      if (goBannerTimer > 0) {
        goBannerTimer -= dt;
        if (goBannerTimer <= 0) countdownEl.style.display = 'none';
      }
      raceTime += dt;
      simulate(dt);
      awardScore(dt);
    } else if (mode === "finished") {
      menuAngle += dt * 0.22;
      const player = racers.find((c) => c.isPlayer) || racers[selected];
      camera.position.set(player.state.x + Math.sin(menuAngle) * 9.5, 2.6, player.state.z + Math.cos(menuAngle) * 9.5);
      camera.lookAt(player.state.x, 0.75, player.state.z);
    }

    const focus = (mode === "menu" ? racers[selected] : racers.find((c) => c.isPlayer)) || racers[selected] || racers[0];
    if (focus && mode !== "menu" && mode !== "finished") chaseCamera(focus.state, dt);

    const smokeActive = smoke ? smoke.update(dt) : false;
    if (racers) {
      racers.forEach((car) => {
        if (car.visual && car.state) updateCarVisual(car.visual, car.state, dt, smoke);
      });
    }
    if (focus && sun) aimSun(focus.state.x, focus.state.z);
    if (mode !== "menu" && mode !== "finished" && focus) {
      updateHud(focus);
      if (mode === "race") {
        audio.update(focus.state.rpm, playerThrottle(), focus.state.slip, focus.spec.redline);
      }
    }
    if (smokeActive && smoke.draw) smoke.draw();
    renderer.render(scene, camera);
  } catch (e) {
    dbg("FRAME ERROR: " + e.message, true);
    bootEl.textContent = "Frame error: " + e.message;
    bootEl.classList.remove("done");
  }
}

function simulate(dt) {
  try {
    for (const car of racers) {
      try { car.state.draft = computeDraft(car.state, racers); } catch (e) { car.state.draft = 0; }
    }
    for (const car of racers) {
      try {
        car.crashCooldown = Math.max(0, (car.crashCooldown || 0) - dt);
        const index = nearestSample(track, car.state.x, car.state.z, car.hint);
        car.hint = index;
        const sample = track.samples[index];
        const lateral = (car.state.x - sample.x) * sample.rx + (car.state.z - sample.z) * sample.rz;
        const off = Math.abs(lateral) > sample.width / 2 + 0.15;
        const input = car.isPlayer ? playerInput() : aiInput(car, track, index, lateral, racers);
        input.compound = compound;
        input.weather = weather;
        car.acc += dt;
        const step = 1 / 120;
        let guard = 0;
        const pScale = car.isPlayer ? 1 : (car.aiPowerScale ?? 1);
        while (car.acc >= step && guard < 8) {
          stepVehicle(car.state, input, step, off ? 0.72 : 1, pScale);
          car.acc -= step;
          guard += 1;
          if (car.isPlayer && car.state.justShifted) { audio.playShift(); }
        }
        const postIdx = nearestSample(track, car.state.x, car.state.z, car.hint);
        car.hint = postIdx;
        const postSample = track.samples[postIdx];
        const postLateral = (car.state.x - postSample.x) * postSample.rx + (car.state.z - postSample.z) * postSample.rz;
        contain(car, postSample, postLateral);
        car.topSpeedKmh = Math.max(car.topSpeedKmh, Math.abs(car.state.vx) * 3.6);
        noteLap(car, postIdx);
      } catch (e) { dbg("Car sim error: " + e.message, true); }
    }
    separateCars();
    for (const car of racers) {
      try {
        const idx = nearestSample(track, car.state.x, car.state.z, car.hint);
        car.hint = idx;
        const sample = track.samples[idx];
        const lateral = (car.state.x - sample.x) * sample.rx + (car.state.z - sample.z) * sample.rz;
        contain(car, sample, lateral);
      } catch (e) { dbg("Contain error: " + e.message, true); }
    }
  } catch (e) { dbg("Simulate error: " + e.message, true); }
}

/* ---------- Collision & containment ---------- */
function contain(car, sample, lateral) {
  const wall = sample.width / 2 + 0.55;
  const absLat = Math.abs(lateral);
  if (absLat <= wall) return;
  const sign = Math.sign(lateral) || 1;
  const nx = sample.rx * sign;
  const nz = sample.rz * sign;
  const excess = absLat - (wall - 0.02);
  car.state.x -= nx * excess;
  car.state.z -= nz * excess;
  const yaw = car.state.yaw;
  const worldX = Math.sin(yaw) * car.state.vx + Math.cos(yaw) * car.state.vy;
  const worldZ = Math.cos(yaw) * car.state.vx - Math.sin(yaw) * car.state.vy;
  const outward = worldX * nx + worldZ * nz;
  if (outward > 0) {
    const bounce = outward * 1.25;
    const rx = (worldX - bounce * nx) * 0.9;
    const rz = (worldZ - bounce * nz) * 0.9;
    const trackYaw = Math.atan2(sample.tx, sample.tz);
    const yawDiff = Math.atan2(Math.sin(trackYaw - yaw), Math.cos(trackYaw - yaw));
    const newYaw = yaw + yawDiff * 0.16;
    car.state.yaw = newYaw;
    car.state.vx = rx * Math.sin(newYaw) + rz * Math.cos(newYaw);
    car.state.vy = rx * Math.cos(newYaw) - rz * Math.sin(newYaw);
    car.state.yawRate *= 0.25;
    if (outward > 2.0) {
      car.state.damage = Math.min(100, car.state.damage + outward * 1.5);
      if (car.isPlayer && (car.crashCooldown || 0) <= 0) {
        car.crashCooldown = 0.22;
        audio.playCrash(Math.min(1.4, outward / 12));
      }
    }
  }
}

/* ---------- Lap logic ---------- */
function noteLap(car, index) {
  const sample = track.samples[index];
  let ds = sample.dist - car.progress;
  let wrapped = false;
  if (ds < -track.length / 2) { ds += track.length; wrapped = true; }
  else if (ds > track.length / 2) { ds -= track.length; }
  car.progress = sample.dist;
  car.raceDistance += ds;
  if (ds > 0) car.travel += ds;
  if (wrapped && !car.canLap) car.travel = 0;
  if (!car.canLap && car.travel > track.length * 0.6) car.canLap = true;
  if (car.canLap && wrapped) {
    car.canLap = false; car.travel = 0; car.laps += 1;
    const lapTime = raceTime - car.lapStart;
    if (lapTime > 2) {
      car.lapTimes.push(lapTime); car.lastLap = lapTime;
      car.bestLap = Math.min(car.bestLap, lapTime);
    }
    if (car.laps >= LAPS && car.finishTime == null) car.finishTime = raceTime;
    car.lapStart = raceTime;
    if (car.isPlayer && car.laps >= LAPS) finishRace();
  }
}

/* ---------- Car-to-car physics ---------- */
function separateCars() {
  const minReq = 2.16;
  for (let i = 0; i < racers.length; i += 1) {
    for (let j = i + 1; j < racers.length; j += 1) {
      try {
        const carA = racers[i], carB = racers[j];
        const a = carA.state, b = carB.state;
        const fAx = Math.sin(a.yaw), fAz = Math.cos(a.yaw);
        const rAx = Math.cos(a.yaw), rAz = -Math.sin(a.yaw);
        const fBx = Math.sin(b.yaw), fBz = Math.cos(b.yaw);
        const rBx = Math.cos(b.yaw), rBz = -Math.sin(b.yaw);
        const discsA = [{ x: a.x + fAx * 1.35, z: a.z + fAz * 1.35 }, { x: a.x - fAx * 1.35, z: a.z - fAz * 1.35 }];
        const discsB = [{ x: b.x + fBx * 1.35, z: b.z + fBz * 1.35 }, { x: b.x - fBx * 1.35, z: b.z - fBz * 1.35 }];
        let minD = Infinity, pairA = null, pairB = null;
        for (const da of discsA) { for (const db of discsB) {
          const d = Math.hypot(db.x - da.x, db.z - da.z);
          if (d < minD) { minD = d; pairA = da; pairB = db; }
        }}
        if (minD >= minReq) continue;
        let dist = minD, dx = pairB.x - pairA.x, dz = pairB.z - pairA.z;
        if (dist < 0.001) { dx = 1; dz = 0; dist = 1; }
        const overlap = minReq - dist;
        const nx = dx / dist, nz = dz / dist;
        a.x -= nx * overlap * 0.52; a.z -= nz * overlap * 0.52;
        b.x += nx * overlap * 0.52; b.z += nz * overlap * 0.52;
        let vAx = fAx * a.vx + rAx * a.vy, vAz = fAz * a.vx + rAz * a.vy;
        let vBx = fBx * b.vx + rBx * b.vy, vBz = fBz * b.vx + rBz * b.vy;
        const relV = (vAx - vBx) * nx + (vAz - vBz) * nz;
        if (relV > 0) {
          const e = 0.52, mA = carA.spec.mass, mB = carB.spec.mass;
          const impulse = ((1 + e) * relV) / (1 / mA + 1 / mB);
          vAx -= (impulse / mA) * nx; vAz -= (impulse / mA) * nz;
          vBx += (impulse / mB) * nx; vBz += (impulse / mB) * nz;
          a.vx = vAx * fAx + vAz * fAz; a.vy = vAx * rAx + vAz * rAz;
          b.vx = vBx * fBx + vBz * fBz; b.vy = vBx * rBx + vBz * rBz;
          if (relV > 1.2) {
            const scale = Math.min(0.18, relV * 0.015);
            const torque = (nx * fAz - nz * fAx) * scale;
            a.yawRate = Math.max(-2.5, Math.min(2.5, a.yawRate - torque));
            b.yawRate = Math.max(-2.5, Math.min(2.5, b.yawRate + torque));
          }
          if ((carA.isPlayer || carB.isPlayer) && relV > 1.2) {
            const victim = carA.isPlayer ? carA : carB;
            victim.state.damage = Math.min(100, victim.state.damage + relV * 2);
            if ((victim.crashCooldown || 0) <= 0) {
              victim.crashCooldown = 0.22;
              audio.playCrash(Math.min(1.6, Math.max(0.3, relV / 10)));
            }
          }
        }
      } catch (e) { dbg("Car collision error: " + e.message, true); }
    }
  }
}

/* ---------- Standings & HUD ---------- */
function standings() {
  return [...racers].sort((a, b) => {
    if (a.finishTime != null && b.finishTime != null) return a.finishTime - b.finishTime;
    if (a.finishTime != null) return -1;
    if (b.finishTime != null) return 1;
    return b.raceDistance - a.raceDistance;
  });
}

/* ---------- Score ---------- */
function awardScore(dt) {
  const player = racers.find((c) => c.isPlayer);
  if (!player) return;
  const speed = Math.abs(player.state.vx) * 3.6;
  const ranked = standings();
  const pos = ranked.findIndex((c) => c.isPlayer) + 1;
  const diff = DIFFICULTIES[difficulty] || DIFFICULTIES.medium;
  const diffMult = { easy: 0.8, medium: 1.0, hard: 1.3 }[difficulty] || 1.0;

  /* Base points for forward progress (scaled by track length share) */
  let points = dt * 18 * diffMult;

  /* Bonus for speed (km/h), capped */
  points += Math.min(speed, 300) * dt * 0.12 * diffMult;

  /* Position bonus: leading is worth more */
  points += (7 - pos) * dt * 3 * diffMult;

  /* Overtake/lead bonus when in P1 */
  if (pos === 1) points += dt * 6 * diffMult;

  /* Clean driving: no recent wall contact reduces damage-based penalty */
  const damagePenalty = player.state.damage * 0.05 * dt;
  points = Math.max(0, points - damagePenalty);

  score += points;
}

function updateHud(player) {
  try {
    const speed = Math.abs(player.state.vx) * 3.6;
    $("speed").textContent = String(Math.round(speed));
    $("gear").textContent = player.state.vx < -0.3 ? "R" : (Math.abs(player.state.vx) < 0.4 ? "N" : String(player.state.gear));
    $("rpm").textContent = String(Math.round(player.state.rpm));
    $("rpmbar").style.width = Math.min(100, (player.state.rpm / player.spec.redline) * 100) + "%";
    $("lap").textContent = Math.min(LAPS, player.laps + 1) + "/" + LAPS;
    $("last").textContent = formatTime(player.lastLap);
    $("best").textContent = formatTime(player.bestLap);
    $("total").textContent = formatTime(raceTime);
    const dmg = Math.round(player.state.damage);
    const dmgEl = $("damage");
    dmgEl.textContent = "Dmg " + dmg + "%";
    dmgEl.classList.toggle("warn", dmg >= 25 && dmg < 60);
    dmgEl.classList.toggle("crit", dmg >= 60);
    $("score").textContent = String(Math.round(score));
    const ranked = standings();
    $("board").innerHTML = ranked.map((car, index) =>
      `<div class="${car.isPlayer ? 'me' : ''}"><span>P${index + 1} ${car.driver}</span><span>#${car.number}</span></div>`).join("");
    if (showTelemetry) {
      const inp = playerInput();
      $("tel-throttle").textContent = (inp.throttle * 100).toFixed(0) + "%";
      $("tel-brake").textContent = (inp.brake * 100).toFixed(0) + "%";
      $("tel-steer").textContent = player.state.wheelAngle.toFixed(2);
      $("tel-slip").textContent = player.state.slip.toFixed(2);
      $("tel-mu").textContent = (player.state.mu ?? player.state.spec.mu).toFixed(2);
      $("tel-df").textContent = Math.round(player.state.downforce ?? 0) + " N";
      $("tel-damage").textContent = dmg + "%";
      $("tel-draft").textContent = Math.round(player.state.draft * 100) + "%";
    }
    drawMap();
  } catch (e) { dbg("HUD error: " + e.message, true); }
}

function drawMap() {
  try {
    if (!mapCtx || !mapProj) return;
    mapCtx.clearRect(0, 0, 210, 210);
    mapCtx.drawImage(mapProj.bgCanvas, 0, 0);
    for (const car of racers) {
      const [x, y] = mapProj.project(car.state.x, car.state.z);
      mapCtx.fillStyle = car.isPlayer ? "#f0a202" : "#f4f1ea";
      mapCtx.beginPath();
      mapCtx.arc(x, y, car.isPlayer ? 5 : 3, 0, Math.PI * 2);
      mapCtx.fill();
      if (car.isPlayer) {
        mapCtx.strokeStyle = "#0b0c10";
        mapCtx.lineWidth = 1.5;
        mapCtx.stroke();
      }
    }
  } catch (e) { dbg("Map error: " + e.message, true); }
}

function mapProjection(source) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of source.samples) {
    minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
    minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.z);
  }
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const pad = 14;
  const scale = (210 - pad * 2) / Math.max(spanX, spanZ);
  const ox = (210 - spanX * scale) * 0.5;
  const oz = (210 - spanZ * scale) * 0.5;
  const bgCanvas = document.createElement("canvas");
  bgCanvas.width = 210; bgCanvas.height = 210;
  const ctx = bgCanvas.getContext("2d");
  const project = (x, z) => [ox + (x - minX) * scale, oz + (z - minZ) * scale];
  ctx.strokeStyle = source.weather === "wet" ? "#7ea2c4" : "#cbd5e1";
  ctx.lineWidth = 5; ctx.lineJoin = "round";
  ctx.beginPath();
  source.samples.forEach((sample, index) => {
    const [x, y] = project(sample.x, sample.z);
    if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.closePath(); ctx.stroke();
  return { bgCanvas, project };
}

/* ---------- Camera ---------- */
const camTarget = new THREE.Vector3();
const lookTarget = new THREE.Vector3();
function chaseCamera(state, dt) {
  const fx = Math.sin(state.yaw), fz = Math.cos(state.yaw);
  const rx = Math.cos(state.yaw), rz = -Math.sin(state.yaw);
  if (cameraMode === 1) {
    const hoodY = Math.max(1.08, (state.spec ? state.spec.height : 1.3) * 0.90);
    const hoodFwd = (state.spec ? state.spec.length : 4.6) * 0.08;
    camTarget.set(state.x + fx * hoodFwd, hoodY, state.z + fz * hoodFwd);
    lookTarget.set(state.x + fx * 18, hoodY - 0.15, state.z + fz * 18);
  } else if (cameraMode === 2) {
    camTarget.set(state.x - fx * 14 + rx * 5, 6.4, state.z - fz * 14 + rz * 5);
    lookTarget.set(state.x + fx * 10, 1, state.z + fz * 10);
  } else {
    camTarget.set(state.x - fx * 7.4, 2.45, state.z - fz * 7.4);
    lookTarget.set(state.x + fx * 7, 0.85, state.z + fz * 7);
  }
  const rate = cameraMode === 1 ? 16 : 4.2;
  camera.position.lerp(camTarget, 1 - Math.exp(-rate * dt));
  camera.lookAt(lookTarget);
  const fov = cameraMode === 0 ? 68 + Math.min(12, Math.abs(state.vx) * 0.12) : 70;
  if (Math.abs(camera.fov - fov) > 0.2) { camera.fov = fov; camera.updateProjectionMatrix(); }
}

function aimSun(x, z) {
  sun.position.set(x + 55, 95, z + 28);
  sun.target.position.set(x, 0, z);
}

function formatTime(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return "--:--.---";
  const mins = Math.floor(seconds / 60);
  const rem = seconds - mins * 60;
  return mins + ":" + rem.toFixed(3).padStart(6, "0");
}

window.resumeGame = togglePause;

/* ---------- Global error handler ---------- */
const errorBanner = document.getElementById("errorBanner");
function showError(msg) {
  if (errorBanner) { errorBanner.textContent = msg; errorBanner.style.display = 'block'; }
}
window.addEventListener("error", function(e) {
  const msg = "UNCATCHED: " + (e.message || (e.error ? e.error.message : String(e)));
  dbg(msg, true);
  showError(msg);
  bootEl.textContent = "Error: " + msg;
  bootEl.classList.remove("done");
});
window.addEventListener("unhandledrejection", function(e) {
  const msg = "PROMISE: " + (e.reason ? String(e.reason) : String(e));
  dbg(msg, true);
  showError(msg);
  bootEl.textContent = "Error: " + msg;
  bootEl.classList.remove("done");
});

/* ---------- Start ---------- */
try { boot(); } catch (e) { dbg("BOOT FAILED: " + e.message, true); bootEl.textContent = "Boot failed: " + e.message; }
