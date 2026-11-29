// Illustrative savings estimate. Used by the server for the first render and by the browser.

// Grammarly and The Harris Poll, 2022: survey estimate, US businesses, all communication.
export const COST_PER_EMPLOYEE = 12506;

// Planned list price per seat per month, billed annually.
export const PRICES = { team: 29, enterprise: 45 };

export function estimate({ seats, percent, plan }) {
  const price = PRICES[plan];
  const value = (seats * COST_PER_EMPLOYEE * percent) / 100;
  const cost = seats * price * 12;
  return {
    value,
    cost,
    net: value - cost,
    breakEvenPercent: ((price * 12) / COST_PER_EMPLOYEE) * 100,
  };
}

export function money(amount) {
  const sign = amount < 0 ? "−" : "";
  return `${sign}US$${Math.abs(Math.round(amount)).toLocaleString("en-US")}`;
}
