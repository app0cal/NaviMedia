import { useEffect, useRef, useState } from "react";
import "./playlist.css";

type Song = {
  id: number;
  title: string | null;
  artist?: string;
  album?: string;
  position?: number;
  thumbnail?: string;
  url?: string;
  active: boolean;
  display_status?: string;
  download_status?: string;
  status?: string;
  warning?: string;
  error?: string;
  last_error?: string;
  skip_reason?: string;
  attempts: number;
  child_job_id?: number;
  download_job_id?: number;
  retryable?: boolean;
};
type Props = {
  endpoint: string;
  initialFilter?: string;
  initialIndex?: number;
  columns: number;
  tracked?: boolean;
  revision: object;
  retry?: (id: number) => void;
  busy?: boolean;
};
const limit = 48;
const statusOf = (s: Song) =>
  s.display_status || s.download_status || s.status || "pending";
const titleOf = (s: Song) => s.title || "Unavailable entry";
const reasons: [RegExp, string][] = [
  [/private video/i, "Private video"],
  [/confirm your age/i, "Age verification required"],
  [/\b403\b/, "Access denied"],
  [/\b429\b/, "Request limit reached"],
  [/timed out/i, "Connection timed out"],
  [/video unavailable/i, "Video unavailable"],
  [/no verified audio/i, "No verified audio"],
];
export function summary(s: Song) {
  const status = statusOf(s);
  if (status === "failed")
    return (
      reasons.find(([pattern]) =>
        pattern.test(s.error || s.last_error || ""),
      )?.[1] || "Download failed"
    );
  return status === "complete"
    ? "Complete"
    : status.replace(/^./, (c) => c.toUpperCase());
}

function Artwork({ song }: { song: Song }) {
  const [step, setStep] = useState(song.thumbnail ? 0 : 1);
  return (
    <span className="cover" aria-hidden="true">
      {step === 2 ? (
        "♫"
      ) : (
        <img
          loading="lazy"
          referrerPolicy="no-referrer"
          alt=""
          src={step === 0 ? song.thumbnail : "/api/settings/artwork"}
          onError={() => setStep(step + 1)}
        />
      )}
    </span>
  );
}

type Selection = { song: Song; point?: { x: number; y: number } };
function SongPanel({
  selection,
  close,
  retry,
  busy,
}: {
  selection: Selection;
  close: () => void;
  retry?: Props["retry"];
  busy?: boolean;
}) {
  const { song, point } = selection;
  const ref = useRef<HTMLDialogElement>(null);
  const [menu, setMenu] = useState(!!point);
  const [copy, setCopy] = useState("Copy source URL");
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const child = song.child_job_id || song.download_job_id;
  const detail =
    song.error || song.last_error || song.skip_reason || song.warning;
  const source = song.url?.startsWith("https://") ? song.url : null;
  return (
    <dialog
      ref={ref}
      aria-label={titleOf(song)}
      className={"song-panel " + (menu ? "actions-panel" : "")}
      style={
        menu && point
          ? {
              left: Math.max(8, Math.min(point.x, innerWidth - 298)),
              top: Math.max(8, Math.min(point.y, innerHeight - 410)),
            }
          : undefined
      }
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section>
        <button className="dismiss" onClick={close} aria-label="Close">
          ×
        </button>
        {!menu && <Artwork song={song} />}
        <h3>{titleOf(song)}</h3>
        {!menu && (
          <>
            <p>{[song.artist, song.album].filter(Boolean).join(" · ")}</p>
            <p>
              {song.position ? "#" + song.position + " · " : ""}
              {summary(song)}
              {song.attempts > 0 ? " · Attempt " + song.attempts : ""}
            </p>
            {detail && (
              <details>
                <summary>Technical details</summary>
                <pre>{detail}</pre>
              </details>
            )}
          </>
        )}
        <div className="song-links">
          {menu && (
            <button
              onClick={() => {
                setMenu(false);
                ref.current
                  ?.querySelector<HTMLButtonElement>(".dismiss")
                  ?.focus();
              }}
            >
              {detail ? "Details and diagnostics" : "Song details"}
            </button>
          )}
          {child && song.attempts > 0 ? (
            <a
              target="_blank"
              rel="noreferrer"
              href={`/api/jobs/${child}/logs?attempt=${song.attempts}`}
            >
              View download logs
            </a>
          ) : null}
          {source && (
            <>
              <a target="_blank" rel="noreferrer" href={source}>
                Open source ↗
              </a>
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(source);
                    setCopy("Copied");
                  } catch {
                    window.prompt("Copy source URL", source);
                  }
                }}
              >
                {copy}
              </button>
            </>
          )}
          {retry && child && (song.status === "failed" || song.retryable) && (
            <button
              disabled={busy}
              onClick={() => {
                close();
                retry(child);
              }}
            >
              Retry download
            </button>
          )}
        </div>
      </section>
    </dialog>
  );
}

