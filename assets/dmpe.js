(() => {
  "use strict";

  const byId = (id) => document.getElementById(id);
  const controls = [...document.querySelectorAll('input[name="dmpe-pixel"]')];
  const rows = [...document.querySelectorAll(".dmpe-pairs tbody tr")];
  const pixelResults = [...document.querySelectorAll("[data-pixel-result]")];
  const range = byId("dmpe-range");
  const shift = byId("dmpe-depth");
  const drift = byId("dmpe-drift");
  const plot = {x: 54, y: 124, width: 456, top: 12, bottom: 218};
  const initialShifts = [
    {along: 5, side: 2},
    {along: 6, side: 2},
    {along: 7, side: 2},
  ];
  const initialRanges = [20, 40, 60];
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
  const demo = document.querySelector(".dmpe-demo:not(.dmpe-reduction)");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function score(point) {
    // Both points are expressed in the GT camera frame, after alignment.
    const predictedRangeSquared = (point.range + point.along) ** 2 + point.side ** 2;
    const errorSquared = point.along ** 2 + point.side ** 2;
    const limitSquared = Math.min(point.range ** 2, predictedRangeSquared) * 0.25 ** 2;
    return {
      errorSquared,
      error: Math.sqrt(errorSquared),
      limit: Math.sqrt(limitSquared),
      passed: errorSquared < limitSquared,
    };
  }

  function setPosition(element, coords) {
    for (const [key, value] of Object.entries(coords)) element.setAttribute(key, String(value));
  }

  let axisDomain = 0;
  let axisCount = 0;
  function scalePlot() {
    const span = 100;
    const targetStep = span / 5;
    const decade = 10 ** Math.floor(Math.log10(targetStep));
    const step = decade * [1, 2, 2.5, 5, 10].find((unit) => unit * decade >= targetStep);
    const count = Math.ceil(span / step);
    const end = count * step;
    if (end !== axisDomain || count !== axisCount) {
      const labels = [];
      const grid = [];
      const ticks = [];
      for (let i = 0; i <= count; i++) {
        const x = plot.x + i * plot.width / count;
        const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
        setPosition(label, {x, y: 238});
        label.textContent = String(i * step);
        labels.push(label);
        if (i) grid.push(`M${x} ${plot.top}V${plot.bottom}`);
        ticks.push(`M${x} ${plot.bottom}v5`);
      }
      byId("dmpe-tick-labels").replaceChildren(...labels);
      setPosition(byId("dmpe-grid-vertical"), {d: grid.join("")});
      setPosition(byId("dmpe-tick-marks"), {d: ticks.join("")});
      axisDomain = end;
      axisCount = count;
    }
    return plot.width / end;
  }

  function display() {
    const point = points[selected];
    const scores = points.map(score);
    const pair = scores[selected];
    const scale = scalePlot();
    const gtX = plot.x + point.range * scale;
    const predX = gtX + point.along * scale;
    const predY = plot.y - point.side * scale;
    setPosition(byId("dmpe-gt-point"), {cx: gtX});
    setPosition(byId("dmpe-gt-range"), {x2: gtX});
    setPosition(byId("dmpe-pred-point"), {x: predX - 5, y: predY - 5});
    setPosition(byId("dmpe-pred-range"), {x2: predX, y2: predY});
    setPosition(byId("dmpe-residual"), {x1: gtX, x2: predX, y2: predY});
    setPosition(byId("dmpe-tolerance"), {cx: gtX, r: pair.limit * scale});
    const gtMid = [(plot.x + gtX) / 2, plot.y];
    const predMid = [plot.x + (predX - plot.x) * .55, plot.y + (predY - plot.y) * .55];
    const errorMid = [(gtX + predX) / 2, (plot.y + predY) / 2];
    const gtLabel = [Math.max(116, gtMid[0]), 146];
    const predLabel = [Math.max(116, predMid[0]), predMid[1] - 14];
    const errorLabel = [Math.min(502, Math.max(predLabel[0] + 46, errorMid[0])), errorMid[1] - 25];
    for (const [id, midpoint, label] of [
      ["gt", gtMid, gtLabel], ["pred", predMid, predLabel], ["error", errorMid, errorLabel],
    ]) {
      setPosition(byId(`dmpe-${id}-label`), {x: label[0], y: label[1]});
      setPosition(byId(`dmpe-${id}-leader`), {
        x1: midpoint[0], y1: midpoint[1], x2: label[0], y2: label[1] + (id === "gt" ? -9 : 4),
      });
    }

    const m = (value) => `${value.toFixed(2)} m`;
    const sign = point.along > 0 ? "+" : "";
    byId("dmpe-range-value").value = `${point.range} m`;
    byId("dmpe-depth-value").value = `${sign}${m(point.along)}`;
    byId("dmpe-drift-value").value = m(point.side);
    const result = pair.passed ? "Pass" : "Fail";
    byId("dmpe-selected").textContent = `${point.name} · 3D error ${m(pair.error)} · δ₁ limit ${m(pair.limit)} · ${result}`;
    byId("dmpe-selected").dataset.result = pair.passed ? "pass" : "fail";
    byId("dmpe-diagram-desc").textContent =
      `${point.name}, reference at ${point.range} metres. The green line is the reference range and the dashed red line is the aligned prediction range. ` +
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
      pixelResults[index].textContent = verdict;
      pixelResults[index].dataset.result = item.passed ? "pass" : "fail";
      controls[index].setAttribute("aria-label", `${pixel.name}, ${pixel.range} metres, ${verdict}`);
      row.classList.toggle("is-selected", index === selected);
      row.cells[1].textContent = m(item.error);
      row.cells[2].textContent = `${item.errorSquared.toFixed(2)} m²`;
      row.cells[3].textContent = m(item.limit);
      row.cells[4].textContent = item.passed ? "Pass" : "Fail";
      row.cells[4].dataset.result = item.passed ? "pass" : "fail";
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
})();
