(() => {
"use strict";

const scriptUrl = new URL(document.currentScript.src);
const shaderVertex = `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 color;
uniform vec3 eye;
uniform vec3 right;
uniform vec3 up;
uniform vec3 forward;
uniform vec4 projection;
uniform float pointSize;
out vec3 rgb;
void main() {
  vec3 offset = position - eye;
  float depth = dot(offset, forward);
  gl_Position = vec4(
    dot(offset, right) * projection.x, dot(offset, up) * projection.y,
    depth * projection.z + projection.w, depth
  );
  gl_PointSize = pointSize;
  rgb = color;
}`;

const shaderFragment = `#version 300 es
precision highp float;
in vec3 rgb;
out vec4 outputColor;
void main() { outputColor = vec4(rgb, 1.0); }`;

const $ = (id) => document.getElementById(id);
const canvas = $("cloud-canvas");
const fallbackCanvas = $("cloud-fallback");
const trajectoryCanvas = $("trajectory-canvas");
const trajectoryContext = trajectoryCanvas.getContext("2d");
const viewport = $("viewport");
const stage = $("viewer-stage");
const surfaces = $("viewer-surfaces");
const layerMode = $("layer-mode");
const status = $("viewer-status");
const retry = $("retry");
const reset = $("reset-view");
const fullscreen = $("fullscreen");
const pointSizeSlider = $("point-size");
const zoomSlider = $("zoom");
const sceneSummary = $("scene-summary");
const sequenceStrip = $("sequence-strip");
const sequenceSelection = $("sequence-selection");
const sequenceButtons = [...sequenceStrip.querySelectorAll("button[data-sequence]")];
const dataRoot = new URL("../40000x_down_pcd/", scriptUrl);

function viewerSelectionTarget(node) {
  const element = node && node.nodeType === 1 ? node : node?.parentElement;
  return element?.closest?.(".viewer-tools, .viewer-label") || null;
}

function clearViewerTextSelection() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return;
  if (!viewerSelectionTarget(selection.anchorNode) && !viewerSelectionTarget(selection.focusNode)) return;
  selection.removeAllRanges();
}

document.addEventListener("selectionchange", clearViewerTextSelection);
viewport.addEventListener("pointerenter", clearViewerTextSelection);
viewport.addEventListener("pointerdown", clearViewerTextSelection, true);
viewport.addEventListener("focusin", clearViewerTextSelection);
clearViewerTextSelection();
let gl;
try { gl = canvas.getContext("webgl2", {alpha: false, antialias: false}); }
catch (error) { console.warn("WebGL unavailable.", error); }
const formatInteger = new Intl.NumberFormat("en-US");
const toMegabytes = (bytes) => (Math.max(0, bytes) / 1e6).toFixed(1);
const stop = new DOMException("The active sequence changed.", "AbortError");
const defaultPointSize = Number(pointSizeSlider.defaultValue) || 1.35;
let pointSize = defaultPointSize;
const pointSizeControls = pointSizeSlider.closest(".point-size-controls");
const normalPointSizeMax = Number(pointSizeSlider.max) || 8;
const extendedPointSizeMax = normalPointSizeMax * 1.75;
const pointSizeExtensionZoom = 65;
let pointSizeExtensionState = "normal";
let pointSizeExtensionFrame = 0;
let pointSizeResetFrame = 0;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const easeInOutCubic = (progress) => progress < .5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2;
function cubicBezier(x1, y1, x2, y2) {
  const sample = (t, a, b) => {
    const u = 1 - t;
    return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t;
  };
  const xAt = (t) => sample(t, x1, x2);
  const yAt = (t) => sample(t, y1, y2);
  return (x) => {
    let low = 0, high = 1;
    for (let i = 0; i < 18; i++) {
      const mid = (low + high) / 2;
      if (xAt(mid) < x) low = mid;
      else high = mid;
    }
    return yAt((low + high) / 2);
  };
}
const easePointSizeBar = cubicBezier(.2, .7, .25, 1);
const autoRotateSpeed = 0.05;
const autoRotateRampUp = 2.2;
const autoRotateRampDown = .35;
let autoRotateFrame = 0;
let autoRotateLast = 0;
let autoRotateTimer = 0;
let autoRotateIdle = true;
let autoRotateVisible = false;
let autoRotateAmount = 0;
let viewAnimationFrame = 0;
const momentumFriction = 4;
const maxMomentumYaw = 3;
const maxMomentumPitch = 1.5;
let momentumYaw = 0;
let momentumPitch = 0;
let dragYawVelocity = 0;
let dragPitchVelocity = 0;
let lastOrbitSample = 0;
let lastOrbitMove = 0;

function readPly(buffer) {
  const headerText = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(1024, buffer.byteLength)));
  const headerEnd = headerText.indexOf("end_header\n");
  if (headerEnd < 0) throw new Error("The PLY header is incomplete.");
  const header = headerText.slice(0, headerEnd);
  const vertexCount = Number(header.match(/^element vertex (\d+)$/m)?.[1]);
  const vertexStart = headerEnd + "end_header\n".length;
  const schema = /property float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\n/;
  if (!header.includes("format binary_little_endian 1.0") || !schema.test(header) ||
      !Number.isInteger(vertexCount) || vertexCount < 1 ||
      vertexStart + vertexCount * 15 !== buffer.byteLength) {
    throw new Error("Unexpected PLY point format.");
  }

  const source = new DataView(buffer);
  // Pad 15-byte PLY records to an aligned stride for WebGL float attributes.
  const storage = new ArrayBuffer(vertexCount * 16);
  const positions = new Float32Array(storage);
  const bytes = new Uint8Array(storage);
  let offset = vertexStart;
  for (let i = 0; i < vertexCount; i++, offset += 15) {
    const floatIndex = i * 4;
    const colorIndex = i * 16 + 12;
    positions[floatIndex] = source.getFloat32(offset, true);
    positions[floatIndex + 1] = source.getFloat32(offset + 4, true);
    positions[floatIndex + 2] = source.getFloat32(offset + 8, true);
    bytes[colorIndex] = source.getUint8(offset + 12);
    bytes[colorIndex + 1] = source.getUint8(offset + 13);
    bytes[colorIndex + 2] = source.getUint8(offset + 14);
  }

  return {storage, vertexCount};
}

