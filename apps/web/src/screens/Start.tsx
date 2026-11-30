// What to know before the first meeting, and how to get the desktop app signed in.
import { safeRedirect } from "../api.ts";
import type { Text } from "../text.ts";

const DOWNLOAD: string = import.meta.env.VITE_DOWNLOAD_URL ?? "";

export function Start(props: { t: Text }) {
  const { t } = props;
  const download = DOWNLOAD ? safeRedirect(DOWNLOAD) : null;
  return (
    <>
      <h2>{t.nav_start}</h2>
      <section className="card">
        <h3>{t.startYours}</h3>
        <p>{t.welcomeYours}</p>
        <p>{t.startCompany}</p>
        <p>{t.startAudio}</p>
      </section>
      <section className="card">
        <h3>{t.startDevice}</h3>
        <p>{t.startCode}</p>
        {download ? (
          <p>
            <a href={download}>{t.startDownload}</a>
          </p>
        ) : (
          <p className="hint">{t.startNoDownload}</p>
        )}
      </section>
    </>
  );
}
