"""Exercise the worker, SQLite, queue and HTTP surfaces without provider access."""

import json
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from media_dl.config import Config
from media_dl.db import Database
from media_dl.download_logs import log_path
from media_dl.playlist import PlaylistItems
from media_dl.service import create_app
from media_dl.urltools import Source
from media_dl.worker import process_job, run_once


@pytest.fixture
def library(tmp_path, monkeypatch):
    cfg = Config(
        music_root=tmp_path / "music",
        state_dir=tmp_path / "state",
        queue_dir=tmp_path / "queue",
        download_dir=tmp_path / "downloads",
    )
    cfg.ensure_dirs()
    outcomes = ["failed", "complete"]
    calls = []

    def inventory(*args):
        return PlaylistItems(
            [f"https://www.youtube.com/watch?v=video{i}" for i in range(len(outcomes))],
            0,
            title="My playlist",
        )

    def download(command, **kwargs):
        url = command[-1]
        calls.append(url)
        state = outcomes[int(url.rsplit("video", 1)[1])] if "video" in url else "complete"
        if state == "failed":
            (cfg.music_root / "cover.jpg").touch()
            return SimpleNamespace(
                returncode=1, stdout="ERROR: 403\nCookie: secret\nFinished downloading playlist"
            )
        if state == "skipped":
            return SimpleNamespace(
                returncode=0, stdout="[download] video has already been recorded in the archive"
            )
        if state == "empty":
            return SimpleNamespace(returncode=0, stdout="")
        path = cfg.music_root / f"{url.rsplit('video', 1)[-1][-4:]}.opus"
        path.write_bytes(b"audio")
        return SimpleNamespace(returncode=0, stdout="NAVI_AUDIO=" + json.dumps(str(path)))

    monkeypatch.setattr("media_dl.worker.extract_youtube_playlist_items", inventory)
    monkeypatch.setattr("media_dl.downloader.subprocess.run", download)
    db = Database(cfg.db_path)
    url = "https://www.youtube.com/playlist?list=PLone"
    parent, _ = db.add_job(Source.YOUTUBE, url, url)
    yield cfg, db, parent, outcomes, calls
    db.close()


@pytest.mark.parametrize(
    "states,expected",
    [
        (["failed", "failed"], "failed"),
        (["failed", "skipped"], "failed"),
        (["failed", "complete"], "partial"),
        (["complete", "complete"], "complete"),
        (["skipped", "skipped"], "skipped"),
        (["complete", "skipped"], "complete"),
        (["empty"], "failed"),
        ([], "failed"),
    ],
)
def test_results_and_continuation(library, states, expected):
    cfg, db, parent, outcomes, calls = library
    outcomes[:] = states
    process_job(cfg, parent.id)
    url = "https://www.youtube.com/watch?v=other"
    other, _ = db.add_job(Source.YOUTUBE, url, url)
    run_once(cfg)
    assert db.get_job(parent.id).status == expected
    assert db.get_job(other.id).status == "complete"
    assert len(calls) == len(states) + 1
    assert db.latest_run(parent.id)["pending_count"] == 0


def test_shared_and_retry(library):
    cfg, db, parent, outcomes, calls = library
    url = "https://music.youtube.com/playlist?list=PLtwo"
    second, _ = db.add_job(Source.YOUTUBE, url, url)
    run_once(cfg)
    assert len(calls) == 2
    assert db.get_job(second.id).status == "partial"
    client = TestClient(create_app(cfg))
    jobs = client.get("/api/jobs?top_level_only=true").json()
    assert jobs["total"] == 2
    assert jobs["jobs"][0]["failed_count"] == 1
    items = client.get(f"/api/jobs/{parent.id}/items?limit=1").json()
    assert items["total"] == 2
    child = items["items"][0]["child_job_id"]
    logs = client.get(f"/api/jobs/{child}/logs")
    assert "403" in logs.text and "secret" not in logs.text
    old = db.latest_run(parent.id)["id"]
    outcomes[0] = "complete"
    assert client.post(f"/api/jobs/{parent.id}/retry-failed").status_code == 200
    assert client.post(f"/api/jobs/{parent.id}/retry-failed").status_code == 409
    run_once(cfg)
    assert len(calls) == 3
    assert db.get_job(parent.id).status == "complete"
    assert db.get_job(second.id).status == "partial"
    assert (
        db.conn.execute("SELECT status FROM playlist_runs WHERE id=?", (old,)).fetchone()[0]
        == "partial"
    )
    assert all(log_path(cfg, child, a).exists() for a in (1, 2))