export function PlaylistBrowser({
  endpoint,
  columns,
  initialFilter = "",
  initialIndex,
  tracked,
  revision,
  retry,
  busy,
}: Props) {
  const pref = "navimedia.layout." + (tracked ? "tracked" : "history");
  const [grid, setGrid] = useState(() => {
    try {
      return (
        (localStorage.getItem(pref) ?? (tracked ? "grid" : "compact")) ===
        "grid"
      );
    } catch {
      return !!tracked;
    }
  });
  const [q, search] = useState("");
  const [status, filter] = useState(initialFilter);
  const [offset, go] = useState(
    Math.floor((initialIndex ?? 0) / limit) * limit,
  );
  const pendingIndex = useRef(initialIndex);
  const [page, show] = useState<{ items: Song[]; total: number }>();
  const [error, fail] = useState(false);
  const [selection, select] = useState<Selection>();
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
      q,
      status,
    });
    const timer = setTimeout(
      async () => {
        try {
          const response = await fetch(endpoint + "?" + params, {
            signal: controller.signal,
          });
          if (!response.ok) throw Error();
          const result = await response.json();
          if (controller.signal.aborted) return;
          if (offset && offset >= result.total) {
            go(0);
            return;
          }
          show(result);
          if (pendingIndex.current !== undefined) {
            const song = result.items[pendingIndex.current % limit];
            if (song) select({ song });
            pendingIndex.current = undefined;
          }
          fail(false);
        } catch {
          if (!controller.signal.aborted) fail(true);
        }
      },
      q ? 180 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [endpoint, offset, q, status, revision]);
  function changeView(value: boolean) {
    setGrid(value);
    try {
      localStorage.setItem(pref, value ? "grid" : "compact");
    } catch {
      /* private browsing */
    }
  }
  const current =
    selection && page?.items.find((s) => s.id === selection.song.id);
  return (
    <tr className="item-expansion-row">
      <td colSpan={columns}>
        <div className="song-browser">
          <header className="song-tools">
            <strong>
              {page
                ? page.total + " " + (page.total === 1 ? "song" : "songs")
                : "Songs"}
            </strong>
            <input
              aria-label="Search playlist"
              type="search"
              placeholder="Search title, artist or album"
              value={q}
              onChange={(e) => {
                go(0);
                search(e.target.value);
              }}
            />
            <select
              aria-label="Filter songs"
              value={status}
              onChange={(e) => {
                go(0);
                filter(e.target.value);
              }}
            >
              <option value="">All songs</option>
              <option value="failed">Failed</option>
              <option value="active">Active downloads</option>
              {endpoint.startsWith("/api/jobs/") && (
                <>
                  <option value="running">Downloading</option>
                  <option value="waiting">Pending</option>
                </>
              )}
              <option value="complete">Complete</option>
              <option value="skipped">Skipped</option>
              {!endpoint.startsWith("/api/jobs/") && (
                <option value="removed">Removed</option>
              )}
            </select>
            <div className="song-view">
              <button aria-pressed={grid} onClick={() => changeView(true)}>
                Artwork
              </button>
              <button aria-pressed={!grid} onClick={() => changeView(false)}>
                Compact
              </button>
            </div>
          </header>
          {error ? (
            <p role="alert">Could not load songs.</p>
          ) : !page ? (
            <p>Loading songs…</p>
          ) : !page.items.length ? (
            <p>
              {q || status ? "No matching songs." : "No entries available."}
            </p>
          ) : (
            <div className={"song-grid " + (grid ? "artwork" : "")}>
              {page.items.map((song) => {
                const state = statusOf(song);
                function openAt(button: HTMLElement) {
                  const rect = button.getBoundingClientRect();
                  select({ song, point: { x: rect.left, y: rect.bottom } });
                }
                return (
                  <article
                    key={song.id}
                    className={
                      "song-card " + (state === "failed" ? "has-error" : "")
                    }
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.currentTarget.querySelector("button")?.focus();
                      select({ song, point: { x: e.clientX, y: e.clientY } });
                    }}
                    onKeyDown={(e) => {
                      if (
                        e.key === "ContextMenu" ||
                        (e.shiftKey && e.key === "F10")
                      ) {
                        e.preventDefault();
                        openAt(e.target as HTMLElement);
                      }
                    }}
                  >
                    <button
                      className="song-info"
                      onClick={() => select({ song })}
                    >
                      <Artwork key={song.thumbnail} song={song} />
                      <span className="song-name">{titleOf(song)}</span>
                      <span className="song-meta">
                        {[song.artist, song.album].filter(Boolean).join(" · ")}
                      </span>
                      <span className="song-state">
                        <span className={"status " + state}>
                          {state === "failed" ? "! " : ""}
                          {summary(song)}
                          {song.warning && (
                            <span className="song-warning" aria-label="Warning">
                              {" "}
                              ⚠
                            </span>
                          )}
                        </span>
                        {tracked && (
                          <small>{song.active ? "Current" : "Removed"}</small>
                        )}
                      </span>
                      <span className="song-index">
                        {song.position
                          ? String(song.position).padStart(2, "0")
                          : "—"}
                      </span>
                    </button>
                    <button
                      className="song-more"
                      aria-haspopup="dialog"
                      aria-label={"Actions for " + titleOf(song)}
                      onClick={(e) => openAt(e.currentTarget)}
                    >
                      •••
                    </button>
                  </article>
                );
              })}
            </div>
          )}
          {page && page.total > limit && (
            <footer className="song-tools">
              <button disabled={!offset} onClick={() => go(offset - limit)}>
                Previous
              </button>
              {offset + 1}–{offset + page.items.length} of {page.total}
              <button
                disabled={offset + limit >= page.total}
                onClick={() => go(offset + limit)}
              >
                Next
              </button>
            </footer>
          )}
          {selection && (
            <SongPanel
              selection={{ ...selection, song: current ?? selection.song }}
              close={() => select(undefined)}
              retry={current ? retry : undefined}
              busy={busy}
            />
          )}
        </div>
      </td>
    </tr>
  );
}
