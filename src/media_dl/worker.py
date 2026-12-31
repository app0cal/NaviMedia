"""Process queued jobs with runtime settings, locking, and playlist expansion."""

from __future__ import annotations

import fcntl
import json
import logging
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import replace
from threading import Lock

from media_dl.config import Config
from media_dl.db import Database
from media_dl.download_logs import record, redact
from media_dl.downloader import Downloader
from media_dl.playlist import (
    PlaylistEntry,
    PlaylistItems,
    extract_spotify_playlist_items,
    extract_youtube_playlist_items,
    is_playlist_url,
    is_youtube_playlist_url,
)
from media_dl.playlist_results import aggregate, reconcile
from media_dl.queue import import_queue
from media_dl.runtime_settings import load_runtime_settings
from media_dl.urltools import Source, classify_url

_download_lock = Lock()
logger = logging.getLogger(__name__)


def process_job(config: Config, job_id: int):
    """Process one specific queued or retry job under the shared download lock."""
    config.ensure_dirs()
    db = Database(config.db_path)
    settings = load_runtime_settings(config)
    runtime_config = replace(
        config,
        audio_format=settings.audio_format,
        thumbnail_mode=settings.thumbnail_mode,
    )
    downloader = Downloader(runtime_config, settings=settings)

    try:
        with _exclusive_download(config):
            return _process_job_with_db(db, downloader, job_id)
    finally:
        db.close()


def run_once(config: Config, max_jobs: int | None = None) -> int:
    """Import queue files and process up to max_jobs queued jobs."""
    config.ensure_dirs()
    db = Database(config.db_path)
    settings = load_runtime_settings(config)
    runtime_config = replace(
        config,
        audio_format=settings.audio_format,
        thumbnail_mode=settings.thumbnail_mode,
    )
    downloader = Downloader(runtime_config, settings=settings)
    processed = 0

    try:
        import_queue(config.queue_dir, db)
        while max_jobs is None or processed < max_jobs:
            job = db.next_queued()
            if job is None:
                break

            with _exclusive_download(config):
                _process_job_with_db(db, downloader, job.id)
            processed += 1
    finally:
        db.close()

    return processed


def watch(config: Config) -> None:
    """Continuously run the queue processor for legacy polling deployments."""
    config.ensure_dirs()
    while True:
        processed = run_once(config)
        print(f"processed {processed} job(s)", flush=True)
        time.sleep(config.poll_seconds)


def _process_job_with_db(db: Database, downloader: Downloader, job_id: int):
    """Process one job using an existing database and downloader instance."""
    job = db.get_job(job_id)
    if job.status not in {"queued", "retry"}:
        return job

    db.mark_running(job.id)
    job = db.get_job(job.id)
    logger.info("Job %s started: source=%s url=%s", job.id, job.source.value, job.normalized_url)
    try:
        if is_playlist_url(job.normalized_url):
            _process_playlist_job(db, downloader, job)
        else:
            result = downloader.run(job)
            with db.atomic():
                if result.skip_reason:
                    db.skip(job.id, result.skip_reason)
                else:
                    if getattr(result, "card", None):
                        db.conn.execute(
                            "UPDATE jobs SET card_json=? WHERE id=?",
                            (json.dumps(result.card), job.id),
                        )
                    db.mark_complete(
                        job.id, str(result.output_path), warning=result.warning
                    )
                db.sync_media_for_job(job.id)
                reconcile(db.conn, job.id)
    except Exception as exc:
        error = redact(str(exc))
        with db.atomic():
            playlist = db.get_playlist_for_job(job.id)
            if playlist is not None and is_playlist_url(job.normalized_url):
                db.mark_playlist_check_failed(playlist.id, error)
                if job.source == Source.YOUTUBE:
                    db.conn.execute(
                        "INSERT INTO playlist_runs(parent_job_id,playlist_id,status,finished_at) VALUES (?,?,'failed',CURRENT_TIMESTAMP)",
                        (job.id, playlist.id),
                    )
                    db.conn.execute(
                        "UPDATE jobs SET child_count=0,child_created_count=0,child_duplicate_count=0,child_error_count=0 WHERE id=?",
                        (job.id,),
                    )
            db.mark_failed(job.id, error)
            db.sync_media_for_job(job.id)
            reconcile(db.conn, job.id)
        logger.error("Job %s failed: source=%s\n%s", job.id, job.source.value, error)
    processed = db.get_job(job.id)
    if processed.status != "failed":
        if processed.last_warning:
            logger.warning("Job %s %s: %s", job.id, processed.status, processed.last_warning)
        else:
            logger.info("Job %s %s", job.id, processed.status)
    return processed