def test_background(library):
    cfg, db, parent, _, calls = library
    with TestClient(create_app(cfg)) as client:
        client.post("/api/jobs", json={"url": parent.raw_url})
        for _ in range(100):
            if db.get_job(parent.id).status == "partial":
                break
            time.sleep(0.02)
        assert db.get_job(parent.id).status == "partial"
        assert len(calls) == 2


def test_restart(library):
    cfg, db, parent, _, _ = library
    process_job(cfg, parent.id)
    child = db.next_queued()
    db.mark_failed(child.id, "403")
    db.recover_work()
    assert db.latest_run(parent.id)["failed_count"] == 1
    run_once(cfg)
    assert db.get_job(parent.id).status == "partial"


def test_large_run_and_recovery(library):
    cfg, db, parent, outcomes, _ = library
    outcomes[:] = ["complete"] * 500
    process_job(cfg, parent.id)
    assert db.latest_run(parent.id)["pending_count"] == 500
    db.conn.execute("DELETE FROM work_items")
    db.conn.commit()
    db.recover_work()
    db.recover_work()
    assert db.conn.execute("SELECT count(*) FROM work_items").fetchone()[0] == 500
    client = TestClient(create_app(cfg))
    page = client.get(f"/api/jobs/{parent.id}/items?offset=490").json()
    assert len(page["items"]) == 10
    assert page["total"] == 500


def test_manual_skip_and_cleanup(library):
    from media_dl.jobs import ClearHistoryBlockedError, clear_history, skip_job

    cfg, db, parent, _, _ = library
    process_job(cfg, parent.id)
    with pytest.raises(ClearHistoryBlockedError):
        clear_history(cfg)
    skip_job(cfg, db.next_queued().id, "manual")
    run_once(cfg)
    assert db.latest_run(parent.id)["skipped_count"] == 1
    assert db.get_job(parent.id).status == "complete"
    clear_history(cfg)
    assert db.latest_run(parent.id) is None
    assert not (cfg.state_dir / "logs" / "jobs").exists()
    assert (cfg.music_root / "1.opus").is_file()


def test_tracked_recheck(library):
    cfg, db, parent, outcomes, calls = library
    db.ensure_playlist(parent, tracked=True)
    run_once(cfg)
    assert db.get_job(parent.id).status == "partial"
    outcomes[0] = "complete"
    db.retry(parent.id)
    run_once(cfg)
    assert db.latest_run(parent.id)["skipped_count"] == 1
    assert len(calls) == 3
    assert db.get_job(parent.id).status == "complete"
    db.retry(parent.id)
    run_once(cfg)
    assert db.get_job(parent.id).status == "skipped"
    assert len(calls) == 3


def test_legacy_settings_and_layout(library, monkeypatch):
    from media_dl.runtime_settings import load_runtime_settings, runtime_settings_path

    cfg, db, parent, outcomes, _ = library
    runtime_settings_path(cfg).write_text(
        json.dumps(
            {
                "playlist_mode": "single_job",
                "audio_format": "opus",
                "output_layout": "source_folders",
            }
        )
    )
    assert load_runtime_settings(cfg).audio_format == "opus"
    outcomes[:] = ["complete"]
    process_job(cfg, parent.id)

    def verify(command, **kwargs):
        assert "--no-playlist" in command
        template = command[command.index("--output") + 1]
        assert "My playlist/1 - " in template
        audio = cfg.music_root / "found.opus"
        audio.write_bytes(b"audio")
        return SimpleNamespace(
            returncode=0,
            stdout=f"[download] {audio} has already been downloaded\nNAVI_AUDIO="
            + json.dumps(str(audio)),
        )

    monkeypatch.setattr("media_dl.downloader.subprocess.run", verify)
    run_once(cfg)
    assert db.get_job(parent.id).status == "skipped"


