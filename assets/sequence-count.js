(() => {
  "use strict";

  const numberPattern = /\d[\d,]*(?:\.\d+)?/g;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const canObserve = "IntersectionObserver" in window;

  function prepare(element) {
    const text = element.textContent.trim();
    const tokens = [];
    for (const match of text.matchAll(numberPattern)) {
      const raw = match[0];
      tokens.push({
        value: Number(raw.replace(/,/g, "")),
        decimals: raw.includes(".") ? raw.length - raw.indexOf(".") - 1 : 0,
        grouped: raw.includes(","),
        leadingZeros: /^0\d+$/.test(raw) ? raw.length : 0,
        start: match.index,
        end: match.index + raw.length,
      });
    }
    if (!tokens.length) return null;

    const pieces = [];
    let cursor = 0;
    for (const token of tokens) {
      if (token.start > cursor) pieces.push({text: text.slice(cursor, token.start)});
      pieces.push({token});
      cursor = token.end;
    }
    if (cursor < text.length) pieces.push({text: text.slice(cursor)});

    if (element.classList.contains("count-value")) return {text, pieces, span: element};

    const span = document.createElement("span");
    span.className = "count-value";
    span.textContent = text;
    element.replaceChildren(span);
    span.style.minWidth = `${span.getBoundingClientRect().width}px`;
    return {text, pieces, span};
  }

  function formatNumber(value, token) {
    const formatted = value.toLocaleString("en-US", {
      useGrouping: token.grouped,
      minimumFractionDigits: token.decimals,
      maximumFractionDigits: token.decimals,
    });
    return token.leadingZeros ? formatted.padStart(token.leadingZeros, "0") : formatted;
  }

  function render(items, progress) {
    for (const item of items) {
      if (progress >= 1) {
        item.span.textContent = item.text;
        continue;
      }
      let result = "";
      for (const piece of item.pieces) {
        result += piece.token
          ? formatNumber(piece.token.value * progress, piece.token)
          : piece.text;
      }
      item.span.textContent = result;
    }
  }

  const groups = [];

  function createGroup(container, items, animateBars = false) {
    if (!items.length) return;

    if (!canObserve) {
      render(items, 1);
      return;
    }

    const duration = 700;
    let frame = 0;
    let startTime = 0;
    let inView = false;

    function stop() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    }

    function start() {
      stop();
      if (reducedMotion.matches) {
        render(items, 1);
        if (animateBars) container.classList.remove("animate");
        return;
      }
      render(items, 0);
      if (animateBars) container.classList.add("animate");
      startTime = performance.now();
      const step = (now) => {
        const progress = Math.min(1, (now - startTime) / duration);
        render(items, progress);
        if (progress < 1) frame = requestAnimationFrame(step);
        else frame = 0;
      };
      frame = requestAnimationFrame(step);
    }

    function leave() {
      stop();
      if (!reducedMotion.matches) render(items, 0);
      if (animateBars) container.classList.remove("animate");
    }

    if (reducedMotion.matches) render(items, 1);
    else render(items, 0);

    const observer = new IntersectionObserver((entries) => {
      const visible = entries.some((entry) => entry.isIntersecting);
      if (visible === inView) return;
      inView = visible;
      if (visible) start();
      else leave();
    }, {threshold: .2});
    observer.observe(container);

    groups.push({
      refresh() {
        if (reducedMotion.matches) {
          stop();
          render(items, 1);
          if (animateBars) container.classList.remove("animate");
        } else if (inView) {
          start();
        } else {
          leave();
        }
      },
    });
  }

  document.querySelectorAll(".quick-stats, .evaluation-cost-card").forEach((container) => {
    createGroup(container, [...container.querySelectorAll(".count-value")].map(prepare).filter(Boolean));
  });

  document.querySelectorAll(".evaluation-example-scores").forEach((scores) => {
    createGroup(scores, [...scores.querySelectorAll("dd")].map(prepare).filter(Boolean));
  });

  const sequenceTable = document.querySelector(".sequence-table");
  if (sequenceTable) {
    createGroup(
      sequenceTable.closest(".sequence-table-wrap") || sequenceTable,
      [...sequenceTable.querySelectorAll("td")].map(prepare).filter(Boolean)
    );
  }

  document.querySelectorAll(".comparison-table").forEach((table) => {
    createGroup(
      table,
      [...table.querySelectorAll("td > span")].map(prepare).filter(Boolean),
      true
    );
  });

  reducedMotion.addEventListener?.("change", () => {
    for (const group of groups) group.refresh();
  });
})();
