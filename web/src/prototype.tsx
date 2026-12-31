import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./prototype.css";

const designs = [
  "A  Classic",
  "B  Contextual",
  "C  Compact",
  "D  Expandable",
  "E  Minimal",
];
const modes = ["Overflow", "Primary + menu", "Toolbar", "Panel"];
const choices = {
  design: [...designs, "Compare all"],
  art: ["1 or 4", "Adaptive"],
  actions: ["Default", ...modes],
  width: ["Desktop", "Tablet", "Mobile"],
};
type Key = keyof typeof choices;
const params = new URLSearchParams(location.search);
function selected(k: Key) {
  const value = params.get(k);
  return value && choices[k].includes(value) ? value : choices[k][0];
}
import { jobs, tracks, Art, type Job } from "./mockMedia";
function Card({
  design,
  mode,
  adaptive,
  job: j,
  update,
}: {
  design: string;
  mode: string;
  adaptive: boolean;
  job: Job;
  update: (j: Job) => void;
}) {
  const [panel, set] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!panel) return;
    function close(e: Event) {
      if (!box.current?.contains(e.target as Node)) set("");
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        set("");
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [panel]);
  const playlist = j.count > 1,
    active = ["Processing", "Downloading"].includes(j.state),
    errors = j.failed.length;
  const warning = errors || j.warning;
  const retry = errors && playlist ? "Retry failed" : "Retry";
  const primary = errors ? retry : playlist ? "View tracks" : "Job details";
  const actions = [
    ...(playlist ? ["View tracks"] : []),
    retry,
    "Job details",
    "Copy URL",
    "Skip",
  ];
  const url = "https://example.org/media/" + j.id;
  function change(ids: number[], skip = false) {
    const failed = j.failed.filter((i) => !ids.includes(i));
    const skipped = skip ? [...j.skipped, ...ids] : j.skipped;
    update({
      ...j,
      failed,
      skipped,
      state: failed.length
        ? "Partial success"
        : skipped.length === j.count
          ? "Skipped"
          : "Complete",
      done: j.count,
      attempts: j.attempts + Number(!skip),
    });
  }
  async function act(name: string) {
    if (name === retry) {
      update({
        ...j,
        state: playlist ? "Processing" : "Downloading",
        done: errors ? j.count - errors : 0,
        failed: [],
        skipped: [],
        attempts: j.attempts + 1,
        warning: "",
      });
      set("");
    } else if (name === "Skip") {
      change(
        Array.from({ length: j.count }, (_, i) => i + 1).filter(
          (i) => !j.skipped.includes(i),
        ),
        true,
      );
      set("");
    } else if (name === "Copy URL") {
      try {
        await navigator.clipboard.writeText(url);
        set("Copied URL");
      } catch {
        set("Job details");
      }
    } else set(panel === name ? "" : name);
  }
  function button(name: string, icon?: string) {
    return (
      <button
        key={name}
        title={name}
        aria-label={name}
        disabled={active && [retry, "Skip"].includes(name)}
        className={
          name === "Skip" ? "danger" : name === "Warnings" ? "warn" : ""
        }
        onClick={(e) => {
          if (!panel) trigger.current = e.currentTarget;
          void act(name);
        }}
      >
        {icon || name}
      </button>
    );
  }
  const menu = mode === "Panel" ? "Actions" : "More actions";
  const progress = playlist || active;
  const summary =
    Math.floor(j.done) -
    errors -
    j.skipped.length +
    " downloaded · " +
    errors +
    " failed · " +
    j.skipped.length +
    " skipped";
  return (
    <article className={design}>
      <Art job={j} adaptive={adaptive} />
      <div className="info">
        <h3>{j.title || "Untitled download"}</h3>
        <small>
          YouTube {playlist ? "· Playlist " : ""}
          {j.meta && "· " + j.meta}
        </small>
      </div>
      <div className="controls" ref={box}>
        <div className="buttons">
          {warning ? button("Warnings", "⚠") : null}
          {mode === "Primary + menu" && button(primary)}
          {mode === "Toolbar" && [
            button(retry, "↻"),
            button("Job details", "ⓘ"),
            button("Skip", "⊘"),
          ]}
          {button(menu, mode === "Panel" ? "Actions ▾" : "•••")}
        </div>
        {panel && (
          <div
            className={"popup " + (mode === "Panel" ? "inline" : "")}
            role="group"
            aria-label={panel}
          >
            {panel === menu ? (
              actions
                .filter(
                  (a) =>
                    !(mode === "Primary + menu" && a === primary) &&
                    !(
                      mode === "Toolbar" &&
                      [retry, "Job details", "Skip"].includes(a)
                    ),
                )
                .map((a) => button(a))
            ) : (
              <>
                <button
                  className="close"
                  aria-label="Close"
                  onClick={() => {
                    set("");
                    trigger.current?.focus();
                  }}
                >
                  ×
                </button>
                <strong>{panel}</strong>
                {panel === "Warnings" && (
                  <>
                    <p>
                      {errors
                        ? errors + " unavailable of " + j.count + ". "
                        : ""}
                      {j.warning}
                    </p>
                    <details>
                      <summary>Technical details</summary>
                      {errors
                        ? "Source returned unavailable media."
                        : j.warning}
                    </details>
                    {playlist && errors > 0 && button("Failed tracks")}
                    {errors > 0 && button(retry)}
                  </>
                )}
                {panel === "Job details" && (
                  <p>
                    Job #{j.id} · {j.attempts} attempts
                    <br />
                    Output /music
                    <br />
                    {url}
                  </p>
                )}
                {panel.includes("tracks") &&
                  Array.from({ length: j.count }, (_, i) => i + 1)
                    .filter(
                      (i) => panel === "View tracks" || j.failed.includes(i),
                    )
                    .map((i) => (
                      <div className="track" key={i}>
                        {i}. {tracks[(i - 1) % 7]}{" "}
                        {j.failed.includes(i) ? (
                          <span>
                            Failed{" "}
                            <button onClick={() => change([i])}>Retry</button>
                            <button onClick={() => change([i], true)}>
                              Skip
                            </button>
                          </span>
                        ) : j.skipped.includes(i) ? (
                          "Skipped"
                        ) : i <= j.done ? (
                          "Complete"
                        ) : (
                          "Pending"
                        )}
                      </div>
                    ))}
              </>
            )}
          </div>
        )}
      </div>
      <div className="status">
        <span data-state={j.state}>{j.state}</span>
        {design === "E" && playlist && <small>{summary}</small>}
      </div>
      {progress && (
        <div className="meter">
          <progress aria-label="Processed" value={j.done} max={j.count} />
          <small>
            {playlist
              ? Math.floor(j.done) + "/" + j.count + " processed"
              : Math.floor(j.done * 100) + "%"}
          </small>
        </div>
      )}
      {design === "D" && playlist && (
        <footer>
          {summary}
          {button(
            "View tracks",
            panel === "View tracks" ? "Hide tracks ▴" : "View tracks ▾",
          )}
        </footer>
      )}
    </article>
  );
}
function App() {
  const [options, set] = useState({
    design: selected("design"),
    width: selected("width"),
    art: selected("art"),
    actions: selected("actions"),
  });
  const [data, save] = useState(jobs);
  const [seed, reset] = useState(0);
  useEffect(() => {
    history.replaceState(null, "", "?" + new URLSearchParams(options));
  }, [options]);
  useEffect(() => {
    const timer = setInterval(
      () =>
        save((list) =>
          list.map((j) => {
            if (!["Downloading", "Processing"].includes(j.state)) return j;
            const done = Math.min(j.count, j.done + j.count / 100);
            return {
              ...j,
              done,
              state: done === j.count ? "Complete" : j.state,
            };
          }),
        ),
      1000,
    );
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <header>
        <div>
          <strong>
            NaviMedia <small>/ Design playground</small>
          </strong>
          <button
            onClick={() => {
              save(jobs);
              reset(seed + 1);
            }}
          >
            ↻ Reset jobs
          </button>
        </div>
        <nav>
          {choices.design.map((d) => (
            <button
              key={d}
              aria-pressed={options.design === d}
              onClick={() => set({ ...options, design: d })}
            >
              {d}
            </button>
          ))}
        </nav>
        <div>
          {(["art", "actions", "width"] as const).map((k, i) => (
            <label key={k}>
              {["Thumbnails", "Actions", "Viewport"][i]}{" "}
              <select
                value={options[k]}
                onChange={(e) => set({ ...options, [k]: e.target.value })}
              >
                {choices[k].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </header>
      <main className={options.width} key={seed}>
        {designs.map((d, i) =>
          options.design === d || options.design === "Compare all" ? (
            <section key={d}>
              <h2>
                Previous Downloads <small>{d}</small>
              </h2>
              {data.map((j) => (
                <Card
                  key={j.id}
                  job={j}
                  adaptive={options.art === "Adaptive"}
                  design={d[0]}
                  mode={
                    options.actions === "Default"
                      ? modes[[0, 1, 2, 3, 0][i]]
                      : options.actions
                  }
                  update={(next) =>
                    save((list) =>
                      list.map((x) => (x.id === next.id ? next : x)),
                    )
                  }
                />
              ))}
            </section>
          ) : null,
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById("lab")!).render(<App />);
