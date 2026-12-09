import { roadmapData } from "./roadmap/data.ts";
import { RoadmapClosingCta } from "./roadmap/RoadmapClosingCta.tsx";
import { RoadmapHero } from "./roadmap/RoadmapHero.tsx";
import { RoadmapNext } from "./roadmap/RoadmapNext.tsx";
import { RoadmapShipped } from "./roadmap/RoadmapShipped.tsx";

export function Roadmap() {
  return (
    <>
      <RoadmapHero d={roadmapData} />
      <RoadmapShipped d={roadmapData} />
      <RoadmapNext d={roadmapData} />
      <RoadmapClosingCta d={roadmapData} />
    </>
  );
}
