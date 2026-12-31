/**
 * "To-Do 3.5.0 is ready", for the copies that no store updates: the Linux
 * AppImage and the Windows download. The words and the choices are those of
 * Mail's bar: what is new, later, or restart now.
 *
 * The shell finds the version, downloads it, and says so
 * (src-tauri/src/updates.rs). A store package has no updater, so there this
 * shows nothing. A reader who chooses "Later" gets the version when they quit.
 */
import * as React from "react";

import { EULA_ACCEPTED_EVENT, eulaAccepted } from "./eula";

const RELEASES_URL = "https://github.com/digitalhabits/dh-to-do/releases";

const COPY = {
  en: {
    ready: (version: string) => `To-Do ${version} is ready. It installs when you quit, or now.`,
    failed: "Could not update. To-Do tries again when you quit.",
    whatsNew: "What's new",
    allNotes: "All release notes",
    later: "Later",
    restart: "Restart to update",
    restarting: "Restarting…",
  },
  da: {
    ready: (version: string) => `To-Do ${version} er klar. Den installeres, når du lukker, eller nu.`,
    failed: "Kunne ikke opdatere. To-Do prøver igen, når du lukker.",
    whatsNew: "Nyheder",
    allNotes: "Alle udgivelsesnoter",
    later: "Senere",
    restart: "Genstart og opdater",
    restarting: "Genstarter…",
  },
};

type Update = { version: string; whats_new?: string | null };
type Shell = {
  core?: { invoke?: (command: string) => Promise<unknown> };
  event?: { listen?: (name: string, handler: (event: { payload: unknown }) => void) => Promise<() => void> };
  opener?: { openUrl?: (href: string) => Promise<void> };
};

const shell = () => (window as unknown as { __TAURI__?: Shell }).__TAURI__;

function copy() {
  try {
    return localStorage.getItem("redd-plan-todo-lang") === "da" ? COPY.da : COPY.en;
  } catch {
    return COPY.en;
  }
}

/** The version that waits, once the reader has agreed to the terms. */
function useWaitingUpdate(): Update | null {
  const [update, setUpdate] = React.useState<Update | null>(null);
  const [agreed, setAgreed] = React.useState(eulaAccepted);

  React.useEffect(() => {
    let open = true;
    let unlisten: (() => void) | undefined;
    const take = (value: unknown) => {
      if (open && value && typeof (value as Update).version === "string") setUpdate(value as Update);
    };
    const agree = () => setAgreed(true);
    window.addEventListener(EULA_ACCEPTED_EVENT, agree);
    void shell()?.core?.invoke?.("update_status").then(take, () => {});
    void shell()?.event?.listen?.("todo-update-ready", (event) => take(event.payload)).then((stop) => {
      if (open) unlisten = stop;
      else stop();
    }, () => {});
    return () => {
      open = false;
      unlisten?.();
      window.removeEventListener(EULA_ACCEPTED_EVENT, agree);
    };
  }, []);

  return agreed ? update : null;
}

/** The board's theme, also when it is set or changed after this shows. */
function useBoardTheme(): string | undefined {
  const [theme, setTheme] = React.useState<string>();
  React.useEffect(() => {
    const read = () => {
      const board = document.querySelector(".todo-shell:not(.todo-portal-root)");
      setTheme(board?.getAttribute("data-theme") || undefined);
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(document.body, { subtree: true, attributeFilter: ["data-theme"] });
    return () => watch.disconnect();
  }, []);
  return theme;
}

export function UpdateNotice() {
  const update = useWaitingUpdate();
  const theme = useBoardTheme();
  /** "Later" hides this version until the next start. */
  const [later, setLater] = React.useState<string | null>(null);
  const [state, setState] = React.useState<"ready" | "restarting" | "failed">("ready");
  const [newsOpen, setNewsOpen] = React.useState(false);
  if (!update || later === update.version) return null;

  const t = copy();
  const restart = () => {
    setState("restarting");
    // When it works, the app closes, and nothing after this runs.
    shell()?.core?.invoke?.("install_update").catch(() => setState("failed"));
  };

  return (
    <div className="todo-shell todo-portal-root" data-theme={theme}>
      <div className="store-review-prompt update-notice" role="status">
        <div className="store-review-prompt-content">
          <p className="store-review-prompt-body">{state === "failed" ? t.failed : t.ready(update.version)}</p>
          {newsOpen && update.whats_new ? (
            <div className="update-notice-news">
              <WhatsNew text={update.whats_new} />
              <a href={RELEASES_URL} onClick={(event) => {
                event.preventDefault();
                void shell()?.opener?.openUrl?.(RELEASES_URL);
              }}>{t.allNotes}</a>
            </div>
          ) : null}
          <div className="store-review-prompt-actions">
            <button type="button" className="store-review-leave-link" disabled={state === "restarting"} onClick={restart}>
              {state === "restarting" ? t.restarting : t.restart}
            </button>
            {update.whats_new ? (
              <button type="button" className="store-review-no-thanks" aria-expanded={newsOpen} onClick={() => setNewsOpen(!newsOpen)}>
                {t.whatsNew}
              </button>
            ) : null}
            <button type="button" className="store-review-no-thanks" disabled={state === "restarting"} onClick={() => setLater(update.version)}>
              {t.later}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Plain text from the changelog: a heading, then "- " for each change. */
function WhatsNew({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n\s*\n/).map((block, i) => {
        const lines = block.split("\n").filter((line) => line.trim());
        const changes = lines.filter((line) => line.startsWith("- "));
        return (
          <React.Fragment key={i}>
            {lines.filter((line) => !line.startsWith("- ")).map((line) => (
              changes.length ? <h3 key={line}>{line}</h3> : <p key={line}>{line}</p>
            ))}
            {changes.length ? <ul>{changes.map((line) => <li key={line}>{line.slice(2)}</li>)}</ul> : null}
          </React.Fragment>
        );
      })}
    </>
  );
}
