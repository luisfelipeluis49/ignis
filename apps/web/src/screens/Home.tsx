// The signed-in person's screens. Admin screens exist only for an admin; the server decides again.
import type { Me, MeUpdateRequest } from "@ignis/contracts";
import { Profile } from "@ignis/ui";
import { useCallback, useEffect, useState } from "react";
import type { Api } from "../api.ts";
import { useAction, useLoad } from "../hooks.ts";
import { pendingJobId } from "../job.ts";
import { Failure } from "../parts.tsx";
import type { OpenRoomSocket } from "../room.ts";
import type { Text } from "../text.ts";
import { browserVoiceDevices, type VoiceDevices } from "../voice.ts";
import { Audit } from "./Audit.tsx";
import { Settings } from "./CompanySettings.tsx";
import { Connections } from "./Connections.tsx";
import { Guests } from "./Guests.tsx";
import { Insights } from "./Insights.tsx";
import { Join } from "./Join.tsx";
import { Lines } from "./Lines.tsx";
import { Members } from "./Members.tsx";
import { MyData } from "./MyData.tsx";
import { Rooms } from "./Rooms.tsx";
import { Sso } from "./Sso.tsx";
import { Terms } from "./Terms.tsx";
import { Transcripts } from "./Transcripts.tsx";
import { Voice } from "./Voice.tsx";

const OWN = ["profile", "calendar", "join", "transcripts", "voice", "data", "guests"] as const;
/**
 * A guest (D-054) has their own sentences (D-091), voice recognition and data (D-080), nothing
 * else.
 */
const GUEST = ["lines", "voice", "data"] as const;
const ADMIN = [
  "insights",
  "members",
  "terms",
  "integrations",
  "rooms",
  "settings",
  "sso",
  "audit",
] as const;
type View = (typeof OWN)[number] | (typeof GUEST)[number] | (typeof ADMIN)[number];

function MyProfile(props: { api: Api; t: Text; me: Me; onSaved: (me: Me) => void }) {
  const { api, t, me } = props;
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const save = (change: MeUpdateRequest) => {
    setSaved(false);
    run(async () => {
      props.onSaved(await api.updateMe(change));
      setSaved(true);
    });
  };
  return (
    <>
      <Failure t={t} code={error} />
      <Profile messages={t} me={me} busy={busy} saved={saved} onSave={save} />
    </>
  );
}

export function Home(props: {
  api: Api;
  t: Text;
  navigate: (url: string) => void;
  onSignOut: () => void;
  joinCode: string | null;
  openRoomSocket: OpenRoomSocket | undefined;
  token: () => string | null;
  voiceDevices?: VoiceDevices | undefined;
}) {
  const { api, t, joinCode } = props;
  const { data: me, setData: setMe, error, reload } = useLoad(useCallback(() => api.me(), [api]));
  // From the "export is ready" email's link, also across signing in.
  const [linkedJob, setLinkedJob] = useState(pendingJobId);
  const [view, setView] = useState<View>(joinCode ? "join" : linkedJob ? "data" : "profile");
  useEffect(() => {
    if (joinCode) setView("join");
  }, [joinCode]);
  const admin = me?.role === "admin";
  const guest = me?.role === "guest";
  const own: readonly View[] = guest ? GUEST : OWN;
  const views: readonly View[] = admin ? [...own, ...ADMIN] : own;
  const shown: View = views.includes(view) ? view : (views[0] as View);
  /** Read again without blanking the screen: the person's role may have changed. */
  const refreshMe = useCallback(() => {
    api.me().then(setMe, () => {});
  }, [api, setMe]);

  return (
    <>
      <nav className="views" aria-label={t.nav}>
        {me &&
          views.map((name) => (
            <button
              key={name}
              type="button"
              data-view={name}
              aria-current={shown === name ? "page" : undefined}
              onClick={() => {
                setView(name);
                refreshMe();
              }}
            >
              {t[`nav_${name}`]}
            </button>
          ))}
        <button type="button" data-action="sign-out" onClick={props.onSignOut}>
          {t.signOut}
        </button>
      </nav>
      <Failure t={t} code={error} onRetry={reload} />
      {!me && !error && <p className="hint">{t.loading}</p>}
      {me && shown === "profile" && <MyProfile api={api} t={t} me={me} onSaved={setMe} />}
      {me && shown === "calendar" && (
        <Connections key="me" api={api} t={t} owner="me" navigate={props.navigate} />
      )}
      {me && shown === "members" && (
        <Members api={api} t={t} selfId={me.user_id} onSelfChanged={refreshMe} />
      )}
      {me && shown === "join" && (
        <Join api={api} t={t} code={joinCode} token={props.token} open={props.openRoomSocket} />
      )}
      {me && shown === "voice" && (
        <Voice
          api={api}
          t={t}
          token={props.token}
          devices={props.voiceDevices ?? browserVoiceDevices}
        />
      )}
      {me && shown === "guests" && <Guests api={api} t={t} />}
      {me && shown === "lines" && <Lines api={api} t={t} />}
      {me && shown === "transcripts" && (
        // The same address again: the newest page.
        <Transcripts api={api} t={t} onReload={() => props.navigate(window.location.href)} />
      )}
      {me && shown === "data" && (
        <MyData
          api={api}
          t={t}
          userId={me.user_id}
          navigate={props.navigate}
          openJob={linkedJob}
          onJobOpened={() => setLinkedJob(null)}
        />
      )}
      {me && shown === "insights" && <Insights api={api} t={t} />}
      {me && shown === "audit" && <Audit api={api} t={t} />}
      {me && shown === "sso" && <Sso api={api} t={t} navigate={props.navigate} />}
      {me && shown === "rooms" && <Rooms api={api} t={t} />}
      {me && shown === "terms" && <Terms api={api} t={t} />}
      {me && shown === "integrations" && (
        <Connections key="company" api={api} t={t} owner="company" navigate={props.navigate} />
      )}
      {me && shown === "settings" && <Settings api={api} t={t} />}
    </>
  );
}
