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
  const initialShift = {along: 5, side: 2};
  const initialRanges = [20, 40, 60];
  const points = [
    {name: "Pixel A"},
    {name: "Pixel B"},
    {name: "Pixel C"},
  ];
  let selected = 0;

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
  function scalePlot(point, limit) {
    const span = Math.max(80, point.range + limit, point.range + point.along);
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
    const scale = scalePlot(point, pair.limit);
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

  function reset() {
    points.forEach((point, i) => Object.assign(point, initialShift, {range: initialRanges[i]}));
    selected = 0;
    controls[0].checked = true;
    updateControls();
  }

  range.addEventListener("input", () => {
    points[selected].range = range.valueAsNumber;
    updateControls();
  });
  shift.addEventListener("input", () => {
    points[selected].along = shift.valueAsNumber;
    display();
  });
  drift.addEventListener("input", () => {
    points[selected].side = drift.valueAsNumber;
    display();
  });
  controls.forEach((input) => input.addEventListener("change", () => {
    selected = Number(input.value);
    updateControls();
  }));
  byId("dmpe-reset").addEventListener("click", reset);
  reset();
})();
