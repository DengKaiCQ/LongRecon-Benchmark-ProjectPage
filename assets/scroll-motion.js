(() => {
  "use strict";

  function revealOnScroll() {
    if (!("IntersectionObserver" in window)) return;

    const targets = document.querySelectorAll(`
      main .section-head > :is(h2, h3, p),
      .explorer, .video-showcase, .comparison-table, .sequence-table-wrap,
      .illustration-grid > .illustration, .complexity-card,
      .evaluation-cost-card, .dmpe-demo, .citation-placeholder
    `);

    function markPending(target, aboveViewport) {
      target.style.setProperty("--reveal-direction", aboveViewport ? "-1" : "1");
      target.classList.add("is-pending");
    }

    const observer = new IntersectionObserver((entries) => {
      let delay = 0;
      for (const {target, isIntersecting, boundingClientRect, rootBounds} of entries) {
        if (isIntersecting) {
          if (!target.classList.contains("is-pending")) continue;
          target.style.setProperty("--reveal-delay", `${delay}ms`);
          target.classList.remove("is-pending");
          delay = Math.min(delay + 55, 165);
        } else {
          const aboveViewport = boundingClientRect.bottom <= (rootBounds?.top ?? 0);
          const belowViewport = boundingClientRect.top >= (rootBounds?.bottom ?? window.innerHeight);
          if (aboveViewport || belowViewport) markPending(target, aboveViewport);
        }
      }
    });

    const initialPositions = Array.from(targets, (target) => [target, target.getBoundingClientRect()]);
    for (const [target, {top, bottom}] of initialPositions) {
      target.classList.add("scroll-reveal");
      if (bottom <= 0 || top >= window.innerHeight) markPending(target, bottom <= 0);
      observer.observe(target);
    }

    document.addEventListener("focusin", (event) => {
      const target = event.target.closest(".scroll-reveal.is-pending");
      if (!target) return;
      target.classList.remove("is-pending");
    });
  }

  function moveWithScroll() {
    const hero = document.querySelector(".hero");
    if (!hero) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const nearbyHeadings = new Set();
    let heroHeight = Math.max(1, hero.offsetHeight);
    let heroProgress = -1;
    let frame = 0;
    hero.classList.add("has-parallax");

    function update() {
      frame = 0;
      if (reducedMotion.matches) return;
      const halfViewport = Math.max(1, window.innerHeight / 2);
      const offsets = Array.from(nearbyHeadings, (heading) => {
        const {top, height} = heading.getBoundingClientRect();
        const position = (top + height / 2 - halfViewport) / halfViewport;
        return [heading, -8 * Math.max(-1, Math.min(1, position))];
      });
      const next = Math.max(0, Math.min(1, window.scrollY / heroHeight));
      if (next !== heroProgress) {
        heroProgress = next;
        hero.style.setProperty("--hero-drift", `${(next * 4).toFixed(2)}%`);
      }
      for (const [heading, offset] of offsets) {
        heading.style.setProperty("--section-drift", `translateY(${offset.toFixed(2)}px)`);
      }
    }

    function scheduleUpdate() {
      if (frame || reducedMotion.matches) return;
      if (!nearbyHeadings.size && heroProgress === 1 && window.scrollY >= heroHeight) return;
      frame = requestAnimationFrame(update);
    }

    if ("IntersectionObserver" in window) {
      const observer = new IntersectionObserver((entries) => {
        for (const {target, isIntersecting} of entries) {
          if (isIntersecting) nearbyHeadings.add(target);
          else nearbyHeadings.delete(target);
        }
        scheduleUpdate();
      }, {rootMargin: "48px 0px"});
      for (const heading of document.querySelectorAll("main .section-head")) observer.observe(heading);
    }

    window.addEventListener("scroll", scheduleUpdate, {passive: true});
    window.addEventListener("resize", () => {
      heroHeight = Math.max(1, hero.offsetHeight);
      scheduleUpdate();
    });
    reducedMotion.addEventListener("change", scheduleUpdate);
    scheduleUpdate();
  }

  revealOnScroll();
  moveWithScroll();
})();