const localAssets = new Map();
window.longReconPly = (key, base64) => {
  localAssets.get(key)?.(base64);
};

async function readPackagedPly(key, signal) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("This browser cannot read the compressed local 3D assets.");
  }
  const base64 = await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const timer = setTimeout(() => finish(new Error("The local 3D asset did not load.")), 45000);
    const abort = () => finish(signal.reason);
    function finish(error, payload) {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (localAssets.get(key) === receive) localAssets.delete(key);
      script.remove();
      if (error) reject(error);
      else resolve(payload);
    }
    const receive = (payload) => finish(null, payload);
    localAssets.set(key, receive);
    script.onerror = () => finish(new Error("The local 3D asset could not be opened."));
    signal.addEventListener("abort", abort, {once: true});
    if (signal.aborted) {
      abort();
      return;
    }
    script.src = new URL(`${key}.js`, dataRoot).href;
    script.async = true;
    document.head.append(script);
  });
  signal.throwIfAborted();
  const bytes = typeof Uint8Array.fromBase64 === "function"
    ? Uint8Array.fromBase64(base64)
    : Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

async function readHostedPly(key, signal, progress, expectedTotal) {
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  let timer;
  let reader;
  function waitForBytes() {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error("The download stopped responding.")), 25000);
  }
  signal.addEventListener("abort", abort, {once: true});
  try {
    signal.throwIfAborted();
    waitForBytes();
    const response = await fetch(new URL(key, dataRoot), {signal: controller.signal});
    if (!response.ok) throw new Error(`Could not read the point cloud (HTTP ${response.status}).`);
    if (!response.body) return await response.arrayBuffer();
    const headerTotal = Number(response.headers.get("Content-Length"));
    const total = response.headers.get("Content-Encoding")
      ? (expectedTotal || 0)
      : (headerTotal || expectedTotal || 0);
    const chunks = [];
    let size = 0;
    reader = response.body.getReader();
    while (true) {
      waitForBytes();
      const {done, value} = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
      progress(size, total);
    }
    const data = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return data.buffer;
  } finally {
    reader?.releaseLock();
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

function readAsset(key, signal, reportProgress, expectedTotal = 0) {
  if (dataRoot.protocol === "file:") return readPackagedPly(key, signal);
  if (expectedTotal > 0) reportProgress(`0.0 / ${toMegabytes(expectedTotal)} MB`);
  let lastUpdate = 0;
  return readHostedPly(key, signal, (received, total) => {
    if (received - lastUpdate < 512 * 1024) return;
    lastUpdate = received;
    const info = total > 0
      ? `${toMegabytes(received)} / ${toMegabytes(total)} MB`
      : `${toMegabytes(received)} MB`;
    reportProgress(info);
  }, expectedTotal);
}

function compileShader(type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) || "Could not compile the 3D renderer.");
  }
  return shader;
}

function createRenderer() {
  const vs = compileShader(gl.VERTEX_SHADER, shaderVertex);
  const fs = compileShader(gl.FRAGMENT_SHADER, shaderFragment);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) || "Could not start the 3D renderer.");
  }
  const uniforms = Object.fromEntries(
    ["eye", "right", "up", "forward", "projection", "pointSize"]
      .map((name) => [name, gl.getUniformLocation(program, name)])
  );
  const pointSizeRange = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE ?? 0x846D);
  const maxDevicePointSize = Number(pointSizeRange?.[1]) || 64;

  function upload(storage, count) {
    const vao = gl.createVertexArray();
    const vertexBuffer = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, storage, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.UNSIGNED_BYTE, true, 16, 12);
    gl.bindVertexArray(null);
    return {vao, vertexBuffer, size: count};
  }

  function remove(object) {
    if (!object) return;
    gl.deleteVertexArray(object.vao);
    gl.deleteBuffer(object.vertexBuffer);
  }

  function draw(cloud) {
    if (!cloud || !view) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.75);
    const width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
    const height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));
    if (width !== canvas.width) canvas.width = width;
    if (height !== canvas.height) canvas.height = height;
    gl.viewport(0, 0, width, height);
    gl.clearColor(242 / 255, 235 / 255, 218 / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(program);

    const x = Math.cos(view.yaw), y = Math.sin(view.yaw);
    const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    const back = [x * cp, y * cp, sp];
    const right = [-y, x, 0];
    const up = [-x * sp, -y * sp, cp];
    const focal = 1 / Math.tan(Math.PI / 8);
    const near = Math.max(.025, view.distance / 15000);
    const far = 2 * view.distance + 8 * activeScene.radius;
    gl.uniform3fv(uniforms.eye, view.target.map((value, i) => value + back[i] * view.distance));
    gl.uniform3fv(uniforms.right, right);
    gl.uniform3fv(uniforms.up, up);
    gl.uniform3fv(uniforms.forward, back.map((value) => -value));
    gl.uniform4f(uniforms.projection, focal * height / width, focal, (far + near) / (far - near), -2 * far * near / (far - near));
    gl.uniform1f(uniforms.pointSize, Math.min(maxDevicePointSize, pointSize * pixelRatio));
    gl.bindVertexArray(cloud.vao);
    gl.drawArrays(gl.POINTS, 0, cloud.size);
    gl.bindVertexArray(null);
  }
  return {upload, remove, draw, supportsPointSize: true};
}

