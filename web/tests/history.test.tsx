// @vitest-environment jsdom
import { expect, test, vi, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { JobHistory } from "../src/JobHistory";
import type { Job } from "../src/main";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function renderJobs(n: number) {
  const job = {
    id: 7,
    source: "youtube",
    status: "partial",
    playlist_run_id: 4,
    playlist_id: 5,
    failed_count: 1,
    child_error_count: 0,
    card: {
      title: "Example",
      duration_seconds: 4200,
      track_statuses: Array.from({ length: n }, (_, i) =>
        i === 4 ? "failed" : "complete",
      ),
    },
  } as Job;
  const onRetry = vi.fn();
  render(
    <JobHistory
      jobs={[job]}
      loading={false}
      busyAction={null}
      onRetry={onRetry}
      onSkip={vi.fn()}
    />,
  );
  return { job, onRetry };
}
test.each([50, 100, 250, 500, 1000])("preserves %i tile positions", (n) => {
  const { job, onRetry } = renderJobs(n);
  if (n > 160) fireEvent.click(screen.getByText(/Expand progress/));
  expect(document.querySelectorAll(".history-grid button")).toHaveLength(n);
  expect(screen.getByLabelText("Track 5 of " + n + " · Failed")).toBeTruthy();
  fireEvent.click(screen.getByText("Retry failed"));
  expect(onRetry).toHaveBeenCalledWith(job);
});
test("filter and tile navigation request the correct page", async () => {
  const request = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ items: [], total: 100 }),
  });
  vi.stubGlobal("fetch", request);
  renderJobs(100);
  fireEvent.click(screen.getByText("1 Failed"));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      expect.stringContaining("status=failed"),
      expect.anything(),
    ),
  );
  fireEvent.click(screen.getByLabelText("Track 99 of 100 · Downloaded"));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      expect.stringContaining("offset=96"),
      expect.anything(),
    ),
  );
});

test("single offers the submitted URL in details and opens warning diagnostics", async () => {
  const url = "https://youtu.be/example?si=original";
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const job = {
    id: 1,
    raw_url: url,
    normalized_url: url.split("?")[0],
    source: "youtube",
    status: "complete",
    last_warning: "Missing artwork",
    card: { thumbnails: ["https://i.ytimg.com/example.jpg"] },
  } as Job;
  render(
    <JobHistory
      jobs={[job]}
      loading={false}
      busyAction={null}
      onRetry={vi.fn()}
      onSkip={vi.fn()}
    />,
  );
  expect(screen.getByRole("heading", { name: "Untitled track" })).toBeTruthy();
  expect(screen.queryByText(url)).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "View download warning" }),
  );
  expect(screen.getByText("Missing artwork")).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  fireEvent.click(screen.getByRole("button", { name: "Job details" }));
  fireEvent.click(screen.getByRole("button", { name: "Copy URL" }));
  expect(writeText).toHaveBeenCalledWith(url);
  await screen.findByText("Copied");
});
