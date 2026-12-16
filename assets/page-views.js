(() => {
  "use strict";

  const badge = document.getElementById("page-views");
  if (!badge || location.origin !== "https://dengkaicq.github.io") return;

  badge.addEventListener("load", () => { badge.hidden = false; }, {once: true});
  badge.src = "https://hits.sh/dengkaicq.github.io/LongRecon-Benchmark.svg?label=Page%20views&labelColor=58584b&color=536830";
})();