function createCanvasRenderer() {
  const context = fallbackCanvas.getContext("2d", {alpha: false});
  if (!context) throw new Error("This browser cannot render a 3D preview.");
  fallbackCanvas.hidden = false;
  canvas.hidden = true;
  let surface;
  let depths;

  function draw(cloud) {
    if (!cloud || !view) return;
    const width = Math.max(1, Math.min(1100, fallbackCanvas.clientWidth));
    const height = Math.max(1, Math.round(width * fallbackCanvas.clientHeight / Math.max(1, fallbackCanvas.clientWidth)));
    if (!surface || width !== fallbackCanvas.width || height !== fallbackCanvas.height) {
      fallbackCanvas.width = width;
      fallbackCanvas.height = height;
      surface = context.createImageData(width, height);
      depths = new Float32Array(width * height);
    }
    const pixels = surface.data;
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 242;
      pixels[i + 1] = 235;
      pixels[i + 2] = 218;
      pixels[i + 3] = 255;
    }
    const x = Math.cos(view.yaw), y = Math.sin(view.yaw);
    const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    const [cx, cy, cz] = view.target;
    const focal = height / (2 * Math.tan(Math.PI / 8));
    const halfW = width / 2, halfH = height / 2;
    depths.fill(Infinity);
    const positions = cloud.positions, colors = cloud.colors;
    const step = Math.max(1, Math.ceil(cloud.count / 135000)) * 4;
    for (let i = 0; i < positions.length; i += step) {
      const dx = positions[i] - cx, dy = positions[i + 1] - cy, dz = positions[i + 2] - cz;
      const along = x * dx + y * dy;
      const depth = view.distance - cp * along - sp * dz;
      if (depth < .025) continue;
      const px = Math.floor(halfW + focal * (-y * dx + x * dy) / depth);
      const py = Math.floor(halfH - focal * (-sp * along + cp * dz) / depth);
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const index = py * width + px;
      if (depth >= depths[index]) continue;
      depths[index] = depth;
      const c = i * 4 + 12;
      pixels[index * 4] = colors[c];
      pixels[index * 4 + 1] = colors[c + 1];
      pixels[index * 4 + 2] = colors[c + 2];
    }
    context.putImageData(surface, 0, 0);
  }

  return {
    upload(storage, count) {
      return {positions: new Float32Array(storage), colors: new Uint8Array(storage), count};
    },
    remove() {},
    supportsPointSize: false,
    draw,
  };
}

function makeTrajectory(data) {
  const rgb = new Uint8Array(data.storage);
  const colors = Array.from({length: data.vertexCount}, (_, i) => {
    const offset = i * 16 + 12;
    return `rgb(${rgb[offset]}, ${rgb[offset + 1]}, ${rgb[offset + 2]})`;
  });
  return {positions: new Float32Array(data.storage), pixels: new Float32Array(data.vertexCount * 2), colors};
}

