import {
  FilesetResolver,
  HandLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/vision_bundle.mjs";

const canvas = document.querySelector("#typeCanvas");
const ctx = canvas.getContext("2d", { alpha: false });
const video = document.querySelector("#inputVideo");

const els = {
  text: document.querySelector("#textInput"),
  font: document.querySelector("#fontSelect"),
  layout: document.querySelector("#layoutSelect"),
  density: document.querySelector("#densityRange"),
  force: document.querySelector("#forceRange"),
  camera: document.querySelector("#cameraButton"),
  reset: document.querySelector("#resetButton"),
  tracking: document.querySelector("#trackingState"),
  gesture: document.querySelector("#gestureLabel"),
};

const pointer = {
  active: false,
  x: 0,
  y: 0,
  targetX: 0,
  targetY: 0,
  pinch: 0,
  fist: false,
  lastSeen: 0,
};

const handState = {
  active: false,
  wasActive: false,
  points: [],
  centerX: 0,
  centerY: 0,
  prevCenterX: 0,
  prevCenterY: 0,
  vx: 0,
  vy: 0,
  speed: 0,
  lastSeen: 0,
  lostAt: 0,
  fist: false,
};

const particles = [];
let width = 0;
let height = 0;
let dpr = 1;
let handLandmarker = null;
let cameraStream = null;
let videoLoopId = 0;
let lastVideoTime = -1;
let animationId = 0;

const sampleText = [
  "HOC", "CHE.", "WENIGS-", "BESON-", "BELLA", "UND", "DAS", "LENTO",
  "DER", "TEXT", "DIE", "BAR", "ABER", "SIE", "POLY.", "WE ONE.",
  "LA", "LETTURA", "NON", "STA", "FERMA", "MUTTER", "LINGUA", "AUS",
  "NOTHING", "IS", "STILL", "THE", "ROOM", "BECOMES", "TYPE", "FIELD",
  "UN", "SUSSURRO", "SCURO", "ZEICHEN", "IN", "MOTION", "HANDS", "PUSH",
];

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function getWords() {
  const typed = els.text.value
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean);
  return typed.length ? typed : sampleText;
}

function getGlyphs() {
  const source = getWords().join("");
  const glyphs = [...source].filter((char) => char.trim());
  return glyphs.length ? glyphs : [...sampleText.join("")].filter((char) => char.trim());
}

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = window.innerWidth;
  height = window.innerHeight;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  buildField();
}

function createParticle(text, x, y, size, angle = 0) {
  return {
    text,
    homeX: x,
    homeY: y,
    x: x + rand(-10, 10),
    y: y + rand(-10, 10),
    vx: 0,
    vy: 0,
    size,
    angle,
    spin: rand(-0.002, 0.002),
    weight: Math.random() > 0.72 ? 800 : 700,
    targetIndex: 0,
    orbitAngle: rand(0, Math.PI * 2),
    orbitRadius: rand(18, 120),
    stackX: x,
    stackY: height - 24,
    settled: false,
  };
}

function assignStackTargets() {
  const cell = 14;
  const cols = Math.max(8, Math.floor(width / cell));
  const jitter = cell * 0.34;

  particles.forEach((p, index) => {
    const row = Math.floor(index / cols);
    const col = index % cols;
    p.stackX = col * cell + cell * 0.5 + rand(-jitter, jitter);
    p.stackY = height - 18 - row * 9.5 + rand(-2, 2);
    p.stackY = Math.max(height * 0.36, p.stackY);
  });
}

function buildField() {
  particles.length = 0;
  const glyphs = getGlyphs();
  const density = Number(els.density.value);
  const layout = els.layout.value;
  const area = width * height;
  const count = Math.floor(clamp((area / 3900) * (density / 80), 360, 1800));

  for (let i = 0; i < count; i += 1) {
    const glyph = glyphs[i % glyphs.length];
    const scale = Math.random();
    const size = Math.round(rand(8, 16) + scale * scale * 18);
    let x = rand(-80, width + 80);
    let y = rand(-30, height + 30);
    let angle = 0;

    if (layout === "columns") {
      const col = i % 7;
      x = (col + rand(0.05, 0.92)) * (width / 7);
      y = Math.floor(i / 7) * rand(21, 40) - 80;
    }

    if (layout === "floor") {
      x = rand(-60, width + 60);
      y = height * rand(0.52, 1.08);
      angle = rand(-0.75, 0.75);
    }

    if (Math.random() > 0.82) {
      angle += rand(-0.22, 0.22);
    }

    const particle = createParticle(glyph, x, y, size, angle);
    particle.targetIndex = i;
    particles.push(particle);
  }

  assignStackTargets();
}

