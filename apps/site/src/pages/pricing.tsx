import { pricingData } from "./pricing/data.ts";
import { PricingCalculator } from "./pricing/PricingCalculator.tsx";
import { PricingClosingCta } from "./pricing/PricingClosingCta.tsx";
import { PricingHero } from "./pricing/PricingHero.tsx";
import { PricingPilot } from "./pricing/PricingPilot.tsx";
import { PricingPlans } from "./pricing/PricingPlans.tsx";
import { PricingWhatAPilot } from "./pricing/PricingWhatAPilot.tsx";

export function Pricing() {
  return (
    <>
      <PricingHero d={pricingData} />
      <PricingPilot d={pricingData} />
      <PricingPlans d={pricingData} />
      <PricingCalculator d={pricingData} />
      <PricingWhatAPilot d={pricingData} />
      <PricingClosingCta d={pricingData} />
    </>
  );
}