def _process_playlist_job(db: Database, downloader: Downloader, job) -> None:
    """Inventory a playlist, then preserve batch or itemized download policy."""
    playlist = db.get_playlist_for_job(job.id) or db.ensure_playlist(job)
    job = db.get_job(job.id)
    try:
        items = _extract_playlist_items(downloader, job)
    except Exception as exc:
        if playlist.tracked or job.source == Source.YOUTUBE:
            raise
        # A one-time batch download may still succeed when metadata-only inventory
        # is temporarily unavailable.
        raise_inventory_error = str(exc)
        db.mark_playlist_check_failed(playlist.id, raise_inventory_error)
        result = downloader.run(job)
        db.mark_complete(
            job.id,
            str(result.output_path),
            warning=_join_warnings(
                result.warning, f"Playlist inventory failed: {raise_inventory_error}"
            ),
        )
        return

    entries = items.entries or _placeholder_entries(job.source, items.urls)
    with db.atomic():
        db.reconcile_playlist_items(playlist.id, entries)
        playlist = db.mark_playlist_check_success(playlist.id, title=items.title)
        snapshot = dict(
            title=items.title or playlist.title,
            artist=items.creator,
            track_count=len(entries) + items.error_count,
            duration_seconds=sum(e.duration_seconds or 0 for e in entries),
            duration_complete=not items.error_count
            and all(e.duration_seconds for e in entries),
            thumbnails=[e.thumbnail for e in entries if e.thumbnail][:4],
        )
        db.conn.execute(
            "UPDATE jobs SET card_json=? WHERE id=?", (json.dumps(snapshot), job.id)
        )
        if job.source == Source.YOUTUBE:
            _expand_youtube(
                db,
                job,
                playlist,
                items.error_count,
                items.warning,
                items.error_positions,
            )
            return
    if playlist.tracked:
        _expand_tracked_playlist_job(db, job, playlist.id, items.error_count)
    else:
        result = downloader.run(job)
        warning = result.warning
        if items.error_count:
            warning = _join_warnings(
                warning,
                f"Inventory skipped {items.error_count} unparseable item(s).",
            )
        db.mark_complete(job.id, str(result.output_path), warning=warning)


def _extract_playlist_items(downloader: Downloader, job) -> PlaylistItems:
    """Dispatch metadata-only playlist extraction to the source provider."""
    if job.source == Source.YOUTUBE:
        try:
            items = extract_youtube_playlist_items(downloader.config.yt_dlp_bin, job.normalized_url)
        except (RuntimeError, ValueError, OSError) as exc:
            record(downloader.config, job, str(exc))
            raise
        summary = f"yt-dlp inventory (exit 0): {len(items.urls)} entries"
        record(downloader.config, job, summary + "\n" + (items.warning or ""))
        return items
    if job.source == Source.SPOTIFY:
        return extract_spotify_playlist_items(
            downloader.config.spotdl_bin,
            job.normalized_url,
        )
    raise ValueError(f"unsupported playlist source: {job.source}")


