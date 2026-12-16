(async () => {
  "use strict";

  const count = document.getElementById("dataset-download-count");
  if (!count) return;

  try {
    const response = await fetch("https://huggingface.co/api/datasets/DengKaiCQ/LongRecon?expand=downloadsAllTime", {
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (!response.ok) return;
    const {downloadsAllTime} = await response.json();
    if (Number.isSafeInteger(downloadsAllTime) && downloadsAllTime > 50_000) {
      count.textContent = `${downloadsAllTime.toLocaleString("en-US")} total downloads`;
      count.hidden = false;
    }
  } catch {
    // Leave the count hidden when the Hub cannot be reached.
  }
})();