function drawTrajectory(trajectory) {
  if (!trajectory || !view) return;
  const ctx = trajectoryContext;
  const ratio = Math.min(window.devicePixelRatio || 1, 1.75);
  const width = Math.max(1, trajectoryCanvas.clientWidth);
  const height = Math.max(1, trajectoryCanvas.clientHeight);
  const backingWidth = Math.round(width * ratio);
  const backingHeight = Math.round(height * ratio);
  if (trajectoryCanvas.width !== backingWidth) trajectoryCanvas.width = backingWidth;
  if (trajectoryCanvas.height !== backingHeight) trajectoryCanvas.height = backingHeight;
  ctx.setTransform(backingWidth / width, 0, 0, backingHeight / height, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const {positions, pixels, colors} = trajectory;
  const x = Math.cos(view.yaw), y = Math.sin(view.yaw);
  const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
  const [cx, cy, cz] = view.target;
  const focal = height / (2 * Math.tan(Math.PI / 8));
  const near = Math.max(.025, view.distance / 15000);
  for (let i = 0; i < colors.length; i++) {
    const dx = positions[i * 4] - cx, dy = positions[i * 4 + 1] - cy, dz = positions[i * 4 + 2] - cz;
    const along = x * dx + y * dy;
    const depth = view.distance - cp * along - sp * dz;
    pixels[i * 2] = depth < near ? NaN : width / 2 + focal * (-y * dx + x * dy) / depth;
    pixels[i * 2 + 1] = depth < near ? NaN : height / 2 - focal * (-sp * along + cp * dz) / depth;
  }

  // Draw a single contrast outline, then preserve the original colors along the path.
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  let connected = false;
  for (let i = 0; i < pixels.length; i += 2) {
    const px = pixels[i], py = pixels[i + 1];
    if (!Number.isFinite(px)) {
      connected = false;
      continue;
    }
    if (connected) ctx.lineTo(px, py);
    else ctx.moveTo(px, py);
    connected = true;
  }
  ctx.lineWidth = 4.8;
  ctx.strokeStyle = "#243326b8";
  ctx.stroke();

  ctx.lineWidth = 2.65;
  let color;
  for (let i = 1; i < colors.length; i++) {
    const px = pixels[i * 2], prevX = pixels[i * 2 - 2];
    if (!Number.isFinite(px) || !Number.isFinite(prevX)) continue;
    if (colors[i - 1] !== color) {
      if (color) ctx.stroke();
      color = colors[i - 1];
      ctx.strokeStyle = color;
      ctx.beginPath();
    }
    ctx.moveTo(prevX, pixels[i * 2 - 1]);
    ctx.lineTo(px, pixels[i * 2 + 1]);
  }
  if (color) ctx.stroke();
}

const layers = {
  cloud: {label: "RGB point cloud", file: "global_pcd_40000x_downsampled.ply", sizeKey: "cloudBytes"},
  trajectory: {label: "camera trajectory", file: "camera_trajectory_5_steps.ply", sizeKey: "trajectoryBytes"},
};
let scenes = [];
let renderer;
let activeScene;
let view;
let commandPending = false;
let zoomOnReveal = false;
let revealZoom;
let summaryAnimation;
const revealTiming = {duration: 520, easing: "cubic-bezier(.2, .65, .3, 1)"};

function showStatus(message = "") {
  status.textContent = message;
  status.hidden = !message;
}

function selectedLayers() {
  return layerMode.value === "both" ? [layers.cloud, layers.trajectory] : [layers[layerMode.value]];
}

function hasVisibleGeometry() {
  return selectedLayers().some((layer) => layer.geometry);
}

function revealLayer(layer, surface) {
  if (!layer.reveal || !layer.geometry) return;
  layer.reveal = false;
  if (reducedMotion.matches) return;

  // Zoom the shared surface so the points and trajectory stay aligned.
  if (zoomOnReveal) {
    zoomOnReveal = false;
    revealZoom = surfaces.animate([{transform: "scale(1.045)"}, {transform: "scale(1)"}], revealTiming);
  }
  layer.revealAnimation = surface.animate([{opacity: 0}, {opacity: 1}], revealTiming);
}

function drawNext() {
  if (commandPending || !renderer) return;
  commandPending = true;
  requestAnimationFrame(() => {
    commandPending = false;
    if (!renderer) return;
    if (layerMode.value !== "trajectory") {
      renderer.draw(layers.cloud.geometry);
      revealLayer(layers.cloud, renderer.supportsPointSize ? canvas : fallbackCanvas);
    }
    if (layerMode.value !== "cloud") {
      drawTrajectory(layers.trajectory.geometry);
      revealLayer(layers.trajectory, trajectoryCanvas);
    }
  });
}

function updateLoadStatus() {
  const selected = selectedLayers();
  const loading = selected.find((layer) => layer.request);
  const failed = selected.filter((layer) => layer.error);
  const progress = loading?.progress ? ` · ${loading.progress}` : "";
  showStatus(loading ? `Loading ${loading.label}…${progress}`
    : failed.map((layer) => `Could not load ${layer.label}.`).join(" "));
  retry.hidden = Boolean(loading) || failed.length === 0;
}

function pointSizeTrackGradient(value, min, max) {
  const span = Math.max(1e-6, max - min);
  const progress = Math.max(0, Math.min(1, (value - min) / span));
  const extended = max > normalPointSizeMax + .001;
  if (!extended) {
    return `linear-gradient(to right, var(--accent) 0%, var(--accent) ${progress * 100}%, var(--line) ${progress * 100}%, var(--line) 100%)`;
  }
  const normalFraction = Math.max(0, Math.min(1, (normalPointSizeMax - min) / span));
  const featherEnd = Math.min(1, normalFraction + .08);
  const base = `linear-gradient(to right, var(--line) 0%, var(--line) ${normalFraction * 100}%, var(--point-size-extra-track) ${featherEnd * 100}%, var(--point-size-extra-track) 100%)`;
  let fill;
  if (progress <= normalFraction) {
    fill = `linear-gradient(to right, var(--accent) 0%, var(--accent) ${progress * 100}%, transparent ${progress * 100}%)`;
  } else if (progress < featherEnd) {
    fill = `linear-gradient(to right, var(--accent) 0%, var(--accent) ${normalFraction * 100}%, var(--amber) ${progress * 100}%, transparent ${progress * 100}%)`;
  } else {
    fill = `linear-gradient(to right, var(--accent) 0%, var(--accent) ${normalFraction * 100}%, var(--amber) ${featherEnd * 100}%, var(--amber) ${progress * 100}%, transparent ${progress * 100}%)`;
  }
  return `${fill}, ${base}`;
}

function updatePointSizeSlider() {
  const min = Number(pointSizeSlider.min);
  const max = Number(pointSizeSlider.max);
  const progress = max === min ? 0 : (pointSize - min) / (max - min) * 100;
  pointSizeSlider.style.setProperty("--point-size-progress", `${Math.max(0, Math.min(100, progress))}%`);
  pointSizeSlider.style.setProperty("--point-size-track", pointSizeTrackGradient(pointSize, min, max));
}

function cancelPointSizeExtensionAnimation() {
  if (pointSizeExtensionFrame) cancelAnimationFrame(pointSizeExtensionFrame);
  pointSizeExtensionFrame = 0;
}

function animatePointSizeRange(targetMax, done) {
  cancelPointSizeExtensionAnimation();
  const fromMax = Number(pointSizeSlider.max);
  const start = performance.now();
  const duration = 300;
  const step = (now) => {
    const progress = Math.min(1, (now - start) / duration);
    const eased = easePointSizeBar(progress);
    const max = fromMax + (targetMax - fromMax) * eased;
    pointSizeSlider.max = String(max);
    pointSizeSlider.value = String(Math.min(pointSize, max));
    updatePointSizeSlider();
    drawNext();
    if (progress < 1) {
      pointSizeExtensionFrame = requestAnimationFrame(step);
    } else {
      pointSizeExtensionFrame = 0;
      pointSizeSlider.max = String(targetMax);
      pointSizeSlider.value = String(Math.min(pointSize, targetMax));
      updatePointSizeSlider();
      done?.();
      drawNext();
    }
  };
  pointSizeExtensionFrame = requestAnimationFrame(step);
}

function expandPointSizeExtension() {
  cancelPointSizeExtensionAnimation();
  pointSizeExtensionState = "extended";
  pointSizeControls?.classList.add("is-extended");
  animatePointSizeRange(extendedPointSizeMax);
}

function collapsePointSizeRange() {
  pointSizeControls?.classList.remove("is-extended");
  animatePointSizeRange(normalPointSizeMax, () => {
    pointSizeExtensionState = "normal";
    pointSize = Math.min(pointSize, normalPointSizeMax);
    pointSizeSlider.value = String(pointSize);
    pointSizeSlider.max = String(normalPointSizeMax);
    updatePointSizeSlider();
    drawNext();
  });
}

function collapsePointSizeExtension() {
  if (pointSizeExtensionState !== "extended") return;
  pointSizeExtensionState = "collapsing";
  cancelPointSizeExtensionAnimation();
  if (pointSize <= normalPointSizeMax + .0001) {
    collapsePointSizeRange();
    return;
  }
  const from = pointSize;
  const target = normalPointSizeMax;
  const start = performance.now();
  const duration = 300;
  const step = (now) => {
    const progress = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - progress) ** 3;
    pointSize = from + (target - from) * eased;
    pointSizeSlider.value = String(pointSize);
    updatePointSizeSlider();
    drawNext();
    if (progress < 1) {
      pointSizeExtensionFrame = requestAnimationFrame(step);
    } else {
      pointSizeExtensionFrame = 0;
      pointSize = target;
      pointSizeSlider.value = String(pointSize);
      updatePointSizeSlider();
      drawNext();
      collapsePointSizeRange();
    }
  };
  pointSizeExtensionFrame = requestAnimationFrame(step);
}

function syncPointSizeExtension() {
  if (!activeScene || !view || pointSizeResetFrame) return;
  const min = Number(zoomSlider.min);
  const max = Number(zoomSlider.max);
  const progress = max === min ? 0 : (Number(zoomSlider.value) - min) / (max - min) * 100;
  const shouldExtend = progress >= pointSizeExtensionZoom;
  if (shouldExtend) {
    if (pointSizeExtensionState !== "extended") expandPointSizeExtension();
  } else if (pointSizeExtensionState === "extended") {
    collapsePointSizeExtension();
  }
}

function updatePointSizeControls() {
  const available = Boolean(renderer?.supportsPointSize) &&
    layerMode.value !== "trajectory" && Boolean(layers.cloud.geometry);
  pointSizeSlider.disabled = !available;
  updatePointSizeSlider();
}