function drawBackdrop() {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = "#fff";
  for (let y = 0; y < height; y += 4) {
    ctx.fillRect(0, y, width, 1);
  }
  ctx.globalAlpha = 1;
}

function updatePointer() {
  pointer.x += (pointer.targetX - pointer.x) * 0.34;
  pointer.y += (pointer.targetY - pointer.y) * 0.34;

  if (Date.now() - pointer.lastSeen > 650) {
    if (pointer.active && !handState.active) {
      markHandLost();
    }
    pointer.active = false;
  }
}

function makePointerHand() {
  const radius = pointer.fist ? 58 : 92;
  const points = [];
  for (let i = 0; i < 28; i += 1) {
    const angle = (i / 28) * Math.PI * 2;
    const wave = 0.72 + Math.sin(i * 1.7) * 0.18;
    points.push({
      x: pointer.x + Math.cos(angle) * radius * wave,
      y: pointer.y + Math.sin(angle) * radius * (pointer.fist ? 0.82 : 1.22) * wave,
    });
  }
  points.push({ x: pointer.x, y: pointer.y });
  return points;
}

function getAttractorPoints() {
  if (handState.active) {
    return handState.points;
  }

  if (pointer.active) {
    return makePointerHand();
  }

  return [];
}

function getPalmGravity() {
  if (handState.active) {
    return {
      active: true,
      x: handState.centerX,
      y: handState.centerY,
      vx: handState.vx,
      vy: handState.vy,
      fist: handState.fist,
    };
  }

  if (pointer.active) {
    return {
      active: true,
      x: pointer.x,
      y: pointer.y,
      vx: handState.vx,
      vy: handState.vy,
      fist: pointer.fist,
    };
  }

  return { active: false, x: 0, y: 0, vx: 0, vy: 0, fist: false };
}

function markHandLost() {
  if (!handState.wasActive || handState.lostAt) {
    return;
  }

  handState.lostAt = performance.now();
  for (const p of particles) {
    p.vx += handState.vx * rand(0.18, 0.52) + rand(-90, 90);
    p.vy += handState.vy * rand(0.18, 0.52) + rand(80, 260);
    p.spin += rand(-0.22, 0.22);
    p.settled = false;
  }
}

function updateParticles() {
  const force = Number(els.force.value);
  const palm = getPalmGravity();
  const hasPalm = palm.active;
  const now = performance.now();
  const viscosity = hasPalm ? (palm.fist ? 0.84 : 0.89) : 0.935;

  for (const p of particles) {
    let ax = 0;
    let ay = 0;

    if (hasPalm) {
      const toPalmX = palm.x - p.x;
      const toPalmY = palm.y - p.y;
      const fromPalmX = p.x - palm.x;
      const fromPalmY = p.y - palm.y;
      const dx = palm.fist ? toPalmX : fromPalmX;
      const dy = palm.fist ? toPalmY : fromPalmY;
      const dist = Math.hypot(dx, dy) || 1;

      if (palm.fist) {
        const gravity = clamp((force * 22) / Math.max(dist, 24), 2.4, 36);
        ax += (dx / dist) * gravity * force * 0.028;
        ay += (dy / dist) * gravity * force * 0.028;
        ax += -toPalmY / Math.max(Math.hypot(toPalmX, toPalmY), 1) * 6.5;
        ay += toPalmX / Math.max(Math.hypot(toPalmX, toPalmY), 1) * 6.5;
        p.spin += 0.018;
      } else {
        const radius = 360;
        const spread = clamp(1 - dist / radius, 0, 1);
        const blast = (10 + force * 0.22) * (0.35 + spread * spread * 2.7);
        ax += (dx / dist) * blast * force * 0.08;
        ay += (dy / dist) * blast * force * 0.08 - 7 * spread;
        ax += palm.vx * 0.08;
        ay += palm.vy * 0.08;
        p.spin += (dx > 0 ? 1 : -1) * (0.018 + spread * 0.05);
      }

      const throwPower = clamp(handState.speed / 52, 0, 2);
      ax += palm.vx * 0.1 * throwPower;
      ay += palm.vy * 0.1 * throwPower;
      p.spin += (palm.vx * 0.0001 + palm.vy * 0.00006) * throwPower;
      p.settled = false;
    } else {
      ax += (p.stackX - p.x) * 0.02;
      ay += 58;
      p.spin += (p.stackX - p.x) * 0.000018;
    }

    p.vx = (p.vx + ax) * viscosity;
    p.vy = (p.vy + ay) * viscosity;
    p.vx += Math.sin((p.y + now * 0.04) * 0.01) * 0.018;
    p.vy += Math.cos((p.x + now * 0.04) * 0.01) * 0.014;
    p.x += p.vx * 0.016;
    p.y += p.vy * 0.016;
    p.angle += p.spin;
    p.spin *= 0.92;

    if (!hasPalm && p.y > p.stackY) {
      p.y = p.stackY;
      p.vy *= -0.18;
      p.vx *= 0.78;
      p.spin *= 0.62;

      if (Math.abs(p.vy) < 7 && Math.abs(p.x - p.stackX) < 12) {
        p.vx += (p.stackX - p.x) * 0.045;
        p.vy = 0;
        p.settled = true;
      }
    }
  }

  if (handState.lostAt && now - handState.lostAt >= 500) {
    handState.wasActive = false;
    handState.lostAt = 0;
  }
}

