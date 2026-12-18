(() => {
  "use strict";

  const picker = document.getElementById("layer-picker");
  const button = document.getElementById("layer-picker-button");
  const label = document.getElementById("layer-picker-label");
  const menu = document.getElementById("layer-picker-menu");
  const select = document.getElementById("layer-mode");
  if (!picker || !button || !label || !menu || !select) return;

  const options = [...menu.querySelectorAll(".layer-picker-option")];
  const closeDelay = 160;
  let isOpen = false;
  let closeTimer = 0;
  let activeIndex = -1;

  function selectedIndex() {
    const index = options.findIndex((option) => option.dataset.value === select.value);
    return index < 0 ? 0 : index;
  }

  function sync() {
    const index = selectedIndex();
    const option = options[index];
    label.textContent = option.textContent;
    button.setAttribute("aria-label", `Visible 3D layers: ${option.textContent}`);
    options.forEach((item, itemIndex) => item.setAttribute("aria-selected", String(itemIndex === index)));
    if (select.disabled) close();
  }

  function positionHighlight() {
    const option = options[activeIndex];
    if (!option) return;
    menu.style.setProperty("--picker-highlight-y", `${option.offsetTop}px`);
    menu.style.setProperty("--picker-highlight-height", `${option.offsetHeight}px`);
  }

  function setActive(index) {
    activeIndex = (index + options.length) % options.length;
    options.forEach((option, optionIndex) => option.classList.toggle("is-active", optionIndex === activeIndex));
    button.setAttribute("aria-activedescendant", options[activeIndex].id);
    positionHighlight();
  }

  function updateMenuHeight() {
    picker.style.setProperty("--picker-menu-height", `${menu.offsetHeight}px`);
  }

  function open() {
    if (select.disabled || isOpen) return;
    isOpen = true;
    clearTimeout(closeTimer);
    closeTimer = 0;
    updateMenuHeight();
    picker.classList.add("is-open");
    button.setAttribute("aria-expanded", "true");
    menu.setAttribute("aria-hidden", "false");
    setActive(selectedIndex());
    requestAnimationFrame(() => {
      if (isOpen) positionHighlight();
    });
  }

  function close(returnFocus = false) {
    if (!isOpen) return;
    isOpen = false;
    clearTimeout(closeTimer);
    closeTimer = 0;
    picker.classList.remove("is-open");
    button.setAttribute("aria-expanded", "false");
    menu.setAttribute("aria-hidden", "true");
    button.removeAttribute("aria-activedescendant");
    options.forEach((option) => option.classList.remove("is-active"));
    activeIndex = -1;
    if (returnFocus) button.focus({preventScroll: true});
  }

  function closeLater() {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      closeTimer = 0;
      close();
    }, closeDelay);
  }

  function choose(index) {
    const option = options[index];
    if (!option) return;
    select.value = option.dataset.value;
    select.dispatchEvent(new Event("change", {bubbles: true}));
    sync();
    close();
  }

  button.addEventListener("click", () => {
    if (select.disabled) return;
    if (isOpen) close();
    else open();
  });
  picker.addEventListener("pointerenter", (event) => {
    if (event.pointerType !== "touch") open();
  });
  picker.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "touch") closeLater();
  });
  menu.addEventListener("pointerenter", () => {
    clearTimeout(closeTimer);
    closeTimer = 0;
  });
  for (const option of options) {
    option.addEventListener("pointerenter", () => setActive(options.indexOf(option)));
    option.addEventListener("click", () => choose(options.indexOf(option)));
  }
  document.addEventListener("pointerdown", (event) => {
    if (isOpen && !picker.contains(event.target)) close();
  });
  button.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) open();
      else setActive(activeIndex + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Enter" || event.key === " ") {
      if (isOpen) {
        event.preventDefault();
        if (activeIndex >= 0) choose(activeIndex);
      }
    } else if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      close(true);
    } else if (event.key === "Tab" && isOpen) {
      close();
    }
  });
  select.addEventListener("change", sync);

  new MutationObserver(() => {
    button.disabled = select.disabled;
    if (select.disabled) close();
    else sync();
  }).observe(select, {attributes: true, attributeFilter: ["disabled"]});
  button.disabled = select.disabled;
  sync();
  updateMenuHeight();
  if ("ResizeObserver" in window) new ResizeObserver(updateMenuHeight).observe(menu);

  for (const control of document.querySelectorAll(".viewer-tools .viewer-glass, .viewer-label.viewer-glass")) {
    let frame = 0;
    let pointerX = 0;
    let pointerY = 0;
    function paintGlass() {
      frame = 0;
      const rect = control.getBoundingClientRect();
      const x = Math.max(0, Math.min(100, (pointerX - rect.left) / Math.max(1, rect.width) * 100));
      const y = Math.max(0, Math.min(100, (pointerY - rect.top) / Math.max(1, rect.height) * 100));
      control.style.setProperty("--glass-x", `${x}%`);
      control.style.setProperty("--glass-y", `${y}%`);
    }
    control.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch") return;
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (!frame) frame = requestAnimationFrame(paintGlass);
    });
    control.addEventListener("pointerleave", () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      control.style.removeProperty("--glass-x");
      control.style.removeProperty("--glass-y");
    });
  }
})();
