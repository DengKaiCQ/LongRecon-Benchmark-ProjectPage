(() => {
  "use strict";

  const cdf = document.getElementById("complexity-cdf");
  const scatter = document.getElementById("complexity-scatter");
  const cdfTip = document.getElementById("complexity-cdf-tooltip");
  const scatterTip = document.getElementById("complexity-scatter-tooltip");
  const legend = document.querySelector(".complexity-legend");
  const svgNS = "http://www.w3.org/2000/svg";
  const plot = {left: 60, right: 459, top: 22, bottom: 216, maxAngle: 150};

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function toChartPoint(svg, event) {
    const rect = svg.getBoundingClientRect();
    const {width, height} = svg.viewBox.baseVal;
    return {
      x: (event.clientX - rect.left) * width / rect.width,
      y: (event.clientY - rect.top) * height / rect.height,
    };
  }

  function placeTooltip(svg, tooltip, point) {
    const svgRect = svg.getBoundingClientRect();
    const box = svg.parentElement.getBoundingClientRect();
    const {width, height} = svg.viewBox.baseVal;
    const x = svgRect.left - box.left + point.x * svgRect.width / width;
    const y = svgRect.top - box.top + point.y * svgRect.height / height;
    tooltip.hidden = false;
    const padding = 8;
    const gap = 10;
    const tipWidth = tooltip.offsetWidth;
    const tipHeight = tooltip.offsetHeight;
    const beside = x + gap + tipWidth <= box.width - padding ? x + gap : x - gap - tipWidth;
    const left = Math.max(padding, Math.min(box.width - tipWidth - padding, beside));
    const top = Math.max(padding, Math.min(box.height - tipHeight - padding, y - tipHeight / 2));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  const curves = Array.from(cdf.querySelectorAll(".complexity-curve"), (curve) => {
    curve.setAttribute("pathLength", "1");
    const group = Array.from(curve.classList).find((name) => name.startsWith("cg-"));
    const label = legend.querySelector(`.${group}`).textContent.trim().replace(/\s+\(\d+\)$/, "");
    const points = curve.getAttribute("points").trim().split(/\s+/).map((pair) => pair.split(",").map(Number));
    return {group, label, points};
  });

  const crosshair = document.createElementNS(svgNS, "line");
  crosshair.setAttribute("class", "complexity-crosshair");
  crosshair.setAttribute("y1", plot.top);
  crosshair.setAttribute("y2", plot.bottom);
  crosshair.setAttribute("visibility", "hidden");
  crosshair.setAttribute("aria-hidden", "true");
  cdf.append(crosshair);

  const band = document.createElementNS(svgNS, "rect");
  band.setAttribute("class", "complexity-cdf-band");
  band.setAttribute("x", plot.left);
  band.setAttribute("y", plot.top);
  band.setAttribute("width", 0);
  band.setAttribute("height", plot.bottom - plot.top);
  band.setAttribute("visibility", "hidden");
  band.setAttribute("aria-hidden", "true");
  cdf.insertBefore(band, cdf.querySelector(".complexity-gridline"));

  const heading = element("strong", "complexity-tooltip-heading");
  const cdfValues = element("dl", "complexity-tooltip-values");
  for (const curve of curves) {
    const item = element("div", curve.group);
    const key = element("dt");
    key.append(element("span", "complexity-tooltip-dot"), document.createTextNode(curve.label));
    curve.value = element("dd");
    item.append(key, curve.value);
    cdfValues.append(item);
  }
  cdfTip.append(heading, cdfValues);
  let angleIndex = -1;

  function showCDF(index, y) {
    const points = curves[0].points;
    const bounded = Math.max(0, Math.min(points.length - 1, index));
    const [x] = points[bounded];
    if (angleIndex !== bounded) {
      angleIndex = bounded;
      const angle = bounded * plot.maxAngle / (points.length - 1);
      heading.textContent = `${angle.toFixed(angle % 1 ? 1 : 0)}° · cumulative share`;
      for (const curve of curves) {
        const share = 100 * (plot.bottom - curve.points[bounded][1]) / (plot.bottom - plot.top);
        curve.value.textContent = `${Math.min(100, Math.max(0, share)).toFixed(1)}%`;
      }
      crosshair.setAttribute("x1", x);
      crosshair.setAttribute("x2", x);
    }
    band.setAttribute("width", x - plot.left);
    band.setAttribute("visibility", "visible");
    crosshair.setAttribute("visibility", "visible");
    placeTooltip(cdf, cdfTip, {x, y});
  }

  function hideCDF() {
    cdfTip.hidden = true;
    band.setAttribute("visibility", "hidden");
    crosshair.setAttribute("visibility", "hidden");
  }

  function inspectCDF(event) {
    const point = toChartPoint(cdf, event);
    if (point.x < plot.left || point.x > plot.right || point.y < plot.top || point.y > plot.bottom) {
      hideCDF();
      return;
    }
    const proportion = (point.x - plot.left) / (plot.right - plot.left);
    showCDF(Math.round(proportion * (curves[0].points.length - 1)), point.y);
  }

  const samples = Array.from(scatter.querySelectorAll(".complexity-sequence"), (marker) => {
    const title = marker.querySelector("title");
    const [dataset, sequence, elevation, travel] = title.textContent.split(" · ");
    const [x, y] = marker.getAttribute("transform").slice(10, -1).trim().split(/\s+/).map(Number);
    title.remove();
    return {marker, dataset, sequence, elevation, travel, x, y};
  });
  const seqHeading = element("strong", "complexity-tooltip-heading");
  const seqElevation = element("div", "complexity-tooltip-metric");
  const seqTravel = element("div", "complexity-tooltip-metric");
  scatterTip.append(seqHeading, seqElevation, seqTravel);
  let activeSample = -1;

  function showSample(index) {
    if (activeSample !== index) {
      samples[activeSample]?.marker.classList.remove("is-inspected");
      activeSample = index;
      const {marker, dataset, sequence, elevation, travel} = samples[index];
      marker.classList.add("is-inspected");
      seqHeading.textContent = `${dataset} · ${sequence}`;
      seqElevation.textContent = elevation;
      seqTravel.textContent = `${travel.replace(" at ", " of travel at ")}`;
    }
    placeTooltip(scatter, scatterTip, samples[index]);
  }

  function hideSample() {
    samples[activeSample]?.marker.classList.remove("is-inspected");
    activeSample = -1;
    scatterTip.hidden = true;
  }

  function inspectScatter(event) {
    const point = toChartPoint(scatter, event);
    const rect = scatter.getBoundingClientRect();
    const scaleX = rect.width / scatter.viewBox.baseVal.width;
    const scaleY = rect.height / scatter.viewBox.baseVal.height;
    let nearest = -1;
    let distance = 12 ** 2;
    samples.forEach((sample, index) => {
      const gap = ((sample.x - point.x) * scaleX) ** 2 + ((sample.y - point.y) * scaleY) ** 2;
      if (gap <= distance) {
        nearest = index;
        distance = gap;
      }
    });
    if (nearest < 0) hideSample();
    else showSample(nearest);
  }

  function bindInspection(svg, tooltip, inspect, hide, move) {
    svg.setAttribute("tabindex", "0");
    svg.setAttribute("aria-describedby", tooltip.id);
    svg.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "touch") inspect(event);
    });
    svg.addEventListener("pointerleave", (event) => {
      if (event.pointerType !== "touch") hide();
    });
    svg.addEventListener("click", (event) => {
      if (event.detail) inspect(event);
    });
    svg.addEventListener("blur", hide);
    svg.addEventListener("keydown", (event) => {
      if (event.key === "Escape") hide();
      else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        move(event.key === "ArrowRight" ? 1 : -1);
      }
    });
    document.addEventListener("pointerdown", (event) => {
      if (!svg.contains(event.target)) hide();
    });
  }

  bindInspection(cdf, cdfTip, inspectCDF, hideCDF, (step) => {
    const index = angleIndex < 0 ? Math.round(20 * (curves[0].points.length - 1) / plot.maxAngle) : angleIndex + step;
    showCDF(index, 90);
  });
  bindInspection(scatter, scatterTip, inspectScatter, hideSample, (step) => {
    showSample(Math.max(0, Math.min(samples.length - 1, activeSample < 0 ? 0 : activeSample + step)));
  });

  const cards = [...document.querySelectorAll(".complexity-card")];
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let openingObserver;

  function enableOpening() {
    if (!cards.length) return;
    openingObserver?.disconnect();
    openingObserver = undefined;
    for (const card of cards) card.classList.add("animate-ready");
    if (!("IntersectionObserver" in window)) {
      for (const card of cards) card.classList.add("animate");
      return;
    }
    openingObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        entry.target.classList.toggle("animate", entry.isIntersecting);
      }
    }, {threshold: .2});
    for (const card of cards) openingObserver.observe(card);
  }

  function disableOpening() {
    openingObserver?.disconnect();
    openingObserver = undefined;
    for (const card of cards) card.classList.remove("animate-ready", "animate");
  }

  if (reducedMotion.matches) disableOpening();
  else enableOpening();
  reducedMotion.addEventListener?.("change", () => {
    if (reducedMotion.matches) disableOpening();
    else enableOpening();
  });
})();
