(() => {
  "use strict";

  const byId = (id) => document.getElementById(id);
  const controls = [...document.querySelectorAll('input[name="dmpe-pixel"]')];
  const rows = [...document.querySelectorAll(".dmpe-pairs tbody tr")];
  const pixelResults = [...document.querySelectorAll("[data-pixel-result]")];
  const figure = byId("dmpe-figure");
  const range = byId("dmpe-range");
  const shift = byId("dmpe-depth");
  const drift = byId("dmpe-drift");
  const cameraAlong = byId("dmpe-camera-along");
  const cameraSide = byId("dmpe-camera-side");
  const cameraOffset = {along: 0, side: 0};
  // The diagram covers −20 to 140 m along the reference ray.
  const scale = 456 / 160;
  const cameraX = 54 + 20 * scale;
  const cameraY = 115;
  const initialShifts = [
    {along: 5, side: 2},
    {along: 6, side: 2},
    {along: 7, side: 2},
  ];
  const initialRanges = [40, 60, 80];
  const points = [
    {name: "Pixel A"},
    {name: "Pixel B"},
    {name: "Pixel C"},
  ];
  let selected = 0;
  let visible = false;
  let playback = null;
  let playbackFrame = 0;
  let idleTimer = 0;
  const renderedPositions = new Map();
  let diagramTargets = new Map();
  let diagramFrame = 0;
  const demo = document.querySelector(".dmpe-demo:not(.dmpe-reduction)");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function score(point) {
    // Both points are expressed in the GT camera frame, after alignment.
    const along = cameraOffset.along + point.along;
    const side = cameraOffset.side + point.side;
    const predictedRangeSquared = (point.range + along) ** 2 + side ** 2;
    const errorSquared = along ** 2 + side ** 2;
    const limitSquared = Math.min(point.range ** 2, predictedRangeSquared) * 0.25 ** 2;
    return {
      along,
      side,
      errorSquared,
      error: Math.sqrt(errorSquared),
      limit: Math.sqrt(limitSquared),
      passed: errorSquared < limitSquared,
    };
  }

  function setPosition(element, coords) {
    for (const [key, value] of Object.entries(coords)) element.setAttribute(key, String(value));
  }

  function paintDiagram(blend) {
    let moving = false;
    for (const [id, target] of diagramTargets) {
      const previous = renderedPositions.get(id) ?? target;
      const position = {};
      for (const [coordinate, value] of Object.entries(target)) {
        const delta = value - previous[coordinate];
        const next = blend < 1 && Math.abs(delta) > .12 ? previous[coordinate] + delta * blend : value;
        position[coordinate] = next;
        if (next !== value) moving = true;
      }
      setPosition(byId(id), position);
      renderedPositions.set(id, position);
    }
    return moving;
  }

  function updateDiagram(targets) {
    diagramTargets = new Map(targets);
    for (const id of renderedPositions.keys()) {
      if (!diagramTargets.has(id)) renderedPositions.delete(id);
    }
    for (const [id, target] of diagramTargets) {
      if (renderedPositions.has(id)) continue;
      setPosition(byId(id), target);
      renderedPositions.set(id, target);
    }
    const largeMove = targets.some(([id, target]) => {
      const previous = renderedPositions.get(id);
      return previous && Object.entries(target).some(([key, value]) => Math.abs(value - previous[key]) >= 10);
    });
    if (reducedMotion.matches || (!diagramFrame && !largeMove)) {
      if (diagramFrame) cancelAnimationFrame(diagramFrame);
      diagramFrame = 0;
      paintDiagram(1);
      return;
    }
    if (diagramFrame) return;

    let previousTime = performance.now();
    const step = (now) => {
      const elapsed = Math.max(0, Math.min(48, now - previousTime));
      const blend = reducedMotion.matches ? 1 : 1 - Math.exp(-elapsed / 48);
      previousTime = now;
      diagramFrame = paintDiagram(blend) ? requestAnimationFrame(step) : 0;
    };
    diagramFrame = requestAnimationFrame(step);
  }

  function placeCameraLabel(x, y, occupied) {
    const offsets = [[-25, 29], [-25, -22], [44, 29], [44, -22], [-47, 9], [0, 49], [0, -44]];
    const halfWidth = 34;
    for (const [dx, dy] of offsets) {
      const labelX = Math.max(70, Math.min(488, x + dx));
      const labelY = Math.max(28, Math.min(206, y + dy));
      const isClear = occupied.every(([otherX, otherY, otherHalfWidth]) =>
        Math.abs(labelX - otherX) > halfWidth + otherHalfWidth || Math.abs(labelY - otherY) > 17);
      if (isClear) return {x: labelX, y: labelY};
    }
    return {x: 70, y: 204};
  }

  function display() {
    const point = points[selected];
    const scores = points.map(score);
    const pair = scores[selected];
    const gtX = cameraX + point.range * scale;
    const predX = gtX + pair.along * scale;
    const predY = cameraY - pair.side * scale;
    const positions = [
      ["dmpe-gt-point", {cx: gtX}],
      ["dmpe-gt-range", {x2: gtX}],
      ["dmpe-pred-point", {x: predX - 5, y: predY - 5}],
      ["dmpe-pred-range", {x2: predX, y2: predY}],
      ["dmpe-residual", {x1: gtX, x2: predX, y2: predY}],
      ["dmpe-tolerance", {cx: gtX, r: pair.limit * scale}],
    ];
    const errorMid = [(gtX + predX) / 2, (cameraY + predY) / 2];
    const belowRay = pair.side < 0;
    const gtLabel = [gtX, cameraY + (belowRay ? -22 : 22)];
    const predLabel = [Math.max(104, Math.min(456, predX - 22)), predY + (belowRay ? 20 : -16)];
    const errorLabel = [Math.min(510, Math.max(predLabel[0] + 54, errorMid[0])), errorMid[1] + (belowRay ? 25 : -25)];
    const refLeader = belowRay ? 4 : -9;
    const predLeader = belowRay ? -9 : 4;
    for (const [id, midpoint, label, leader] of [
      ["gt", [gtX, cameraY], gtLabel, refLeader], ["pred", [predX, predY], predLabel, predLeader], ["error", errorMid, errorLabel, predLeader],
    ]) {
      positions.push([`dmpe-${id}-label`, {x: label[0], y: label[1]}]);
      positions.push([`dmpe-${id}-leader`, {
        x1: midpoint[0], y1: midpoint[1], x2: label[0], y2: label[1] + leader,
      }]);
    }

    const predCamX = cameraX + cameraOffset.along * scale;
    const predCamY = cameraY - cameraOffset.side * scale;
    const cameraMoved = cameraOffset.along !== 0 || cameraOffset.side !== 0;
    if (cameraMoved) {
      const cameraLabel = placeCameraLabel(predCamX, predCamY, [
        [80, 103, 27], [cameraX, cameraY + 4, 8], [...gtLabel, 36], [...predLabel, 40], [...errorLabel, 13],
        [gtX, cameraY + 5, 9], [predX, predY + 5, 9],
      ]);
      const leaderEnd = cameraLabel.y + (cameraLabel.y < predCamY ? 4 : -11);
      positions.push(
        ["dmpe-camera-offset", {x2: predCamX, y2: predCamY}],
        ["dmpe-camera-ray", {x1: predCamX, y1: predCamY, x2: predX, y2: predY}],
        ["dmpe-pred-camera-leader", {x1: predCamX, y1: predCamY, x2: cameraLabel.x, y2: leaderEnd}],
        ["dmpe-pred-camera", {cx: predCamX, cy: predCamY}],
        ["dmpe-pred-camera-label", cameraLabel],
      );
    }
    updateDiagram(positions);
    figure.classList.toggle("has-pred-camera", cameraMoved);

    const m = (value) => `${value.toFixed(2)} m`;
    const signedMetres = (value) => `${value > 0 ? "+" : ""}${m(value)}`;
    byId("dmpe-range-value").value = `${point.range} m`;
    byId("dmpe-depth-value").value = signedMetres(point.along);
    byId("dmpe-drift-value").value = signedMetres(point.side);
    byId("dmpe-camera-along-value").value = signedMetres(cameraOffset.along);
    byId("dmpe-camera-side-value").value = signedMetres(cameraOffset.side);
    const result = pair.passed ? "Pass" : "Fail";
    byId("dmpe-selected").textContent = `${point.name} · 3D error ↓ ${m(pair.error)} · δ₁ limit ${m(pair.limit)} · ${result}`;
    byId("dmpe-selected").dataset.result = pair.passed ? "pass" : "fail";
    byId("dmpe-diagram-desc").textContent =
      `${point.name}, reference at ${point.range} metres. The green circle marks the reference point and the red square marks the aligned prediction. ` +
      (cameraMoved ? `The predicted camera is translated ${signedMetres(cameraOffset.along)} along the ray and ${signedMetres(cameraOffset.side)} sideways. ` : "") +
      `The solid red line is the 3D error: ${m(pair.error)}. The current δ₁ limit is ${m(pair.limit)}. ${result}.`;

    const sum = scores.reduce((total, item) => total + item.errorSquared, 0);
    const passing = scores.filter((item) => item.passed).length;
    byId("dmpe-rmse").textContent = m(Math.sqrt(sum / points.length));
    byId("dmpe-delta").textContent = `${(100 * passing / points.length).toFixed(1)}%`;
    byId("dmpe-count").textContent = `${passing} of ${points.length} matched pixels pass`;

    rows.forEach((row, index) => {
      const item = scores[index];
      const verdict = item.passed ? "Pass" : "Fail";
      const pixel = points[index];
      const previousResult = pixelResults[index].dataset.result;
      pixelResults[index].textContent = verdict;
      pixelResults[index].dataset.result = item.passed ? "pass" : "fail";
      if (previousResult !== pixelResults[index].dataset.result) {
        pixelResults[index].classList.remove("is-changing");
        void pixelResults[index].offsetWidth;
        pixelResults[index].classList.add("is-changing");
      }
      controls[index].setAttribute("aria-label", `${pixel.name}, ${pixel.range} metres, ${verdict}`);
      row.classList.toggle("is-selected", index === selected);
      const [, error, squaredError, limit, decision] = row.cells;
      error.textContent = m(item.error);
      squaredError.textContent = `${item.errorSquared.toFixed(2)} m²`;
      limit.textContent = m(item.limit);
      decision.textContent = verdict;
      decision.dataset.result = item.passed ? "pass" : "fail";
    });
  }

  function updateControls() {
    const point = points[selected];
    range.value = String(point.range);
    const minShift = Math.max(-24, 0.25 - point.range);
    point.along = Math.max(minShift, point.along);
    shift.min = String(minShift);
    shift.value = String(point.along);
    drift.value = String(point.side);
    display();
  }

  function stopPlayback(restore = false) {
    if (!playback) return;
    if (playbackFrame) cancelAnimationFrame(playbackFrame);
    playbackFrame = 0;
    if (restore) {
      playback.point.along = playback.along;
      playback.point.side = playback.side;
      if (points[selected] === playback.point) updateControls();
      else display();
    }
    playback = null;
  }

  function clearIdleTimer() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = 0;
  }

  function scheduleIdlePlayback() {
    clearIdleTimer();
    if (!visible || reducedMotion.matches || playback) return;
    idleTimer = setTimeout(() => {
      idleTimer = 0;
      startPlayback();
    }, 15000);
  }

  function startPlayback() {
    if (!visible || reducedMotion.matches || playback) return;
    const point = points[selected];
    const targetAlong = point.along;
    const targetSide = point.side;
    if (targetAlong === 0 && targetSide === 0) {
      scheduleIdlePlayback();
      return;
    }
    clearIdleTimer();
    playback = {point, along: targetAlong, side: targetSide};
    point.along = 0;
    point.side = 0;
    updateControls();
    const started = performance.now();
    const duration = 900;
    const step = (now) => {
      const t = Math.min(1, (now - started) / duration);
      const eased = t * t * (3 - 2 * t);
      point.along = targetAlong * eased;
      point.side = targetSide * eased;
      updateControls();
      if (t < 1) {
        playbackFrame = requestAnimationFrame(step);
      } else {
        playbackFrame = 0;
        point.along = targetAlong;
        point.side = targetSide;
        updateControls();
        playback = null;
        scheduleIdlePlayback();
      }
    };
    playbackFrame = requestAnimationFrame(step);
  }

  function reset() {
    points.forEach((point, i) => Object.assign(point, initialShifts[i], {range: initialRanges[i]}));
    selected = 0;
    cameraOffset.along = 0;
    cameraOffset.side = 0;
    cameraAlong.value = "0";
    cameraSide.value = "0";
    controls[0].checked = true;
    updateControls();
  }

  range.addEventListener("input", () => {
    stopPlayback();
    points[selected].range = range.valueAsNumber;
    updateControls();
    scheduleIdlePlayback();
  });
  shift.addEventListener("input", () => {
    stopPlayback();
    points[selected].along = shift.valueAsNumber;
    display();
    scheduleIdlePlayback();
  });
  drift.addEventListener("input", () => {
    stopPlayback();
    points[selected].side = drift.valueAsNumber;
    display();
    scheduleIdlePlayback();
  });
  for (const [control, direction] of [[cameraAlong, "along"], [cameraSide, "side"]]) {
    control.addEventListener("input", () => {
      stopPlayback(true);
      cameraOffset[direction] = control.valueAsNumber;
      display();
      scheduleIdlePlayback();
    });
  }
  controls.forEach((input) => {
    input.addEventListener("change", () => {
      stopPlayback(true);
      selected = Number(input.value);
      updateControls();
      startPlayback();
    });
    input.addEventListener("click", () => {
      if (selected !== Number(input.value)) return;
      stopPlayback(true);
      updateControls();
      startPlayback();
    });
  });
  byId("dmpe-reset").addEventListener("click", () => {
    stopPlayback();
    reset();
    scheduleIdlePlayback();
  });

  reset();

  if (demo) {
    if ("IntersectionObserver" in window) {
      const observer = new IntersectionObserver((entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        if (visible) {
          startPlayback();
        } else {
          clearIdleTimer();
          stopPlayback(true);
        }
      }, {threshold: .2});
      observer.observe(demo);
    } else {
      visible = true;
      startPlayback();
    }
  }

  reducedMotion.addEventListener?.("change", () => {
    if (reducedMotion.matches) {
      clearIdleTimer();
      stopPlayback(true);
    } else if (visible) {
      startPlayback();
    }
  });

  // Native range inputs jump to the clicked value. Intercept that first change
  // and ease the value to the target so the thumb and both DMPE diagrams glide.
  const sliders = [...document.querySelectorAll(".dmpe-controls input[type=range]")];
  const sliderStates = new Map();
  const sliderDuration = 220;
  const sliderDragThreshold = 3;
  let activeSlider = null;

  for (const input of sliders) {
    const state = {
      pointerId: null,
      moved: false,
      startX: 0,
      startY: 0,
      current: input.valueAsNumber,
      frame: 0,
    };
    sliderStates.set(input, state);
    input.addEventListener("pointerdown", (event) => {
      if (!event.isPrimary) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      stopSliderAnimation(state);
      state.pointerId = event.pointerId;
      state.moved = false;
      state.startX = event.clientX;
      state.startY = event.clientY;
      state.current = input.valueAsNumber;
      activeSlider = input;
    });
  }

  function sliderValue(input, value) {
    const min = Number(input.min);
    const max = Number(input.max);
    const clamped = Math.min(max, Math.max(min, value));
    if (input.step === "any") return clamped;
    const step = Number(input.step);
    if (!step) return clamped;
    const decimals = input.step.includes(".") ? input.step.split(".")[1].length : 0;
    const snapped = min + Math.round((clamped - min) / step) * step;
    return Number(snapped.toFixed(decimals));
  }

  function emitSliderValue(input, value) {
    if (input.valueAsNumber === value) return;
    input.value = String(value);
    input.dispatchEvent(new Event("input", {bubbles: true}));
  }

  function stopSliderAnimation(state) {
    if (state.frame) cancelAnimationFrame(state.frame);
    state.frame = 0;
  }

  function animateSlider(input, state, from, target) {
    stopSliderAnimation(state);
    if (reducedMotion.matches) {
      emitSliderValue(input, target);
      state.current = target;
      return;
    }
    let started = 0;
    const tick = (now) => {
      if (!started) started = now;
      const progress = Math.min(1, (now - started) / sliderDuration);
      const eased = 1 - (1 - progress) ** 3;
      const value = sliderValue(input, from + (target - from) * eased);
      emitSliderValue(input, value);
      state.current = value;
      if (progress < 1) {
        state.frame = requestAnimationFrame(tick);
      } else {
        state.frame = 0;
        emitSliderValue(input, target);
        state.current = target;
      }
    };
    state.frame = requestAnimationFrame(tick);
  }

  window.addEventListener("pointermove", (event) => {
    if (!activeSlider) return;
    const state = sliderStates.get(activeSlider);
    if (!state || state.pointerId !== event.pointerId || state.moved) return;
    if (Math.hypot(event.clientX - state.startX, event.clientY - state.startY) <= sliderDragThreshold) return;
    state.moved = true;
    stopSliderAnimation(state);
  }, {passive: true});

  function releaseSlider(event) {
    if (!activeSlider) return;
    const state = sliderStates.get(activeSlider);
    if (state && state.pointerId !== event.pointerId) return;
    if (state) {
      state.pointerId = null;
      state.moved = false;
    }
    activeSlider = null;
  }
  window.addEventListener("pointerup", releaseSlider, {passive: true});
  window.addEventListener("pointercancel", releaseSlider, {passive: true});

  document.addEventListener("input", (event) => {
    const input = event.target;
    const state = sliderStates.get(input);
    if (!state || !event.isTrusted) return;
    if (state.pointerId === null || state.moved) {
      stopSliderAnimation(state);
      state.current = input.valueAsNumber;
      return;
    }
    const target = input.valueAsNumber;
    const from = state.current;
    if (target === from) return;
    event.stopImmediatePropagation();
    input.value = String(from);
    animateSlider(input, state, from, target);
  }, true);
})();
