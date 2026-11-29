import { estimate, money } from "./savings.js";

const demo = document.querySelector("[data-demo]");
if (demo) {
  const tabs = [...demo.querySelectorAll("[data-tab]")];
  const panels = [...demo.querySelectorAll("[data-panel]")];
  let current = 0;
  let timer;

  const show = (index) => {
    current = index;
    panels.forEach((panel, i) => {
      panel.hidden = i !== index;
    });
    tabs.forEach((tab, i) => {
      tab.setAttribute("aria-pressed", String(i === index));
    });
  };

  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => {
      clearInterval(timer);
      show(i);
    });
  });

  // Rotate on its own until someone chooses, points at it or focuses it.
  const stop = () => clearInterval(timer);
  demo.addEventListener("pointerenter", stop);
  demo.addEventListener("focusin", stop);
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    timer = setInterval(() => show((current + 1) % panels.length), 5000);
  }
}

const form = document.querySelector("[data-savings]");
if (form) {
  const out = (name) => form.querySelector(`[data-out="${name}"]`);
  const update = () => {
    const data = new FormData(form);
    const seats = Number(data.get("seats"));
    const percent = Number(data.get("percent"));
    const result = estimate({ seats, percent, plan: data.get("plan") });
    const top = Math.max(result.value, result.cost);

    out("seats").textContent = String(seats);
    out("percent").textContent = `${percent}%`;
    out("value").textContent = money(result.value);
    out("cost").textContent = money(result.cost);
    out("net").textContent = money(result.net);
    out("breakEven").textContent = `${result.breakEvenPercent.toFixed(1)}%`;
    form.querySelector('[data-bar="value"]').style.width = `${(result.value / top) * 100}%`;
    form.querySelector('[data-bar="cost"]').style.width = `${(result.cost / top) * 100}%`;
  };
  form.addEventListener("input", update);
  form.addEventListener("submit", (event) => event.preventDefault());
  update();
}