function drawParticles() {
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";

  for (const p of particles) {
    const speed = Math.hypot(p.vx, p.vy);
    const alpha = clamp(0.72 + speed * 0.008, 0.72, 1);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.globalAlpha = alpha;
    ctx.font = `${p.weight} ${p.size}px ${els.font.value}`;
    ctx.fillStyle = "#fff";
    ctx.fillText(p.text, 0, 0);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawHandAura() {
  const palm = getPalmGravity();
  if (!palm.active) {
    return;
  }

  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.42)";
  ctx.lineWidth = 1;
  ctx.globalAlpha = palm.fist ? 0.32 : 0.2;
  ctx.beginPath();
  ctx.arc(palm.x, palm.y, palm.fist ? 152 : 72, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(palm.x, palm.y, palm.fist ? 42 : 24, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  ctx.globalAlpha = 1;
}

function animate() {
  updatePointer();
  updateParticles();
  drawBackdrop();
  drawParticles();
  drawHandAura();
  animationId = requestAnimationFrame(animate);
}

function landmarkDistance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function toScreenPoint(point) {
  return {
    x: (1 - point.x) * width,
    y: point.y * height,
  };
}

function interpolatePoints(a, b, steps) {
  const points = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    points.push({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
    });
  }
  return points;
}

function buildHandShape(landmarks) {
  const screen = landmarks.map(toScreenPoint);
  const bones = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [0, 9], [9, 10], [10, 11], [11, 12],
    [0, 13], [13, 14], [14, 15], [15, 16],
    [0, 17], [17, 18], [18, 19], [19, 20],
    [5, 9], [9, 13], [13, 17], [17, 0],
  ];
  const shape = [];

  for (const [from, to] of bones) {
    shape.push(...interpolatePoints(screen[from], screen[to], 5));
  }

  for (const index of [4, 8, 12, 16, 20, 0, 5, 9, 13, 17]) {
    const base = screen[index];
    for (let i = 0; i < 5; i += 1) {
      const angle = (i / 5) * Math.PI * 2;
      shape.push({
        x: base.x + Math.cos(angle) * 18,
        y: base.y + Math.sin(angle) * 18,
      });
    }
  }

  return shape;
}

function countFoldedFingers(landmarks) {
  const tips = [8, 12, 16, 20];
  const pips = [6, 10, 14, 18];
  return tips.reduce((count, tip, index) => {
    return count + (landmarks[tip].y > landmarks[pips[index]].y ? 1 : 0);
  }, 0);
}

function onHandResults(results) {
  const hand = results.landmarks?.[0] ?? results.multiHandLandmarks?.[0];
  if (!hand) {
    els.tracking.textContent = "searching";
    els.gesture.textContent = "FALL";
    handState.active = false;
    pointer.active = false;
    markHandLost();
    return;
  }

  const indexTip = hand[8];
  const thumbTip = hand[4];
  const wrist = hand[0];
  const middleBase = hand[9];
  const handScale = landmarkDistance(wrist, middleBase) || 0.12;
  const pinch = landmarkDistance(indexTip, thumbTip) / handScale;
  const folded = countFoldedFingers(hand);

  pointer.targetX = (1 - indexTip.x) * width;
  pointer.targetY = indexTip.y * height;
  pointer.pinch = pinch;
  pointer.fist = folded >= 3 || pinch < 0.38;
  pointer.active = true;
  pointer.lastSeen = Date.now();

  handState.prevCenterX = handState.centerX || pointer.targetX;
  handState.prevCenterY = handState.centerY || pointer.targetY;
  handState.centerX = hand.reduce((sum, point) => sum + (1 - point.x) * width, 0) / hand.length;
  handState.centerY = hand.reduce((sum, point) => sum + point.y * height, 0) / hand.length;
  handState.vx = (handState.centerX - handState.prevCenterX) * 58;
  handState.vy = (handState.centerY - handState.prevCenterY) * 58;
  handState.speed = Math.hypot(handState.vx, handState.vy);
  handState.points = buildHandShape(hand);
  handState.active = true;
  handState.wasActive = true;
  handState.lostAt = 0;
  handState.lastSeen = performance.now();
  handState.fist = pointer.fist;

  els.tracking.textContent = "tracking";
  els.gesture.textContent = handState.fist ? "ATTRACT" : "SCATTER";
}

async function createHandLandmarker() {
  if (handLandmarker) {
    return handLandmarker;
  }

  els.tracking.textContent = "loading task";
  const vision = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm",
  );

  handLandmarker = await HandLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath:
        "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
      delegate: "GPU",
    },
    runningMode: "VIDEO",
    numHands: 1,
    minHandDetectionConfidence: 0.62,
    minHandPresenceConfidence: 0.58,
    minTrackingConfidence: 0.58,
  });

  return handLandmarker;
}

