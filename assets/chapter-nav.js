(() => {
  "use strict";

  const sidebar = document.querySelector(".chapter-sidebar");
  const menu = document.getElementById("chapter-nav");
  const toggle = sidebar?.querySelector(".chapter-toggle");
  if (!menu || !toggle) return;
  sidebar.classList.add("is-enhanced");

  const menuIsOpen = () => toggle.getAttribute("aria-expanded") === "true";
  function closeMenu() {
    toggle.setAttribute("aria-expanded", "false");
  }

  toggle.addEventListener("click", () => toggle.setAttribute("aria-expanded", String(!menuIsOpen())));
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
  let activeLink;
  let frame = 0;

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
  }

  function scheduleUpdate() {
    if (!frame) frame = requestAnimationFrame(updateChapter);
  }

  window.addEventListener("scroll", scheduleUpdate, {passive: true});
  window.addEventListener("resize", scheduleUpdate);
  window.addEventListener("pageshow", scheduleUpdate);
  scheduleUpdate();
})();
