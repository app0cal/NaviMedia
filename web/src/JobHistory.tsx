import { useState, useEffect, useRef } from "react";
import type { Job } from "./main";
import { PlaylistBrowser } from "./PlaylistBrowser";
import "./history.css";
import warningImage from "./assets/download-warning.png";

export type HistoryCard = {
  title?: string;
  track_count?: number;
  artist?: string;
  album?: string;
  duration_seconds?: number;
  duration_complete?: boolean;
  thumbnails?: string[];
  track_statuses?: string[];
  created_at?: string;
  finished_at?: string;
  inventory_warning?: string;
};
type Actions = {
  busyAction: string | null;
  onRetry: (job: Job, id?: number) => void;
  onSkip: (job: Job) => void;
};
const names: Record<string, string> = {
  complete: "Downloaded",
  failed: "Failed",
  skipped: "Skipped",
  running: "Downloading",
  waiting: "Pending",
};
function group(s: string) {
  return Object.hasOwnProperty.call(names, s) ? s : "waiting";
}
function duration(seconds: number) {
  const h = Math.floor(seconds / 3600),
    m = Math.floor(seconds / 60) % 60;
  return h
    ? h + "h " + m + "m"
    : m + ":" + String(seconds % 60).padStart(2, "0");
}
function Stamp({ date }: { date?: string }) {
  if (!date) return null;
  const time = new Date(
    date.includes("T") ? date : date.replace(" ", "T") + "Z",
  );
  if (isNaN(+time)) return null;
  const mins = Math.max(0, Math.floor((Date.now() - time.getTime()) / 60000));
  return (
    <time title={time.toLocaleString()}>
      {mins < 1
        ? "Just now"
        : mins < 60
          ? mins + "m ago"
          : mins < 1440
            ? Math.floor(mins / 60) + "h ago"
            : time.toLocaleDateString()}
    </time>
  );
}
function ImageTile({ src }: { src?: string }) {
  const [step, set] = useState(src ? 0 : 1);
  return step === 2 ? (
    <span>♫</span>
  ) : (
    <img
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      src={step ? "/api/settings/artwork" : src}
      onError={() => set(step + 1)}
    />
  );
}
function Artwork({ urls = [], count }: { urls?: string[]; count: number }) {
  const covers = urls.length >= 4 ? urls.slice(0, 4) : [urls[0]];
  return (
    <div className={"history-cover " + (covers.length === 4 ? "quad" : "")}>
      {covers.map((src, i) => (
        <ImageTile key={i + String(src)} src={src} />
      ))}
      {count > 0 && <b>☷ {count}</b>}
    </div>
  );
}
function TrackProgress({
  states,
  highlight,
  open,
  endpoint,
}: {
  states: string[];
  highlight: string;
  open: (i: number) => void;
  endpoint: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [capacity, resize] = useState(40);
  const [all, expand] = useState(false);
  const [cursor, move] = useState(0);
  const [hover, point] = useState(-1);
  const [tip, setTip] = useState("");
  useEffect(() => {
    const node = ref.current!;
    if (typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(([e]) =>
      resize(Math.max(1, Math.floor((e.contentRect.width + 2) / 8))),
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, []);
  useEffect(() => {
    setTip("");
    if (hover < 0) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const r = await fetch(endpoint + "?limit=1&offset=" + hover, {
          signal: abort.signal,
        });
        if (r.ok) {
          const s = (await r.json()).items[0];
          if (s && !abort.signal.aborted)
            setTip(
              [s.title, s.error || s.skip_reason].filter(Boolean).join(" · "),
            );
        }
      } catch {
        /* Status remains available offline. */
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [hover, endpoint]);
  const count = states.length,
    columns = Math.ceil(count / Math.ceil(count / capacity)),
    visible = all ? count : Math.min(count, columns * 4);
  const done = states.filter((s) =>
    ["complete", "failed", "skipped"].includes(s),
  ).length;
  const label = (i: number) =>
    "Track " + (i + 1) + " of " + count + " · " + names[group(states[i])];
  return (
    <div className="history-progress">
      <div>
        {done} of {count} processed <b>{Math.floor((done * 100) / count)}%</b>
      </div>
      <div
        className="history-grid"
        ref={ref}
        style={{ gridTemplateColumns: "repeat(" + columns + ",minmax(0,1fr))" }}
        onKeyDown={(e) => {
          const delta: Record<string, number> = {
            ArrowLeft: -1,
            ArrowRight: 1,
            ArrowUp: -columns,
            ArrowDown: columns,
          };
          if (!delta[e.key]) return;
          e.preventDefault();
          const next = Math.max(
            0,
            Math.min(
              visible - 1,
              Number((e.target as HTMLElement).dataset.index) + delta[e.key],
            ),
          );
          (ref.current?.children[next] as HTMLElement)?.focus();
        }}
      >
        {states.slice(0, visible).map((s, i) => (
          <button
            key={i}
            data-index={i}
            data-tone={group(s)}
            aria-label={label(i)}
            tabIndex={i === Math.min(cursor, visible - 1) ? 0 : -1}
            style={{ opacity: highlight && highlight !== group(s) ? 0.25 : 1 }}
            onMouseEnter={() => point(i)}
            onMouseLeave={() => point(-1)}
            onFocus={() => {
              point(i);
              move(i);
            }}
            onBlur={() => point(-1)}
            onClick={() => open(i)}
          />
        ))}
      </div>
      {hover >= 0 && hover < count && (
        <aside>
          {label(hover)} {tip}
        </aside>
      )}
      {count > columns * 4 && (
        <button className="link-button" onClick={() => expand(!all)}>
          {all
            ? "Collapse progress"
            : "Expand progress · " + (count - visible) + " more"}
        </button>
      )}
    </div>
  );
}
function JobCard({
  job: j,
  busyAction,
  onRetry,
  onSkip,
}: Actions & { job: Job }) {
  const [browser, setBrowser] = useState<{
    status: string;
    index?: number;
    version: number;
  }>();
  function view(next?: { status: string; index?: number }) {
    setBrowser((prev) =>
      next ? { ...next, version: (prev?.version || 0) + 1 } : undefined,
    );
  }
  const [highlight, light] = useState("");
  const [panel, show] = useState("");
  const [copy, setCopy] = useState("Copy URL");
  const tools = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!panel) return;
    function outside(e: Event) {
      if (!tools.current?.contains(e.target as Node)) show("");
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        show("");
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [panel]);
  const c = j.card || {},
    states = c.track_statuses || [],
    playlist = !!(
      j.playlist_id ||
      j.playlist_run_id ||
      j.job_kind === "playlist"
    );
  const total = states.length || c.track_count || 0;
  const endpoint = j.playlist_run_id
    ? "/api/jobs/" + j.id + "/items"
    : "/api/playlists/" + j.playlist_id + "/items";
  const warning = states.length ? c.inventory_warning : j.last_warning;
  const failed = j.failed_count > 0 || j.status === "failed";
  const active = ["running", "processing"].includes(j.status);
  const selective = !!j.playlist_run_id && j.failed_count > j.child_error_count;
  const retry = (
    <button
      className="button secondary"
      disabled={!!busyAction || active}
      onClick={() => {
        show("");
        onRetry(j);
      }}
    >
      {selective ? "Retry failed" : "Retry"}
    </button>
  );
  const counts = new Map<string, number>();
  for (const s of states) counts.set(group(s), (counts.get(group(s)) || 0) + 1);
  const title = playlist
    ? c.title || j.normalized_url || j.raw_url
    : c.title?.trim() && !/^https?:\/\//i.test(c.title.trim())
      ? c.title
      : "Untitled track";
  const copyButton = (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(j.raw_url);
          setCopy("Copied");
        } catch {
          show("Job details");
        }
      }}
    >
      {copy}
    </button>
  );
  function toggle(name: string, el: HTMLButtonElement) {
    trigger.current = el;
    show(panel === name ? "" : name);
  }
  return (
    <article className="history-card">
      <div className="history-head">
        <Artwork
          urls={playlist ? c.thumbnails : c.thumbnails?.slice(0, 1)}
          count={total}
        />
        <div className="history-text">
          <h3>
            {title}{" "}
            {!!c.duration_seconds && (
              <small
                title={
                  c.duration_complete === false
                    ? "Some durations unavailable"
                    : "Runtime"
                }
              >
                ◷ {c.duration_complete === false ? "≥ " : ""}
                {duration(c.duration_seconds)}
              </small>
            )}
          </h3>
          {(c.artist || c.album) && (
            <p>{[c.artist, c.album].filter(Boolean).join(" · ")}</p>
          )}
          <p>
            {j.source === "youtube"
              ? "YouTube"
              : j.source === "spotify"
                ? "Spotify"
                : j.source}
            {playlist ? " · Playlist" : ""}
            {total ? " · " + total + (total === 1 ? " track" : " tracks") : ""}
            {j.allow_duplicate ? " · duplicate" : ""}
          </p>
          <span className={"status " + j.status}>
            {j.status === "partial" ? "Partial success" : j.status}
          </span>
        </div>
        <div className="history-tools" ref={tools}>
          <div>
            {(warning || failed || j.last_error) && (
              <button
                className="history-warning"
                aria-expanded={panel === "Diagnostics"}
                aria-label={
                  failed || j.last_error
                    ? "View download error"
                    : "View download warning"
                }
                onClick={(e) => toggle("Diagnostics", e.currentTarget)}
              >
                <img src={warningImage} alt="" />
              </button>
            )}
            <button
              className="link-button"
              aria-label="More actions"
              aria-expanded={!!panel}
              onClick={(e) => toggle("Actions", e.currentTarget)}
            >
              •••
            </button>
          </div>
          <Stamp date={c.finished_at || c.created_at} />
          {panel && (
            <div className="history-popup">
              <button
                className="link-button"
                aria-label="Close"
                onClick={() => {
                  show("");
                  trigger.current?.focus();
                }}
              >
                ×
              </button>
              {panel === "Actions" ? (
                <>
                  {/^https?:\/\//i.test(j.raw_url) && (
                    <a href={j.raw_url} target="_blank" rel="noreferrer">
                      Open source ↗
                    </a>
                  )}
                  {copyButton}
                  <button onClick={() => show("Job details")}>
                    Job details
                  </button>
                  {!failed && retry}
                  <button
                    disabled={active || !!busyAction}
                    className="link-button danger"
                    onClick={() => {
                      show("");
                      onSkip(j);
                    }}
                  >
                    Skip
                  </button>
                </>
              ) : panel === "Diagnostics" ? (
                <>
                  <strong>
                    {j.failed_count
                      ? j.failed_count + " failed tracks"
                      : failed
                        ? "Download failed"
                        : "Download warning"}
                  </strong>
                  {warning && <p>{warning}</p>}
                  {j.last_error && (
                    <details>
                      <summary>Technical details</summary>
                      {j.last_error}
                    </details>
                  )}
                  {!!j.failed_count && (
                    <button
                      onClick={() => {
                        view({ status: "failed" });
                        show("");
                      }}
                    >
                      View failed tracks
                    </button>
                  )}
                  {failed && retry}
                </>
              ) : (
                <>
                  Job #{j.id} · {j.attempts} attempts<p>{j.raw_url}</p>
                  {copyButton} Output {j.output_path || "—"}
                  <p>{j.last_error || j.last_warning}</p>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      {!!states.length && (
        <TrackProgress
          key={j.playlist_run_id}
          states={states}
          highlight={highlight}
          endpoint={endpoint}
          open={(index) => view({ status: "", index })}
        />
      )}
      {j.playlist_id || j.playlist_run_id || failed ? (
        <div className="history-footer">
          <div>
            {Object.keys(names)
              .filter((k) => counts.has(k))
              .map((k) => (
                <button
                  key={k}
                  data-tone={k}
                  onMouseEnter={() => light(k)}
                  onMouseLeave={() => light("")}
                  onFocus={() => light(k)}
                  onBlur={() => light("")}
                  onClick={() => view({ status: k })}
                >
                  {counts.get(k)} {names[k]}
                </button>
              ))}
          </div>
          {failed && retry}
          {(j.playlist_id || j.playlist_run_id) && (
            <button
              className="button secondary"
              aria-expanded={!!browser}
              onClick={() => view(browser ? undefined : { status: "" })}
            >
              {browser ? "Collapse ▴" : "View tracks ▾"}
            </button>
          )}
        </div>
      ) : null}
      {browser && (
        <table className="playlist-table">
          <tbody>
            <PlaylistBrowser
              key={[j.playlist_run_id, browser.version, browser.index].join(
                "-",
              )}
              initialIndex={browser.index}
              initialFilter={browser.status}
              endpoint={endpoint}
              revision={j}
              columns={1}
              busy={!!busyAction}
              retry={
                j.playlist_run_id && !j.pending_count
                  ? (id) => onRetry(j, id)
                  : undefined
              }
            />
          </tbody>
        </table>
      )}
    </article>
  );
}
export function JobHistory({
  jobs,
  loading,
  ...actions
}: Actions & { jobs: Job[]; loading: boolean }) {
  if (!jobs.length)
    return (
      <div className="empty-state">
        {loading ? "Loading recent jobs..." : "No jobs yet."}
      </div>
    );
  return (
    <div className="history">
      {jobs.map((job) => (
        <JobCard key={job.id} job={job} {...actions} />
      ))}
    </div>
  );
}