def _expand_youtube(db, job, playlist, errors, warning, positions=()):
    """Snapshot membership and schedule one download per distinct entry."""
    with db.atomic():
        run = db.conn.execute(
            "INSERT INTO playlist_runs(parent_job_id,playlist_id,inventory_warning) VALUES (?,?,?)",
            (job.id, playlist.id, warning[:1500] if warning else None),
        ).lastrowid
        created = duplicates = 0
        for item in db.active_playlist_items(playlist.id):
            child = None
            status, reason = "pending", None
            if item.download_status == "complete" and not job.allow_duplicate:
                status, reason = "skipped", "Already downloaded"
                duplicates += 1
            else:
                classified = classify_url(item.url)
                if classified.source != Source.YOUTUBE or is_playlist_url(item.url):
                    errors += 1
                    continue
                child, new = db.add_job(
                    Source.YOUTUBE,
                    item.url,
                    classified.normalized_url,
                    allow_duplicate=job.allow_duplicate,
                    parent_id=job.id,
                    playlist_id=playlist.id,
                    media_item_id=None if job.allow_duplicate else item.id,
                )
                created += int(new)
                duplicates += int(not new)
                if not job.allow_duplicate:
                    db.link_media_download_job(item.id, child.id)
                if child.status == "complete":
                    db.sync_media_for_job(child.id)
                    status, reason = "skipped", "Already downloaded"
                elif child.status != "running":
                    if child.status in {"failed", "skipped"}:
                        db.retry(child.id)
                    db.enqueue_work(child.id)
            db.conn.execute(
                """INSERT INTO playlist_run_items
                (run_id,media_item_id,child_job_id,position,title,status,skip_reason,artist,album,thumbnail,url,duration_seconds)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    run,
                    item.id,
                    child.id if child else None,
                    item.position,
                    item.title,
                    status,
                    reason,
                    item.artist,
                    item.album,
                    item.thumbnail,
                    item.url,
                    item.duration_seconds,
                ),
            )
        db.conn.executemany(
            """INSERT INTO playlist_run_items(run_id,position,status,error)
            VALUES (?,?,'failed','Unavailable playlist entry')""",
            [
                (run, positions[i] if i < len(positions) else None)
                for i in range(errors)
            ],
        )
        db.conn.execute(
            """UPDATE jobs SET child_created_count=?,child_duplicate_count=?,
            child_error_count=? WHERE id=?""",
            (created, duplicates, errors, job.id),
        )
        aggregate(db.conn, run)


def _expand_tracked_playlist_job(
    db: Database,
    job,
    playlist_id: int,
    extraction_errors: int,
) -> None:
    """Create or retry canonical item jobs for one tracked playlist check."""
    created_count = 0
    duplicate_count = 0
    error_count = extraction_errors
    for item in db.active_playlist_items(playlist_id):
        try:
            if item.download_status == "complete":
                duplicate_count += 1
                continue
            classified = classify_url(item.url)
            if classified.source == Source.UNKNOWN:
                error_count += 1
                continue
            child, created = db.add_job(
                classified.source,
                classified.raw_url,
                classified.normalized_url,
                parent_id=job.id,
                playlist_id=playlist_id,
                media_item_id=item.id,
            )
            db.link_media_download_job(item.id, child.id)
            if child.status in {"failed", "skipped"}:
                child = db.retry(child.id)
            if child.status in {"queued", "retry"}:
                db.enqueue_work(child.id)
            if created:
                created_count += 1
            else:
                duplicate_count += 1
        except Exception:
            error_count += 1

    total = len(db.active_playlist_items(playlist_id)) + extraction_errors
    warning = (
        "Tracked playlist checked: "
        f"{created_count} new, {duplicate_count} known, {error_count} errors."
    )
    db.mark_expanded(
        job.id,
        child_count=total,
        child_created_count=created_count,
        child_duplicate_count=duplicate_count,
        child_error_count=error_count,
        warning=warning,
    )


def _placeholder_entries(source: Source, urls: list[str]) -> list[PlaylistEntry]:
    """Build compatibility inventory entries when an extractor only returns URLs."""
    entries: list[PlaylistEntry] = []
    for position, url in enumerate(urls, start=1):
        classified = classify_url(url)
        provider_id = classified.normalized_url.rsplit("/", 1)[-1]
        if "?v=" in classified.normalized_url:
            provider_id = classified.normalized_url.split("?v=", 1)[1].split("&", 1)[0]
        entries.append(
            PlaylistEntry(
                source=source,
                provider_id=provider_id,
                url=classified.normalized_url,
                title="Unknown title",
                artist="Unknown artist",
                position=position,
            )
        )
    return entries


def _join_warnings(*warnings: str | None) -> str | None:
    """Join non-empty warning fragments."""
    present = [warning for warning in warnings if warning]
    return " ".join(present) if present else None


@contextmanager
def _exclusive_download(config: Config) -> Iterator[None]:
    """Prevent overlapping downloads across service and one-off containers."""
    lock_path = config.state_dir / "media-dl.lock"
    with _download_lock:
        with lock_path.open("w", encoding="utf-8") as lock_file:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)
