// What to know before the first meeting, and how to get the desktop app signed in.
import { safeRedirect } from "../api.ts";
import type { Text } from "../text.ts";

const DOWNLOAD: string = import.meta.env.VITE_DOWNLOAD_URL ?? "";

export function Start(props: { t: Text; downloadUrl?: string }) {
  const { t } = props;
  const rawDownload = props.downloadUrl ?? DOWNLOAD;
  const download = rawDownload ? safeRedirect(rawDownload) : null;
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
          <>
            <p>
              <a href={download} target="_blank" rel="noreferrer">
                {t.startDownload}
              </a>
            </p>
            <p className="hint">{t.startInstallNote}</p>
            <p>
              <strong>{t.startInstallMacTitle}:</strong> {t.startInstallMacSteps}
            </p>
            <p>
              <strong>{t.startInstallWinTitle}:</strong> {t.startInstallWinSteps}
            </p>
          </>
        ) : (
          <p className="hint">{t.startNoDownload}</p>
        )}
      </section>
    </>
  );
}
