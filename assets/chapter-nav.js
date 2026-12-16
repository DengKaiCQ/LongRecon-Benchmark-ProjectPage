(() => {
  "use strict";

  const sidebar = document.querySelector(".chapter-sidebar");
  const menu = document.getElementById("chapter-nav");
  const toggle = sidebar?.querySelector(".chapter-toggle");
  if (!menu || !toggle) return;
  sidebar.classList.add("is-enhanced");
  const highlight = menu.querySelector(".chapter-highlight");
  let activeLink;
  let hoveredLink;

  const menuIsOpen = () => toggle.getAttribute("aria-expanded") === "true";
  function closeMenu() {
    toggle.setAttribute("aria-expanded", "false");
    hoveredLink = undefined;
    updateHighlight();
  }

  toggle.addEventListener("click", () => {
    if (menuIsOpen()) {
      closeMenu();
    } else {
      toggle.setAttribute("aria-expanded", "true");
      updateHighlight();
    }
  });
  menu.addEventListener("pointerover", (event) => {
    if (event.pointerType === "touch") return;
    const link = event.target.closest("a[href]");
    if (!link || link === hoveredLink) return;
    hoveredLink = link;
    updateHighlight();
  });
  menu.addEventListener("pointerleave", () => {
    hoveredLink = undefined;
    updateHighlight();
  });
  menu.addEventListener("click", (event) => {
    if (event.target.closest("a[href]") && menuIsOpen()) {
      toggle.focus({preventScroll: true});
      closeMenu();
    }
  });
  document.addEventListener("pointerdown", (event) => {
    if (menuIsOpen() && !sidebar.contains(event.target)) closeMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menuIsOpen()) {
      closeMenu();
      toggle.focus({preventScroll: true});
    }
  });

  const chapters = Array.from(menu.querySelectorAll('.chapter-group a[href^="#"]'), (link) => ({
    link,
    section: document.getElementById(link.dataset.chapterStart || link.hash.slice(1)),
  })).filter(({section}) => section);
  let frame = 0;

  function updateHighlight() {
    if (!highlight) return;
    const link = hoveredLink || activeLink;
    const height = link?.offsetHeight ?? 0;
    if (!height) {
      menu.classList.remove("has-highlight");
      return;
    }

    highlight.style.setProperty("--chapter-highlight-y", `${link.offsetTop}px`);
    highlight.style.height = `${height}px`;
    highlight.hidden = false;
    menu.classList.add("has-highlight");
  }

  function updateChapter() {
    frame = 0;
    const readingLine = Math.min(104, window.innerHeight * .18);
    const atBottom = window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    let nextLink = atBottom ? chapters.at(-1)?.link : undefined;
    if (!atBottom) {
      for (const {link, section} of chapters) {
        if (section.getBoundingClientRect().top > readingLine) break;
        nextLink = link;
      }
    }
    if (nextLink === activeLink) return;
    activeLink?.removeAttribute("aria-current");
    activeLink = nextLink;
    activeLink?.setAttribute("aria-current", "location");
    updateHighlight();
  }

  function scheduleUpdate() {
    if (!frame) frame = requestAnimationFrame(updateChapter);
  }

  window.addEventListener("scroll", scheduleUpdate, {passive: true});
  window.addEventListener("resize", () => {
    updateHighlight();
    scheduleUpdate();
  });
  window.addEventListener("pageshow", scheduleUpdate);
  scheduleUpdate();
})();