function zoomRange() {
  const radius = Math.max(1e-6, activeScene?.radius || 1);
  return [radius * .008, radius * 10];
}

function zoomToDistance(value) {
  const [minimum, maximum] = zoomRange();
  const sliderMin = Number(zoomSlider.min);
  const sliderMax = Number(zoomSlider.max);
  const t = (Math.max(sliderMin, Math.min(sliderMax, Number(value))) - sliderMin) /
    Math.max(1e-6, sliderMax - sliderMin);
  return maximum * Math.pow(minimum / maximum, t);
}

function distanceToZoom(distance) {
  const [minimum, maximum] = zoomRange();
  const clamped = Math.max(minimum, Math.min(maximum, distance));
  const t = Math.log(clamped / maximum) / Math.log(minimum / maximum);
  const sliderMin = Number(zoomSlider.min);
  const sliderMax = Number(zoomSlider.max);
  return Math.max(sliderMin, Math.min(sliderMax, sliderMin + t * (sliderMax - sliderMin)));
}

function updateZoomSlider() {
  if (!activeScene || !view) return;
  const value = distanceToZoom(view.distance);
  const sliderMin = Number(zoomSlider.min);
  const sliderMax = Number(zoomSlider.max);
  const progress = sliderMax === sliderMin ? 0 : (value - sliderMin) / (sliderMax - sliderMin) * 100;
  zoomSlider.value = String(value);
  zoomSlider.style.setProperty("--zoom-progress", `${Math.max(0, Math.min(100, progress))}%`);
  if (!viewAnimationFrame && !pointSizeResetFrame) syncPointSizeExtension();
}

function updateZoomControls() {
  zoomSlider.disabled = !activeScene || !view || !hasVisibleGeometry();
  updateZoomSlider();
}

function updateViewer() {
  viewport.classList.toggle("has-points", layerMode.value !== "trajectory" && Boolean(layers.cloud.geometry));
  viewport.classList.toggle("has-trajectory", layerMode.value !== "cloud" && Boolean(layers.trajectory.geometry));
  reset.disabled = !hasVisibleGeometry();
  updatePointSizeControls();
  updateZoomControls();
  updateLoadStatus();
  drawNext();
}

function getDefaultView() {
  const {center, halfExtents} = activeScene.trajectory;
  const [halfWidth, halfHeight, halfDepth] = halfExtents;
  const aspect = Math.max(.2, stage.clientWidth / Math.max(1, stage.clientHeight));
  const distance = halfDepth + Math.max(halfWidth / aspect, halfHeight) / (Math.tan(Math.PI / 8) * .88);
  return {target: [...center], distance, yaw: activeScene.yaw, pitch: activeScene.pitch};
}

function cancelViewAnimation() {
  if (!viewAnimationFrame) return;
  cancelAnimationFrame(viewAnimationFrame);
  viewAnimationFrame = 0;
  resumeAutoRotateLater();
}

function restoreView() {
  if (!activeScene) return;
  cancelViewAnimation();
  cancelSliderAnimations();
  view = getDefaultView();
  updateZoomSlider();
  drawNext();
}

function animateResetView() {
  if (!activeScene || !view) return;
  cancelSliderAnimations();
  cancelPointSizeExtensionAnimation();
  cancelPointSizeResetAnimation();
  if (pointSizeExtensionState === "collapsing") pointSizeExtensionState = "extended";
  const fromPointSize = pointSize;
  const target = getDefaultView();
  cancelViewAnimation();
  pauseAutoRotate();
  autoRotateAmount = 0;
  momentumYaw = 0;
  momentumPitch = 0;
  dragYawVelocity = 0;
  dragPitchVelocity = 0;
  if (reducedMotion.matches) {
    view = target;
    pointSize = defaultPointSize;
    pointSizeSlider.value = String(defaultPointSize);
    updatePointSizeSlider();
    updateZoomSlider();
    drawNext();
    resumeAutoRotateNow();
    return;
  }
  const from = {
    target: [...view.target],
    distance: view.distance,
    yaw: view.yaw,
    pitch: view.pitch,
  };
  const yawDelta = Math.atan2(Math.sin(target.yaw - view.yaw), Math.cos(target.yaw - view.yaw));
  const to = {
    target: target.target,
    distance: target.distance,
    yaw: view.yaw + yawDelta,
    pitch: target.pitch,
  };
  let started = 0;
  const step = (now) => {
    if (!started) started = now;
    const progress = Math.min(1, (now - started) / 560);
    const eased = easeInOutCubic(progress);
    view = {
      target: from.target.map((value, index) => value + (to.target[index] - value) * eased),
      distance: from.distance + (to.distance - from.distance) * eased,
      yaw: from.yaw + (to.yaw - from.yaw) * eased,
      pitch: from.pitch + (to.pitch - from.pitch) * eased,
    };
    pointSize = fromPointSize + (defaultPointSize - fromPointSize) * eased;
    pointSizeSlider.value = String(pointSize);
    updatePointSizeSlider();
    updateZoomSlider();
    drawNext();
    if (progress < 1) {
      viewAnimationFrame = requestAnimationFrame(step);
    } else {
      viewAnimationFrame = 0;
      resumeAutoRotateNow();
      syncPointSizeExtension();
    }
  };
  viewAnimationFrame = requestAnimationFrame(step);
}

function cancelLayer(layer) {
  layer.request?.abort(stop);
  layer.request = undefined;
  layer.progress = "";
}

function cancelReveal(layer) {
  layer.reveal = false;
  layer.revealAnimation?.cancel();
  layer.revealAnimation = undefined;
}

function cancelSceneReveal() {
  revealZoom?.cancel();
  revealZoom = undefined;
  zoomOnReveal = false;
  for (const layer of Object.values(layers)) cancelReveal(layer);
}

function clearLayers() {
  cancelSceneReveal();
  viewport.classList.remove("layer-transition");
  renderer?.remove(layers.cloud.geometry);
  for (const layer of Object.values(layers)) {
    cancelLayer(layer);
    layer.geometry = undefined;
    layer.error = false;
  }
}