function runVisionLoop() {
  if (!handLandmarker || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    videoLoopId = requestAnimationFrame(runVisionLoop);
    return;
  }

  if (video.currentTime !== lastVideoTime) {
    const startedAt = performance.now();
    const results = handLandmarker.detectForVideo(video, startedAt);
    onHandResults(results);
    lastVideoTime = video.currentTime;
  }

  videoLoopId = requestAnimationFrame(runVisionLoop);
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    const localUrl = "http://127.0.0.1:4173/index.html";
    els.tracking.textContent = window.location.protocol === "file:" ? "use localhost" : "camera api unavailable";
    els.gesture.textContent = window.location.protocol === "file:" ? "OPEN LOCALHOST" : "NO CAMERA API";
    console.warn(`Camera access needs a secure origin. Open ${localUrl} instead of file://.`);
    return;
  }

  await createHandLandmarker();

  cameraStream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: 960 },
      height: { ideal: 720 },
      facingMode: "user",
    },
    audio: false,
  });

  video.srcObject = cameraStream;
  await video.play();
  window.cancelAnimationFrame(videoLoopId);
  lastVideoTime = -1;
  runVisionLoop();

  els.tracking.textContent = "tasks vision";
  els.camera.textContent = "Camera On";
}

function bind() {
  window.addEventListener("resize", resize);
  els.text.addEventListener("input", buildField);
  els.font.addEventListener("change", buildField);
  els.layout.addEventListener("change", buildField);
  els.density.addEventListener("input", buildField);
  els.reset.addEventListener("click", buildField);
  els.camera.addEventListener("click", () => {
    startCamera().catch(() => {
      els.tracking.textContent = "camera denied";
      els.gesture.textContent = "NO CAMERA";
    });
  });

  canvas.addEventListener("pointermove", (event) => {
    if (handState.active) {
      return;
    }
    const oldX = pointer.targetX || event.clientX;
    const oldY = pointer.targetY || event.clientY;
    pointer.targetX = event.clientX;
    pointer.targetY = event.clientY;
    pointer.lastSeen = Date.now();
    pointer.active = true;
    pointer.fist = event.buttons === 1;
    handState.vx = (pointer.targetX - oldX) * 34;
    handState.vy = (pointer.targetY - oldY) * 34;
    handState.speed = Math.hypot(handState.vx, handState.vy);
    handState.wasActive = true;
    handState.lostAt = 0;

    els.gesture.textContent = event.buttons === 1 ? "ATTRACT" : "SCATTER";
  });

  canvas.addEventListener("pointerleave", () => {
    if (!video.srcObject) {
      pointer.active = false;
      markHandLost();
      els.gesture.textContent = "NO HAND";
    }
  });
}

bind();
resize();
cancelAnimationFrame(animationId);
animate();
