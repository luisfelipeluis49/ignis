import type { SiteConfig } from "../layout.tsx";
import { homeData } from "./home/data.ts";
import { HomeApps } from "./home/HomeApps.tsx";
import { HomeBeliefs } from "./home/HomeBeliefs.tsx";
import { HomeFaq } from "./home/HomeFaq.tsx";
import { HomeHero } from "./home/HomeHero.tsx";
import { HomeKineticStatement } from "./home/HomeKineticStatement.tsx";
import { HomeLanguages } from "./home/HomeLanguages.tsx";
import { HomeLiveConversation } from "./home/HomeLiveConversation.tsx";
import { HomeMeetingAudio } from "./home/HomeMeetingAudio.tsx";
import { HomePilot } from "./home/HomePilot.tsx";
import { HomePrivacy } from "./home/HomePrivacy.tsx";
import { HomeToolsMarquee } from "./home/HomeToolsMarquee.tsx";

export function Home({ config }: { config: SiteConfig }) {
  return (
    <>
      <HomeHero d={homeData} />
      <HomeToolsMarquee d={homeData} />
      <HomeKineticStatement d={homeData} />
      <HomeLiveConversation d={homeData} />
      <HomeMeetingAudio d={homeData} />
      <HomeLanguages d={homeData} />
      <HomeApps d={homeData} />
      <HomePrivacy d={homeData} />
      <HomeBeliefs d={homeData} />
      <HomeFaq d={homeData} />
      <HomePilot d={homeData} contactEmail={config.contactEmail} />
    </>
  );
}