function updateSequenceSelection() {
  const button = sequenceButtons.find((item) => item.getAttribute("aria-pressed") === "true");
  if (!button) return;
  const {width, height} = button.getBoundingClientRect();
  sequenceSelection.style.width = `${width}px`;
  sequenceSelection.style.height = `${height}px`;
  sequenceSelection.style.transform = `translate(${button.offsetLeft}px, ${button.offsetTop}px)`;
  sequenceSelection.hidden = false;
  sequenceStrip.classList.add("has-selection");
}

function selectScene(scene) {
  const sceneChanged = Boolean(activeScene && scene !== activeScene);
  const animateSwitch = sceneChanged && !reducedMotion.matches;
  const fromPointSize = pointSize;
  if (sceneChanged) {
    resetSceneRotation();
    cancelPointSizeExtensionAnimation();
    cancelPointSizeResetAnimation();
    if (pointSizeExtensionState === "collapsing") pointSizeExtensionState = "extended";
  }
  activeScene = scene;
  $("scene-number").textContent = `SEQ ${scene.id}`;
  $("scene-name").textContent = scene.name;
  $("scene-frames").textContent = formatInteger.format(scene.frames);
  $("scene-length").textContent = `${scene.length.toFixed(3)} km`;
  $("scene-duration").textContent = scene.duration;
  sequenceButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.sequence === scene.id)));
  updateSequenceSelection();
  summaryAnimation?.cancel();
  if (animateSwitch) {
    summaryAnimation = sceneSummary.animate([
      {opacity: 0, transform: "translateY(6px)"},
      {opacity: 1, transform: "translateY(0)"},
    ], {duration: 620, easing: "cubic-bezier(.3, .65, .3, 1)"});
  }
  if (!renderer) {
    if (sceneChanged) {
      pointSize = defaultPointSize;
      pointSizeSlider.value = String(defaultPointSize);
      updatePointSizeSlider();
    }
    return;
  }

  clearLayers();
  zoomOnReveal = animateSwitch;
  layerMode.disabled = false;
  if (sceneChanged) animatePointSizeReset(fromPointSize);
  restoreView();
  updateLayers();
}

async function loadLayer(layer) {
  const request = new AbortController();
  layer.request = request;
  layer.error = false;
  try {
    const expectedTotal = Number(activeScene[layer.sizeKey]) || 0;
    const file = layer === layers.cloud ? activeScene.cloudFile ?? layer.file : layer.file;
    const buffer = await readAsset(`${activeScene.id}/${file}`, request.signal, (progress) => {
      if (layer.request === request) {
        layer.progress = progress;
        updateLoadStatus();
      }
    }, expectedTotal);
    if (request.signal.aborted) return;
    const data = readPly(buffer);
    if (layer === layers.trajectory && !trajectoryContext) throw new Error("Canvas 2D is unavailable.");
    layer.geometry = layer === layers.trajectory ? makeTrajectory(data) : renderer.upload(data.storage, data.vertexCount);
  } catch (error) {
    if (request.signal.aborted) return;
    console.error(error);
    layer.error = true;
  } finally {
    if (layer.request === request) {
      layer.request = undefined;
      layer.progress = "";
      updateViewer();
    }
  }
}

function updateLayers(retryFailures = false) {
  if (!renderer || !activeScene) return;
  const selected = selectedLayers();
  if (zoomOnReveal) {
    for (const layer of selected) layer.reveal = true;
  }
  for (const layer of Object.values(layers)) {
    if (!selected.includes(layer)) {
      cancelLayer(layer);
      cancelReveal(layer);
    } else if (!layer.geometry && !layer.request && (!layer.error || retryFailures)) {
      void loadLayer(layer);
    }
  }
  updateViewer();
}

function orbit(dx, dy) {
  cancelViewAnimation();
  view.yaw -= dx * .006;
  view.pitch = Math.max(-1.49, Math.min(1.49, view.pitch + dy * .006));
  drawNext();
}

function pan(dx, dy) {
  cancelViewAnimation();
  // Keep panning usable at deep zoom, where the camera sits well inside the cloud.
  const panDistance = Math.max(view.distance, activeScene.radius * .15);
  const factor = 2 * panDistance * Math.tan(Math.PI / 8) / Math.max(1, stage.clientHeight);
  const x = Math.cos(view.yaw), y = Math.sin(view.yaw);
  const sine = Math.sin(view.pitch), cosine = Math.cos(view.pitch);
  const right = [-y, x, 0];
  const up = [-x * sine, -y * sine, cosine];
  view.target = view.target.map((value, i) => value + (-dx * right[i] + dy * up[i]) * factor);
  drawNext();
}

function zoom(factor) {
  cancelViewAnimation();
  const [minimum, maximum] = zoomRange();
  view.distance = Math.max(minimum, Math.min(maximum, view.distance * factor));
  updateZoomSlider();
  drawNext();
}

function cancelPointSizeResetAnimation() {
  if (pointSizeResetFrame) cancelAnimationFrame(pointSizeResetFrame);
  pointSizeResetFrame = 0;
}

function animatePointSizeReset(from, to = defaultPointSize) {
  cancelPointSizeResetAnimation();
  const finish = () => {
    pointSize = to;
    pointSizeSlider.value = String(to);
    updatePointSizeSlider();
    drawNext();
  };
  if (from === to || reducedMotion.matches) {
    finish();
    syncPointSizeExtension();
    return;
  }
  const start = performance.now();
  const duration = 560;
  const step = (now) => {
    const progress = Math.min(1, (now - start) / duration);
    const eased = easeInOutCubic(progress);
    pointSize = from + (to - from) * eased;
    pointSizeSlider.value = String(Math.min(pointSize, Number(pointSizeSlider.max)));
    updatePointSizeSlider();
    drawNext();
    if (progress < 1) {
      pointSizeResetFrame = requestAnimationFrame(step);
    } else {
      pointSizeResetFrame = 0;
      finish();
      syncPointSizeExtension();
    }
  };
  pointSizeResetFrame = requestAnimationFrame(step);
}

function applyPointSizeValue(value) {
  cancelPointSizeResetAnimation();
  pointSize = value;
  pointSizeSlider.value = String(value);
  updatePointSizeSlider();
  drawNext();
}

function applyZoomValue(value) {
  if (!activeScene || !view) return;
  view.distance = zoomToDistance(value);
  updateZoomSlider();
  drawNext();
}

const sliderAnimationCancels = new Set();

function cancelSliderAnimations() {
  for (const cancel of sliderAnimationCancels) cancel();
}

