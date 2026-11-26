// The profile in the desktop panel: read and saved through the shell, kept nowhere.
import type { ErrorBody, Me, MeUpdateRequest } from "@ignis/contracts";
import { useCallback, useEffect, useState } from "react";
import type { IgnisBridge } from "../bridge.ts";
import { errorText, type Messages } from "../i18n/index.ts";
import { toErrorBody } from "../use-panel.ts";
import { Profile } from "./Profile.tsx";

export function MyProfile(props: { bridge: IgnisBridge; messages: Messages }) {
  const { bridge, messages: t } = props;
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<ErrorBody | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setMe(await bridge.me());
    } catch (failure) {
      setError(toErrorBody(failure));
    }
  }, [bridge]);
  useEffect(() => {
    load();
  }, [load]);

  const save = async (change: MeUpdateRequest) => {
    setBusy(true);
    setSaved(false);
    setError(null);
    try {
      setMe(await bridge.updateMe(change));
      setSaved(true);
    } catch (failure) {
      setError(toErrorBody(failure));
    }
    setBusy(false);
  };

  return (
    <>
      {error && (
        <div className="error" role="alert">
          <p>{errorText(t, error)}</p>
          {!me && (
            <button type="button" onClick={load}>
              {t.retry}
            </button>
          )}
        </div>
      )}
      {!me && !error && <p className="hint">{t.loading}</p>}
      {me && <Profile messages={t} me={me} busy={busy} saved={saved} onSave={save} />}
    </>
  );
}
