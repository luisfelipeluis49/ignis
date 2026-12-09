import { estimate, money } from "./savings.js";

/** Pointer-follow effects. Each mode sets CSS variables the stylesheet reads. */
const TILT = {
  tilt: { ry: 10, rx: 8, spot: false },
  glow: { ry: 8, rx: 6, spot: true },
  soft: { ry: 4, rx: 3, spot: false },
  spot: { ry: 0, rx: 0, spot: true },
};

function bindTilt(el) {
  const mode = TILT[el.dataset.tilt];
  if (!mode) return;
  el.addEventListener("pointermove", (e) => {
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    if (mode.spot) {
      el.style.setProperty("--mx", `${e.clientX - r.left}px`);
      el.style.setProperty("--my", `${e.clientY - r.top}px`);
    }
    if (mode.ry) {
      el.style.setProperty("--ry", `${(x * mode.ry).toFixed(2)}deg`);
      el.style.setProperty("--rx", `${(-y * mode.rx).toFixed(2)}deg`);
    }
  });
  el.addEventListener("pointerleave", () => {
    el.style.setProperty("--ry", "0deg");
    el.style.setProperty("--rx", "0deg");
  });
}

if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  document.querySelectorAll("[data-tilt]").forEach(bindTilt);
}

/** Hero: the corridor chips switch the rotating word, the device panels and the status line. */
function bindScenes() {
  const chips = [...document.querySelectorAll('[data-act="sc.pick"]')];
  if (!chips.length) return;
  const words = [...document.querySelectorAll(".rot > span")];
  const panels = [...document.querySelectorAll("[data-scene-panel]")];
  const status = document.querySelector("[data-scene-status]");
  const pick = (index) => {
    chips.forEach((chip, i) => {
      chip.classList.toggle("on", i === index);
      chip.setAttribute("aria-pressed", String(i === index));
    });
    words.forEach((word, i) => {
      word.className = i === index ? "on" : i < index ? "up" : "down";
    });
    panels.forEach((panel) => {
      panel.hidden = Number(panel.dataset.scenePanel) !== index;
    });
    if (status) status.textContent = `Spark · shown to one person (${chips[index].textContent})`;
  };
  chips.forEach((chip, i) => chip.addEventListener("click", () => pick(i)));
}
bindScenes();

/** FAQ: one answer open at a time, none required. */
function bindFaq() {
  const buttons = [...document.querySelectorAll('[data-act="f.toggle"]')];
  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      const open = button.getAttribute("aria-expanded") !== "true";
      buttons.forEach((b) => {
        const isThis = b === button && open;
        b.setAttribute("aria-expanded", String(isThis));
        b.nextElementSibling.hidden = !isThis;
        b.querySelector(".pm").textContent = isThis ? "–" : "+";
      });
    });
  });
}
bindFaq();

/** Pricing: the savings estimate from savings.js (tested) drives the calculator. */
function bindPricing() {
  const root = document.querySelector("[data-pricing]");
  if (!root) return;
  const out = (name) => root.querySelector(`[data-out="${name}"]`);
  const plans = [...root.querySelectorAll("[data-plan]")];
  let plan = root.querySelector('[data-plan][aria-pressed="true"]')?.dataset.plan ?? "team";
  const update = () => {
    const seats = Number(root.querySelector('[name="seats"]').value);
    const percent = Number(root.querySelector('[name="percent"]').value);
    const r = estimate({ seats, percent, plan });
    const top = Math.max(r.value, r.cost);
    out("seats").textContent = String(seats);
    out("percent").textContent = `${percent}%`;
    out("value").textContent = money(r.value);
    out("cost").textContent = money(r.cost);
    out("net").textContent = money(r.net);
    out("breakEven").textContent = `${r.breakEvenPercent.toFixed(1)}%`;
    root.querySelector('[data-bar="value"]').style.width = `${Math.max(8, (r.value / top) * 100)}%`;
    root.querySelector('[data-bar="cost"]').style.width = `${Math.max(8, (r.cost / top) * 100)}%`;
    plans.forEach((button) => {
      const on = button.dataset.plan === plan;
      button.setAttribute("aria-pressed", String(on));
      button.style.background = on ? "#FF5A26" : "transparent";
      button.style.color = on ? "#0E0E0D" : "#F4F3EF";
    });
  };
  root
    .querySelectorAll("input[type=range]")
    .forEach((input) => input.addEventListener("input", update));
  plans.forEach((button) =>
    button.addEventListener("click", () => {
      plan = button.dataset.plan;
      update();
    }),
  );
}
bindPricing();
