import { CompanyClosingCta } from "./company/CompanyClosingCta.tsx";
import { CompanyMoat } from "./company/CompanyMoat.tsx";
import { CompanyVision } from "./company/CompanyVision.tsx";
import { CompanyWhereWeStart } from "./company/CompanyWhereWeStart.tsx";
import { CompanyWhyNow } from "./company/CompanyWhyNow.tsx";
import { companyData } from "./company/data.ts";

export function Company() {
  return (
    <>
      <CompanyVision d={companyData} />
      <CompanyWhyNow d={companyData} />
      <CompanyWhereWeStart d={companyData} />
      <CompanyMoat d={companyData} />
      <CompanyClosingCta d={companyData} />
    </>
  );
}
