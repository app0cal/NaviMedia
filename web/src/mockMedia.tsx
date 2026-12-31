const palettes = [
  "#27205a #fb6481 #ffcf87 #291947",
  "#03618e #66e5ce #fff7b4 #073453",
  "#9c3c4b #ffb15c #fff4c4 #501c36",
  "#373388 #bd92ff #ffe2fe #1a174a",
  "#123c53 #94c0b3 #ffeccc #122a35",
];
function fixture(
  id: number,
  title: string,
  meta: string,
  count = 1,
  state = "Complete",
  done = count,
  errors = 0,
  warning = "",
) {
  return {
    id,
    title,
    meta,
    count,
    state,
    done,
    failed: Array.from({ length: errors }, (_, i) => i + 1),
    warning,
    attempts: 1,
    skipped: [] as number[],
  };
}
const jobs = [
  fixture(
    89,
    "Late Night Drive",
    "Electronic • Sunset Radio",
    21,
    "Partial success",
    21,
    7,
    "Two unavailable videos were hidden by the source.",
  ),
  fixture(111, "Glass Horizons", "Mira Vale • Afterlight"),
  fixture(73, "Coastal Sessions", "Pacific Sound", 4, "Processing", 2),
  fixture(69, "Velvet Static", "Nova Lane • Signals", 1, "Downloading", 0.42),
  fixture(65, "Outside the Lines", "Echo Park • Nights", 1, "Failed", 1, 1),
  fixture(64, "Two of a Kind", "Double single", 2),
  fixture(61, "Soft Focus", "Studio Sessions", 3),
  fixture(
    56,
    "Sunday Morning",
    "Lo-Fi Archives",
    32,
    "Complete",
    32,
    0,
    "Some tracks used the default cover.",
  ),
  fixture(51, "The Archive", "Field recordings", 120, "Queued", 0),
  fixture(46, "", ""),
  fixture(
    43,
    "The Last Train Through the Mountains and Other Stories from the Edge of the City (Extended Studio Edition)",
    "Northbound Ensemble • A Collection of Live Recordings from the Summer Tour",
  ),
];
type Job = (typeof jobs)[number];
const tracks = [
  "Slow Motion",
  "Neon Signs",
  "Out West",
  "Rain on Glass",
  "Blue Hour",
  "Headlights",
  "Daybreak",
];
function Art({ job: j, adaptive }: { job: Job; adaptive: boolean }) {
  const n = j.count >= 4 ? 4 : adaptive ? j.count : 1;
  return (
    <div className={"art n" + n}>
      {!j.title ? (
        <span>♫</span>
      ) : (
        Array.from({ length: n }, (_, i) => {
          const k = (jobs.findIndex((x) => x.id === j.id) + i) % 5;
          const [sky, haze, sun, land] = palettes[k].split(" ");
          return (
            <div
              key={i}
              style={{
                background:
                  "linear-gradient(" + sky + "," + haze + " 70%," + land + ")",
              }}
            >
              <svg
                viewBox="0 0 320 180"
                preserveAspectRatio="xMidYMid slice"
                aria-hidden="true"
              >
                <circle
                  cx={k % 2 ? 140 : 185}
                  cy={75 + k * 6}
                  r={47 - k * 4}
                  fill={sun}
                />
                {[0, 1, 2].map((layer) => (
                  <polygon
                    key={layer}
                    fill={land}
                    opacity={0.35 + layer * 0.32}
                    points={
                      "0,180 " +
                      Array.from(
                        { length: 41 },
                        (_, x) =>
                          x * 8 +
                          "," +
                          (85 +
                            layer * 29 +
                            24 * Math.sin(x * 0.19 + k + layer) +
                            9 * Math.cos(x * 0.55 + k) +
                            4 * Math.sin(x * 4)),
                      ).join(" ") +
                      " 320,180"
                    }
                  />
                ))}
                {k === 0 &&
                  Array.from({ length: 40 }, (_, x) => (
                    <rect
                      key={x}
                      x={8 * x}
                      y={128 + 18 * Math.sin(x * 9)}
                      width="8"
                      height="80"
                      fill="#14152e"
                    />
                  ))}
                <path
                  d="M136 180L166 132L158 132L195 180"
                  fill={haze}
                  opacity=".65"
                />
              </svg>
            </div>
          );
        })
      )}
      {j.count > 1 && <b>☷ {j.count}</b>}
    </div>
  );
}
export { jobs, tracks, palettes, Art, type Job };