@pytest.mark.parametrize("first_status", ["failed", "partial", "complete"])
def test_inventory_warning_lifecycle(library, monkeypatch, first_status):
    import subprocess
    from media_dl.playlist import extract_youtube_playlist_items

    cfg, db, parent, outcomes, calls = library
    outcomes[:] = ["failed"] * 32 if first_status == "failed" else ["complete"] * 32
    if first_status == "partial":
        outcomes[0] = "failed"
    download = subprocess.run
    warning = "WARNING: 9 unavailable videos are hidden"

    def run(cmd, **kwargs):
        if "--flat-playlist" not in cmd:
            return download(cmd, **kwargs)
        payload = json.dumps({"entries": [{"id": f"video{i}"} for i in range(32)]})
        return subprocess.CompletedProcess(cmd, 0, payload, warning + "\nCookie: secret")

    monkeypatch.setattr(subprocess, "run", run)
    monkeypatch.setattr(
        "media_dl.worker.extract_youtube_playlist_items", extract_youtube_playlist_items
    )
    job = process_job(cfg, parent.id)
    assert job.child_count == 32 and job.child_error_count == 0
    assert warning in job.last_warning
    log = log_path(cfg, parent.id, 1).read_text()
    assert "32 entries" in log and "secret" not in log and "video0" not in log
    reopened = Database(cfg.db_path)
    reopened.recover_work()
    assert warning in reopened.get_job(parent.id).last_warning
    reopened.close()
    run_once(cfg)
    client = TestClient(create_app(cfg))
    row = client.get("/api/jobs?top_level_only=true").json()["jobs"][0]
    assert row["status"] == first_status
    assert warning in (row["last_error"] or row["last_warning"])
    assert row["skipped_count"] == 0 and row["failed_count"] == outcomes.count("failed")
    if first_status != "complete":
        outcomes[:] = ["complete"] * 32
        db.retry_failed(parent.id)
        run_once(cfg)
        assert db.get_job(parent.id).status == "complete"
        assert warning in db.get_job(parent.id).last_warning
    warning = ""
    db.retry(parent.id)
    run_once(cfg)
    assert "unavailable" not in db.get_job(parent.id).last_warning


def test_inventory_failure_preserves_diagnostic(library, monkeypatch):
    from media_dl.playlist import extract_youtube_playlist_items
    import subprocess

    cfg, db, parent, _, _ = library
    monkeypatch.setattr(
        "media_dl.worker.extract_youtube_playlist_items", extract_youtube_playlist_items
    )
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda cmd, **kw: subprocess.CompletedProcess(cmd, 1, "", "access denied\nCookie: secret"),
    )
    job = process_job(cfg, parent.id)
    assert job.status == "failed" and "access denied" in job.last_error
    assert "secret" not in job.last_error
    assert "exit 1" in log_path(cfg, parent.id, 1).read_text()


def test_browser_snapshot_and_retry(library, monkeypatch):
    from media_dl.playlist import PlaylistEntry

    cfg, db, parent, outcomes, _ = library
    playlist = db.ensure_playlist(parent, tracked=True)
    url = "https://www.youtube.com/watch?v=video0"
    entry = PlaylistEntry(Source.YOUTUBE, "video0", url, "Track", "Artist", 1,
                          "Album", "https://i.ytimg.com/cover.jpg")
    monkeypatch.setattr("media_dl.worker.extract_youtube_playlist_items",
                        lambda *args: PlaylistItems([url], 0, [entry]))
    run_once(cfg)
    client = TestClient(create_app(cfg))
    inventory = f"/api/playlists/{playlist.id}/items"
    history = f"/api/jobs/{parent.id}/items"
    item = client.get(inventory).json()["items"][0]
    assert item["retryable"] and item["thumbnail"] == entry.thumbnail
    assert client.get(history + "?q=album&status=failed").json()["total"] == 1
    outcomes[0] = "complete"
    db.retry_failed(parent.id, item["download_job_id"])
    run_once(cfg)
    assert not client.get(inventory).json()["items"][0]["retryable"]
    item = client.get(history + "?q=artist&status=complete").json()["items"][0]
    assert item["album"] == "Album" and item["url"] == url


def test_history_card_preserves_inventory_order_and_duration(library, monkeypatch):
    from media_dl.playlist import parse_youtube_playlist_json

    cfg, db, parent, outcomes, _ = library
    inventory = parse_youtube_playlist_json(json.dumps({
        "title": "History",
        "entries": [
            {"id":"video0", "duration":90, "thumbnail":"https://i.ytimg.com/one"},
            None,
            {"id":"video1", "duration":125},
        ],
    }))
    monkeypatch.setattr("media_dl.worker.extract_youtube_playlist_items", lambda *_: inventory)
    run_once(cfg)
    client = TestClient(create_app(cfg))

    def card():
        return client.get("/api/jobs?top_level_only=true").json()["jobs"][0]["card"]

    assert card()["title"] == "History"
    assert card()["track_statuses"] == ["failed", "failed", "complete"]
    assert card()["duration_seconds"] == 215
    assert not card()["duration_complete"]
    assert card()["thumbnails"] == ["https://i.ytimg.com/one"]
    assert not card()["inventory_warning"]
    outcomes[0] = "complete"
    assert client.post(f"/api/jobs/{parent.id}/retry-failed").status_code == 200
    run_once(cfg)
    assert card()["track_statuses"] == ["complete", "failed", "complete"]
    assert card()["duration_seconds"] == 215
