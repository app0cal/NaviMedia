import { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { jobs, tracks, Art, palettes } from "./mockMedia";
import "./prototype.css";
import "./expandable.css";

const styles = {
  Progress: [
    "Counts inside",
    "Slim split",
    "Track tiles",
    "Percentages",
    "Separate meters",
  ],
  Runtime: [
    "Metadata",
    "Title badge",
    "Artwork clock",
    "Status row",
    "Right column",
  ],
  Actions: ["Stacked", "Inline", "Split menu", "Footer", "Icon row"],
  Filters: ["Text links", "Chips", "Stat cards", "Underline", "Filter menu"],
  Background: [
    "Artwork glow",
    "Dual tone",
    "Color edge",
    "Soft wash",
    "Plain navy",
  ],
};
type Part = keyof typeof styles;
const parts = Object.keys(styles) as Part[];
const labels = ["Downloaded", "Failed", "Skipped", "Downloading", "Pending"];
const samples = [
  {
    job: jobs[0],
    time: "1h 24m",
    age: "2 hours ago",
    counts: [14, 5, 2, 0, 0],
  },
  {
    job: jobs[2],
    time: "48m 12s",
    age: "Started 3 min ago",
    counts: [6, 1, 1, 1, 3],
  },
  { job: jobs[7], time: "2h 08m", age: "Yesterday", counts: [32, 0, 0, 0, 0] },
  {
    job: jobs[8],
    time: "8h 15m",
    age: "4 days ago",
    counts: [118, 1, 1, 0, 0],
  },
];
const query = new URLSearchParams(location.search);
function option(key: string, max: number) {
  const n = Number(query.get(key));
  return Number.isInteger(n) && n >= 0 && n < max ? n : 0;
}
function Playlist({ options, sample }: { options: number[]; sample: number }) {
  const [bar, runtime, actions, filters, bg] = options;
  const { job, time, age, counts } = samples[sample];
  const [items, setItems] = useState(() =>
    counts.flatMap((n, i) => Array<number>(n).fill(i)),
  );
  const [filter, show] = useState(-2);
  const [details, setDetails] = useState(false);
  const totals = labels.map((_, i) => items.filter((x) => x === i).length);
  const n = items.length,
    done = n - totals[3] - totals[4];
  const groups = labels
    .map((name, i) => ({ name, i, num: totals[i], pct: (totals[i] * 100) / n }))
    .filter((g) => g.num);
  const state =
    done < n ? "Processing" : totals[1] ? "Partial success" : "Complete";
  const [sky, haze] = palettes[jobs.indexOf(job) % 5].split(" ");
  const backgrounds = [
    "radial-gradient(ellipse at top left," + haze + "44,transparent 62%)",
    "linear-gradient(115deg," + sky + "a0,transparent 50%," + haze + "30)",
    "linear-gradient(to right," + haze + " 4px, transparent 4px)",
    "linear-gradient(" + haze + "20," + haze + "10)",
    "none",
  ];
  function toggle(i: number) {
    show(filter === i ? -2 : i);
  }
  function retry(index = -1) {
    setItems(
      items.map((x, i) => (x === 1 && (index === -1 || index === i) ? 0 : x)),
    );
    if (index === -1) show(-2);
  }
  const clock = (
    <span className="clock" title="Total playlist runtime">
      ◷ {time}
    </span>
  );
  const primary = totals[1]
    ? "Retry failed"
    : done < n
      ? "View pending"
      : "View tracks";
  const cta = (
    <button
      className="cta"
      title={primary}
      aria-label={primary}
      onClick={() => (totals[1] ? retry() : toggle(done < n ? 4 : -1))}
    >
      {actions === 4
        ? totals[1]
          ? "↻"
          : "☷"
        : (totals[1] ? "↻ " : "") + primary}
    </button>
  );
  const date = <small>{age}</small>;
  return (
    <article
      className={"mix a" + actions + " f" + filters}
      style={{ backgroundImage: backgrounds[bg] }}
    >
      <div className="cover">
        <Art job={{ ...job, count: n }} adaptive={false} />
        {runtime === 2 && clock}
      </div>
      <div className="info">
        <h3>
          {job.title} {runtime === 1 && clock}
        </h3>
        <small>{job.meta}</small>
        <p>
          YouTube · {n} tracks {runtime === 0 && clock}
        </p>
        <div className="status">
          <span data-state={state}>{state}</span>
          {runtime === 3 && clock}
        </div>
      </div>
      <div className="tools">
        <div>
          {actions === 1 && date}
          {actions === 4 && cta}
          {totals[1] > 0 && (
            <button
              title="Inspect failures"
              aria-label="Inspect failures"
              className="alert"
              onClick={() => toggle(1)}
            >
              ⚠
            </button>
          )}
          {actions === 2 && cta}
          <button
            aria-expanded={details}
            aria-label="More actions"
            onClick={() => setDetails(!details)}
          >
            •••
          </button>
        </div>
        {actions < 2 && cta}
        {runtime === 4 && clock}
        {actions !== 1 && date}
      </div>
      {details && (
        <div className="extra">
          Job #{job.id} · /music{" "}
          <button onClick={() => show(-1)}>All tracks</button>
          <button
            onClick={() => {
              setItems(counts.flatMap((n, i) => Array<number>(n).fill(i)));
              show(-2);
              setDetails(false);
            }}
          >
            Reset playlist
          </button>
        </div>
      )}
      <div className={"graph b" + bar}>
        <div className="readout">
          <span>
            {done} of {n} processed
          </span>
          <b>{Math.floor((done * 100) / n)}%</b>
        </div>
        <div className="rail">
          {bar === 2
            ? items.map((x, i) => (
                <i
                  key={i}
                  className={"g" + x}
                  title={"Track " + (i + 1) + " · " + labels[x]}
                />
              ))
            : groups.map(({ i, num, name, pct }) =>
                bar === 4 ? (
                  <button key={i} onClick={() => toggle(i)}>
                    {name} · {num}
                    <span>
                      <i className={"g" + i} style={{ width: pct + "%" }} />
                    </span>
                  </button>
                ) : (
                  <button
                    key={i}
                    className={"g" + i}
                    aria-label={num + " " + name}
                    title={num + " " + name + " · " + pct.toFixed(1) + "%"}
                    style={{ width: pct + "%" }}
                    onClick={() => toggle(i)}
                  >
                    {bar !== 1 && (
                      <b>{bar === 3 ? Number(pct.toFixed(1)) + "%" : num}</b>
                    )}
                  </button>
                ),
              )}
        </div>
      </div>
      <footer>
        <div className="filters">
          {filters === 4 ? (
            <>
              <select
                aria-label="Track filter"
                value={filter}
                onChange={(e) => show(Number(e.target.value))}
              >
                <option value={-2}>Filter tracks</option>
                <option value={-1}>All tracks</option>
                {groups.map((g) => (
                  <option key={g.i} value={g.i}>
                    {g.name} ({g.num})
                  </option>
                ))}
              </select>
              {groups.map((g) => (
                <small key={g.i} title={g.name}>
                  <i className={"g" + g.i} />
                  {g.num} {g.name}
                </small>
              ))}
            </>
          ) : (
            groups.map(({ i, name, num }) => (
              <button
                key={i}
                aria-pressed={filter === i}
                onClick={() => toggle(i)}
              >
                <i className={"g" + i} />
                <b>{num}</b> {name}
              </button>
            ))
          )}
        </div>
        {actions === 3 && cta}
        <button
          onClick={() => show(filter === -2 ? -1 : -2)}
          aria-expanded={filter !== -2}
        >
          {filter === -2 ? "View tracks ⌄" : "Collapse ⌃"}
        </button>
      </footer>
      {filter !== -2 && (
        <div className="list">
          <button onClick={() => show(-1)}>All tracks ({n})</button>
          {filter >= 0 && !totals[filter] && <p>No tracks in this filter.</p>}
          {items.map(
            (x, i) =>
              (filter < 0 || filter === x) && (
                <div className="track" key={i}>
                  {i + 1}. {tracks[i % tracks.length]}{" "}
                  <small>{labels[x]}</small>
                  {x === 1 && <button onClick={() => retry(i)}>Retry</button>}
                </div>
              ),
          )}
        </div>
      )}
    </article>
  );
}
function App() {
  const [opts, set] = useState(() => parts.map((p) => option(p, 5)));
  const [part, pick] = useState(option("compare", 5));
  const [sample, choose] = useState(option("sample", samples.length));
  const [single, focus] = useState(query.has("single"));
  const [seed, reset] = useState(0);
  useEffect(() => {
    const q = new URLSearchParams({
      compare: String(part),
      sample: String(sample),
    });
    parts.forEach((p, i) => q.set(p, String(opts[i])));
    if (single) q.set("single", "1");
    history.replaceState(null, "", "?" + q);
  }, [opts, part, sample, single]);
  function select(i: number, v: number) {
    set(opts.map((x, k) => (k === i ? v : x)));
  }
  return (
    <>
      <header>
        <div>
          <strong>
            NaviMedia <small>/ Expandable cards</small>
          </strong>
          <a href="/prototype.html">Original playground ↗</a>
        </div>
        <nav>
          {parts.map((p, i) => (
            <button
              key={p}
              aria-pressed={!single && part === i}
              onClick={() => {
                pick(i);
                focus(false);
              }}
            >
              {p}
            </button>
          ))}
          <button aria-pressed={single} onClick={() => focus(true)}>
            My combination
          </button>
        </nav>
        <div>
          {parts.map((p, i) => (
            <label key={p}>
              {p}
              <select
                value={opts[i]}
                onChange={(e) => {
                  select(i, Number(e.target.value));
                  if (i === part) focus(true);
                }}
              >
                {styles[p].map((s, k) => (
                  <option key={s} value={k}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </header>
      <main>
        <div className="sample">
          <h2>
            {single
              ? "Previous Downloads"
              : "Compare " + parts[part].toLowerCase()}
          </h2>
          {!single && (
            <select
              aria-label="Example playlist"
              value={sample}
              onChange={(e) => choose(Number(e.target.value))}
            >
              {samples.map((s, i) => (
                <option value={i} key={i}>
                  {s.job.title} ·{" "}
                  {["Mixed", "In progress", "Complete", "Small segments"][i]}
                </option>
              ))}
            </select>
          )}
          <button onClick={() => reset(seed + 1)}>Reset jobs</button>
        </div>
        <section key={seed}>
          {single
            ? samples.map((_, i) => (
                <Playlist key={"job" + i} options={opts} sample={i} />
              ))
            : styles[parts[part]].map((name, i) => (
                <div key={part + "-" + sample + "-" + i}>
                  <h2>
                    <small>
                      0{i + 1}　{name}
                    </small>
                    <button
                      aria-pressed={opts[part] === i}
                      onClick={() => select(part, i)}
                    >
                      {opts[part] === i ? "✓ Selected" : "Use this"}
                    </button>
                  </h2>
                  <Playlist
                    options={opts.map((v, k) => (k === part ? i : v))}
                    sample={sample}
                  />
                </div>
              ))}
        </section>
      </main>
    </>
  );
}
createRoot(document.getElementById("lab")!).render(<App />);