function bindSliderClickEasing(slider, applyValue) {
  let pointerId = null;
  let downValue = 0;
  let downX = 0;
  let downY = 0;
  let dragging = false;
  let frame = 0;

  function cancel() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }
  sliderAnimationCancels.add(cancel);

  function animate(from, to) {
    cancel();
    const start = performance.now();
    const duration = 260;
    const step = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - progress) ** 3;
      const value = from + (to - from) * eased;
      slider.value = String(value);
      applyValue(value);
      if (progress < 1) {
        frame = requestAnimationFrame(step);
      } else {
        frame = 0;
        slider.value = String(to);
        applyValue(to);
      }
    };
    frame = requestAnimationFrame(step);
  }

  function onPointerMove(event) {
    if (pointerId === null || event.pointerId !== pointerId) return;
    if (!dragging && Math.hypot(event.clientX - downX, event.clientY - downY) > 4) {
      dragging = true;
      cancel();
      applyValue(Number(slider.value));
    }
  }

  function onPointerEnd(event) {
    if (pointerId === null || event.pointerId !== pointerId) return;
    if (dragging) applyValue(Number(slider.value));
    dragging = false;
    pointerId = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerEnd);
    window.removeEventListener("pointercancel", onPointerEnd);
  }

  slider.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (pointerId !== null) return;
    cancel();
    pointerId = event.pointerId;
    downValue = Number(slider.value);
    downX = event.clientX;
    downY = event.clientY;
    dragging = false;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);
  });

  slider.addEventListener("input", () => {
    const target = Number(slider.value);
    cancelViewAnimation();
    if (pointerId !== null && !dragging) {
      cancel();
      if (target === downValue) {
        slider.value = String(downValue);
        return;
      }
      slider.value = String(downValue);
      animate(downValue, target);
      return;
    }
    cancel();
    applyValue(target);
  });
}

const pointers = new Map();

function pauseAutoRotate() {
  autoRotateIdle = false;
  clearTimeout(autoRotateTimer);
  autoRotateTimer = 0;
}

function resumeAutoRotateLater() {
  clearTimeout(autoRotateTimer);
  autoRotateTimer = setTimeout(() => {
    autoRotateTimer = 0;
    autoRotateIdle = true;
  }, 2000);
}

function resumeAutoRotateNow() {
  clearTimeout(autoRotateTimer);
  autoRotateTimer = 0;
  autoRotateIdle = true;
  if (autoRotateVisible) startAutoRotate();
}

function trackOrbitVelocity(dx, dy, time) {
  if (!lastOrbitSample) lastOrbitSample = time;
  const dt = Math.max(.008, (time - lastOrbitSample) / 1000);
  lastOrbitSample = time;
  const yawVelocity = -dx * .006 / dt;
  const pitchVelocity = dy * .006 / dt;
  dragYawVelocity += (yawVelocity - dragYawVelocity) * .35;
  dragPitchVelocity += (pitchVelocity - dragPitchVelocity) * .35;
  lastOrbitMove = time;
}

function autoRotateStep(now) {
  autoRotateFrame = requestAnimationFrame(autoRotateStep);
  if (!autoRotateLast) autoRotateLast = now;
  const delta = Math.min(.05, (now - autoRotateLast) / 1000);
  autoRotateLast = now;
  const active = autoRotateVisible && autoRotateIdle && !reducedMotion.matches &&
    !pointers.size && view && hasVisibleGeometry();
  const target = active ? 1 : 0;
  if (target > autoRotateAmount) {
    autoRotateAmount = Math.min(1, autoRotateAmount + delta / autoRotateRampUp);
  } else if (target < autoRotateAmount) {
    autoRotateAmount = Math.max(0, autoRotateAmount - delta / autoRotateRampDown);
  }
  const eased = autoRotateAmount * autoRotateAmount * (3 - 2 * autoRotateAmount);
  let moved = false;
  if (eased > 0 && !reducedMotion.matches && view && hasVisibleGeometry()) {
    view.yaw += delta * autoRotateSpeed * eased;
    moved = true;
  }
  if (!reducedMotion.matches && !pointers.size && view && hasVisibleGeometry()) {
    if (Math.abs(momentumYaw) > .0005 || Math.abs(momentumPitch) > .0005) {
      view.yaw += momentumYaw * delta;
      view.pitch = Math.max(-1.49, Math.min(1.49, view.pitch + momentumPitch * delta));
      const decay = Math.exp(-delta * momentumFriction);
      momentumYaw *= decay;
      momentumPitch *= decay;
      if (Math.abs(momentumYaw) < .0005) momentumYaw = 0;
      if (Math.abs(momentumPitch) < .0005) momentumPitch = 0;
      moved = true;
    }
  } else if (reducedMotion.matches) {
    momentumYaw = 0;
    momentumPitch = 0;
  }
  if (moved) drawNext();
}

function startAutoRotate() {
  if (autoRotateFrame) return;
  autoRotateLast = 0;
  autoRotateAmount = 0;
  momentumYaw = 0;
  momentumPitch = 0;
  autoRotateFrame = requestAnimationFrame(autoRotateStep);
}

function stopAutoRotate() {
  if (autoRotateFrame) cancelAnimationFrame(autoRotateFrame);
  autoRotateFrame = 0;
  autoRotateLast = 0;
  autoRotateAmount = 0;
  momentumYaw = 0;
  momentumPitch = 0;
}

function resetSceneRotation() {
  clearTimeout(autoRotateTimer);
  autoRotateTimer = 0;
  autoRotateIdle = true;
  pointers.clear();
  stopAutoRotate();
  if (autoRotateVisible) startAutoRotate();
}

