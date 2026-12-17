(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const reference = $("reduction-ref");
  const prediction = $("reduction-pred");
  const rayAngle = $("reduction-angle");
  let viewAngle = 60;
  const geometry = $("reduction-geometry");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const ns = "http://www.w3.org/2000/svg";
  const radians = (degrees) => degrees * Math.PI / 180;
  const camera = [0, 0, 0];
  const theta = radians(30);
  const referenceRay = [Math.sin(theta), 0, Math.cos(theta)];
  const rangeFormat = new Intl.NumberFormat("en-US", {maximumFractionDigits: 1});
  const maxRange = Math.max(Number(reference.max), Number(prediction.max));
  const extent = 1.1 * maxRange;
  const left = -.30 * extent;
  const right = .66 * extent;
  const cameraTip = .11 * extent;
  const half = .045 * extent;
  const maxY = maxRange * Math.sin(radians(Number(rayAngle.max)));
  const center = [(left + right) / 2, (maxY - half) / 2, extent / 2];
  const cp = Math.cos(radians(20)), sp = Math.sin(radians(20));
  // Fit the fixed world bounds at every angle of the automatic rotation.
  const horizontalSpan = Math.hypot(right - left, extent);
  const verticalSpan = sp * horizontalSpan + cp * (maxY + half);
  const scale = Math.min(504 / horizontalSpan, 234 / verticalSpan);
  let displayedPoints;
  let pointFrame = 0;

  function element(tag, attrs) {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    return node;
  }

  function drawScene(refPoint, predPoint, angle) {
    const yaw = radians(angle);
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    function project([x, y, z]) {
      const dx = x - center[0], dy = y - center[1], dz = z - center[2];
      return [275 + scale * (cy * dx + sy * dz), 142 + scale * (-sp * sy * dx - cp * dy + sp * cy * dz)];
    }

    const elements = [];
    function line(start, finish, style) {
      const [x1, y1] = project(start);
      const [x2, y2] = project(finish);
      elements.push(element("line", {x1, y1, x2, y2, class: style}));
    }

    for (let i = 0; i <= 6; i++) {
      const x = left + (right - left) * i / 6;
      const z = extent * i / 6;
      line([x, 0, 0], [x, 0, extent], "reduction-grid");
      line([left, 0, z], [right, 0, z], "reduction-grid");
    }
    const nearPlane = [[-half, -half, cameraTip], [half, -half, cameraTip],
      [half, half, cameraTip], [-half, half, cameraTip]];
    nearPlane.forEach((corner, i) => {
      line(camera, corner, "reduction-axis");
      line(corner, nearPlane[(i + 1) % nearPlane.length], "reduction-axis");
    });

    line(camera, [0, 0, extent], "reduction-axis");
    line(refPoint, [0, 0, refPoint[2]], "reduction-projection");
    line(predPoint, [0, 0, predPoint[2]], "reduction-projection");
    line(camera, refPoint, "dmpe-ray-reference");
    line(camera, predPoint, "dmpe-ray-prediction");
    line(refPoint, predPoint, "dmpe-residual");

    const [camX, camY] = project(camera);
    const [gtX, gtY] = project(refPoint);
    const [prX, prY] = project(predPoint);
    elements.push(
      element("circle", {cx: camX, cy: camY, r: 4, class: "dmpe-camera-point"}),
      element("circle", {cx: gtX, cy: gtY, r: 5, class: "dmpe-reference-point"}),
      element("rect", {x: prX - 5, y: prY - 5, width: 10, height: 10, rx: 1, class: "dmpe-prediction-point"}),
    );
    geometry.replaceChildren(...elements);
  }

  function showPoints(refPoint, predPoint, animate) {
    const target = [refPoint, predPoint];
    const previous = displayedPoints;
    if (pointFrame) cancelAnimationFrame(pointFrame);
    pointFrame = 0;

    if (!animate || !previous || reducedMotion.matches) {
      displayedPoints = target;
      drawScene(...displayedPoints, viewAngle);
      return;
    }

    const started = performance.now();
    const step = (now) => {
      const progress = Math.min(1, (now - started) / 230);
      const ease = 1 - (1 - progress) ** 3;
      displayedPoints = target.map((point, index) => point.map((value, axis) => {
        const from = previous[index][axis];
        return from + (value - from) * ease;
      }));
      drawScene(...displayedPoints, viewAngle);
      pointFrame = progress < 1 ? requestAnimationFrame(step) : 0;
    };
    pointFrame = requestAnimationFrame(step);
  }

  function showResult(prefix, ratio, passes) {
    const score = $(`reduction-${prefix}-score`);
    score.textContent = ratio.toFixed(3);
    score.dataset.result = passes ? "pass" : "fail";
    const status = $(`reduction-${prefix}-pass`);
    status.textContent = passes ? "Pass · below 1.25" : "Fail · 1.25 or above";
    status.dataset.result = passes ? "pass" : "fail";
  }

  function update(animate = false) {
    const r = reference.valueAsNumber;
    const predictedRange = prediction.valueAsNumber;
    const angleBetween = rayAngle.valueAsNumber;
    const phi = radians(angleBetween);
    const cosPhi = Math.cos(phi);

    // An out-of-plane rotation puts the prediction on a different 3D ray.
    const refPoint = referenceRay.map((part) => r * part);
    const predPoint = [predictedRange * cosPhi * referenceRay[0], predictedRange * Math.sin(phi),
      predictedRange * cosPhi * referenceRay[2]];
    const shortRange = Math.min(r, predictedRange);
    const error = Math.hypot(predictedRange - r, 2 * Math.sqrt(r * predictedRange) * Math.sin(phi / 2));
    const dmpeRatio = 1 + error / shortRange;
    // Cancel the shared cos(theta) term when dividing the two optical-axis projections.
    const projectedPrediction = predictedRange * cosPhi;
    const depthRatio = Math.max(r / projectedPrediction, projectedPrediction / r);
    const aligned = angleBetween === 0;

    $("reduction-ref-value").value = `${rangeFormat.format(r)} m`;
    $("reduction-pred-value").value = `${rangeFormat.format(predictedRange)} m`;
    $("reduction-angle-value").value = `${angleBetween}°`;
    showResult("dmpe", dmpeRatio, error < 0.25 * shortRange);
    showResult("depth", depthRatio, depthRatio < 1.25);

    const state = $("reduction-state");
    state.dataset.aligned = String(aligned);
    state.textContent = aligned ? "Same ray. The two ratios and their pass decisions coincide."
      : "Different rays. The 3D error includes a sideways component.";
    $("reduction-depths").textContent =
      `Reference depth: ${refPoint[2].toFixed(2)} m · prediction depth: ${predPoint[2].toFixed(2)} m`;
    $("reduction-desc").textContent =
      `The rays differ by ${angleBetween} degrees. The DMPE ratio is ${dmpeRatio.toFixed(3)} and the depth ratio is ${depthRatio.toFixed(3)}.`;
    showPoints(refPoint, predPoint, animate);
  }

  [reference, prediction, rayAngle].forEach((control) => control.addEventListener("input", () => update()));
  $("reduction-align").addEventListener("click", () => {
    rayAngle.value = "0";
    update(true);
  });

  const demo = document.querySelector(".dmpe-reduction");
  const minAngle = 45;
  const maxAngle = 90;
  const period = 30000;
  let frame = 0;
  let startTime = 0;
  let inView = false;

  function startRotation() {
    if (frame || reducedMotion.matches) return;
    startTime = performance.now();
    const step = (now) => {
      const phase = ((now - startTime) % period) / period;
      viewAngle = (minAngle + maxAngle) / 2
        - (maxAngle - minAngle) / 2 * Math.cos(2 * Math.PI * phase);
      if (!pointFrame) drawScene(...displayedPoints, viewAngle);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  function stopRotation() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }

  if (reducedMotion.matches) {
    viewAngle = 60;
  }
  update();

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries) => {
      inView = entries.some((entry) => entry.isIntersecting);
      if (inView) startRotation();
      else stopRotation();
    }, {threshold: .2});
    observer.observe(demo);
  } else {
    startRotation();
  }

  reducedMotion.addEventListener?.("change", () => {
    stopRotation();
    if (reducedMotion.matches) {
      viewAngle = 60;
      update();
    } else if (inView) {
      startRotation();
    }
  });
})();
