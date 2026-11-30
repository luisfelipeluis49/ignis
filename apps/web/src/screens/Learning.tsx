// The person's own words, reports and week in the browser, with the desktop app's views (F9, F10,
// F12). Only theirs: the routes name nobody.
import { type IgnisBridge, ReviewView, type UiLanguage, useReview } from "@ignis/ui";
import { useMemo } from "react";
import type { Api } from "../api.ts";
import type { Text } from "../text.ts";

export function Learning(props: {
  api: Api;
  t: Text;
  language: UiLanguage;
  view: "digest" | "words" | "reports";
}) {
  const { api, t, language, view } = props;
  // `useReview` reads these four and nothing else of a bridge.
  const reads = useMemo(
    () =>
      ({
        words: api.words,
        reports: api.reports,
        report: api.report,
        digest: api.digest,
      }) as unknown as IgnisBridge,
    [api],
  );
  const review = useReview(reads, true, "idle");
  return <ReviewView messages={t} language={language} view={view} review={review} />;
}