viewport.addEventListener("pointerdown", (event) => {
  if (!hasVisibleGeometry() || !(event.target instanceof HTMLCanvasElement) || event.button === 2 || pointers.size >= 2) return;
  cancelViewAnimation();
  event.target.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, [event.clientX, event.clientY]);
  momentumYaw = 0;
  momentumPitch = 0;
  dragYawVelocity = 0;
  dragPitchVelocity = 0;
  lastOrbitSample = event.timeStamp;
  lastOrbitMove = 0;
  pauseAutoRotate();
  if (event.pointerType !== "touch") viewport.focus({preventScroll: true});
});
viewport.addEventListener("pointermove", (event) => {
  const previous = pointers.get(event.pointerId);
  if (!previous || !hasVisibleGeometry()) return;
  const next = [event.clientX, event.clientY];
  pointers.set(event.pointerId, next);
  const dx = next[0] - previous[0], dy = next[1] - previous[1];
  if (pointers.size === 2) {
    dragYawVelocity = 0;
    dragPitchVelocity = 0;
    lastOrbitMove = 0;
    lastOrbitSample = event.timeStamp;
    const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)[1];
    const before = Math.hypot(previous[0] - other[0], previous[1] - other[1]);
    const after = Math.hypot(next[0] - other[0], next[1] - other[1]);
    if (before > 0 && after > 0) zoom(before / after);
    pan(dx / 2, dy / 2);
  } else if (event.shiftKey || event.buttons === 4) {
    dragYawVelocity = 0;
    dragPitchVelocity = 0;
    lastOrbitMove = 0;
    lastOrbitSample = event.timeStamp;
    pan(dx, dy);
  } else {
    orbit(dx, dy);
    trackOrbitVelocity(dx, dy, event.timeStamp);
  }
});
viewport.addEventListener("pointerup", (event) => {
  if (!pointers.delete(event.pointerId) || pointers.size) return;
  if (!reducedMotion.matches && lastOrbitMove && event.timeStamp - lastOrbitMove < 120) {
    momentumYaw = Math.max(-maxMomentumYaw, Math.min(maxMomentumYaw, dragYawVelocity));
    momentumPitch = Math.max(-maxMomentumPitch, Math.min(maxMomentumPitch, dragPitchVelocity));
  } else {
    momentumYaw = 0;
    momentumPitch = 0;
  }
  dragYawVelocity = 0;
  dragPitchVelocity = 0;
  lastOrbitMove = 0;
  resumeAutoRotateLater();
});
viewport.addEventListener("pointercancel", (event) => {
  if (!pointers.delete(event.pointerId) || pointers.size) return;
  momentumYaw = 0;
  momentumPitch = 0;
  dragYawVelocity = 0;
  dragPitchVelocity = 0;
  lastOrbitMove = 0;
  resumeAutoRotateLater();
});
viewport.addEventListener("lostpointercapture", (event) => {
  if (!pointers.delete(event.pointerId) || pointers.size) return;
  resumeAutoRotateLater();
});
viewport.addEventListener("wheel", (event) => {
  if (!hasVisibleGeometry() || (!event.ctrlKey && !event.metaKey)) return;
  event.preventDefault();
  const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 120 : 1;
  zoom(Math.exp(Math.max(-.5, Math.min(.5, event.deltaY * scale * .003))));
}, {passive: false});
viewport.addEventListener("keydown", (event) => {
  if (!hasVisibleGeometry() || event.target !== viewport) return;
  const directions = {ArrowLeft: [-22, 0], ArrowRight: [22, 0], ArrowUp: [0, -22], ArrowDown: [0, 22]};
  if (directions[event.key]) {
    (event.shiftKey ? pan : orbit)(...directions[event.key]);
  } else if (event.key === "+" || event.key === "=") {
    zoom(.85);
  } else if (event.key === "-") {
    zoom(1 / .85);
  } else {
    return;
  }
  event.preventDefault();
});
new ResizeObserver(drawNext).observe(stage);
const sequenceResizeObserver = new ResizeObserver(updateSequenceSelection);
sequenceResizeObserver.observe(sequenceStrip);
for (const button of sequenceButtons) sequenceResizeObserver.observe(button);
reducedMotion.addEventListener("change", () => {
  if (!reducedMotion.matches) return;
  cancelSceneReveal();
  summaryAnimation?.cancel();
});
layerMode.addEventListener("change", () => {
  cancelSceneReveal();
  viewport.classList.add("layer-transition");
  updateLayers();
});
bindSliderClickEasing(pointSizeSlider, applyPointSizeValue);
bindSliderClickEasing(zoomSlider, applyZoomValue);
reset.addEventListener("click", animateResetView);
retry.addEventListener("click", () => updateLayers(true));
if (document.fullscreenEnabled && viewport.requestFullscreen) {
  fullscreen.hidden = false;
  fullscreen.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement === viewport) await document.exitFullscreen();
      else await viewport.requestFullscreen();
    } catch (error) { console.error(error); }
  });
  document.addEventListener("fullscreenchange", () => {
    fullscreen.textContent = document.fullscreenElement ? "Exit fullscreen" : "Fullscreen";
    drawNext();
  });
}
canvas.addEventListener("webglcontextlost", (event) => {
  event.preventDefault();
  renderer = undefined;
  clearLayers();
  viewport.classList.remove("has-points", "has-trajectory");
  showStatus("The 3D renderer paused.");
  reset.disabled = true;
  layerMode.disabled = true;
  updatePointSizeControls();
  updateZoomControls();
});
canvas.addEventListener("webglcontextrestored", () => {
  try {
    renderer = createRenderer();
    if (activeScene) void selectScene(activeScene);
  } catch (error) {
    console.warn(error);
    renderer = createCanvasRenderer();
    if (activeScene) void selectScene(activeScene);
  }
});

async function start() {
  try {
    scenes = JSON.parse($("scene-catalog").textContent);
    if (gl) {
      try { renderer = createRenderer(); }
      catch (error) { console.warn(error); }
    }
    if (!renderer) renderer = createCanvasRenderer();
  } catch (error) {
    console.error(error);
    showStatus("The 3D renderer is unavailable. Reload the page to try again.");
  }
  const startViewer = new IntersectionObserver((entries, observer) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      observer.disconnect();
      if (!activeScene) void selectScene(scenes.find((scene) => scene.id === "04") || scenes[0]);
    }
  }, {rootMargin: "140px"});
  startViewer.observe(viewport);
  const autoRotateObserver = new IntersectionObserver((entries) => {
    autoRotateVisible = entries.some((entry) => entry.isIntersecting);
    if (autoRotateVisible) startAutoRotate();
    else stopAutoRotate();
  }, {threshold: .1});
  autoRotateObserver.observe(viewport);
  for (const button of sequenceButtons) {
    button.addEventListener("click", () => {
      const scene = scenes.find((item) => item.id === button.dataset.sequence);
      if (scene && scene !== activeScene) void selectScene(scene);
    });
  }
}

void start();
})();
