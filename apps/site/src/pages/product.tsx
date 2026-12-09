import { productData } from "./product/data.ts";
import { ProductAfterTheMeeting } from "./product/ProductAfterTheMeeting.tsx";
import { ProductClosingCta } from "./product/ProductClosingCta.tsx";
import { ProductDuringTheMeeting } from "./product/ProductDuringTheMeeting.tsx";
import { ProductHero } from "./product/ProductHero.tsx";
import { ProductPrivacy } from "./product/ProductPrivacy.tsx";
import { ProductWhereItRuns } from "./product/ProductWhereItRuns.tsx";

export function Product() {
  return (
    <>
      <ProductHero d={productData} />
      <ProductDuringTheMeeting d={productData} />
      <ProductAfterTheMeeting d={productData} />
      <ProductWhereItRuns d={productData} />
      <ProductPrivacy d={productData} />
      <ProductClosingCta d={productData} />
    </>
  );
}
