// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { PlaylistBrowser } from "../src/PlaylistBrowser";

const song = {
  id: 1,
  title: "Coming Undone",
  artist: "Korn",
  status: "failed",
  error: "Verbose HTTP 403",
  attempts: 2,
  child_job_id: 5,
  thumbnail: "https://i.ytimg.com/test.jpg",
};
const retry = vi.fn();
function view(tracked = false) {
  return (
    <table>
      <tbody>
        <PlaylistBrowser
          revision={{}}
          tracked={tracked}
          columns={7}
          endpoint="/api/jobs/2/items"
          retry={retry}
        />
      </tbody>
    </table>
  );
}
beforeEach(() => {
  localStorage.clear();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ items: [song], total: 500 }),
    })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
test("failure stays concise and keyboard menu targets the failed attempt", async () => {
  render(view());
  const badge = await screen.findByText(/Access denied/);
  expect(screen.queryByText(/Verbose/)).toBeNull();
  fireEvent.keyDown(badge, { key: "F10", shiftKey: true });
  expect(screen.getByText("View download logs").getAttribute("href")).toBe(
    "/api/jobs/5/logs?attempt=2",
  );
  fireEvent.click(screen.getByText("Retry download"));
  expect(retry).toHaveBeenCalledWith(5);
});
test("falls back twice and preserves view choice", async () => {
  const { container } = render(view(true));
  await screen.findByText(song.title);
  expect(container.querySelector(".artwork")).toBeTruthy();
  const image = container.querySelector("img")!;
  fireEvent.error(image);
  expect(image.getAttribute("src")).toBe("/api/settings/artwork");
  fireEvent.error(image);
  expect(container.querySelector("img")).toBeNull();
  fireEvent.click(screen.getByText("Compact"));
  expect(localStorage.getItem("navimedia.layout.tracked")).toBe("compact");
});
test("context menu, diagnostics and paging", async () => {
  render(view());
  fireEvent.contextMenu(await screen.findByText(song.title));
  fireEvent.click(screen.getByText("Details and diagnostics"));
  expect(screen.getByText(song.error)).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Close"));
  fireEvent.click(screen.getByText("Next"));
  await waitFor(() =>
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining("offset=48"),
      expect.anything(),
    ),
  );
  fireEvent.change(screen.getByLabelText("Search playlist"), {
    target: { value: "Korn" },
  });
  await waitFor(() =>
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining("offset=0&q=Korn"),
      expect.anything(),
    ),
  );
});
