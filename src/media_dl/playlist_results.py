"""Per-execution snapshots, independent of mutable playlist membership."""

from collections import Counter

SCHEMA = """
CREATE TABLE IF NOT EXISTS playlist_runs(
 id INTEGER PRIMARY KEY, parent_job_id INTEGER, playlist_id INTEGER,
 inventory_warning TEXT, status TEXT DEFAULT 'processing', started_at TEXT DEFAULT CURRENT_TIMESTAMP,
 finished_at TEXT, successful_count INTEGER DEFAULT 0, failed_count INTEGER DEFAULT 0,
 skipped_count INTEGER DEFAULT 0, pending_count INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS run_parent ON playlist_runs(parent_job_id,id);
CREATE TABLE IF NOT EXISTS playlist_run_items(
 id INTEGER PRIMARY KEY, run_id INTEGER, media_item_id INTEGER, child_job_id INTEGER,
 position INTEGER, title TEXT, status TEXT, error TEXT, skip_reason TEXT, attempts INTEGER);
CREATE INDEX IF NOT EXISTS run_entries ON playlist_run_items(run_id,position);
CREATE INDEX IF NOT EXISTS run_child ON playlist_run_items(child_job_id,status);
"""


def outcome(counts):
    if counts["pending"]:
        return "processing"
    if counts["failed"]:
        return "partial" if counts["complete"] else "failed"
    if counts["complete"]:
        return "complete"
    return "skipped" if counts["skipped"] else "failed"


def aggregate(conn, run_id):
    counts = Counter(
        dict(
            conn.execute(
                "SELECT status,count(*) FROM playlist_run_items WHERE run_id=? GROUP BY status",
                (run_id,),
            ).fetchall()
        )
    )
    warning = conn.execute(
        "SELECT inventory_warning FROM playlist_runs WHERE id=?", (run_id,)
    ).fetchone()[0]
    status = outcome(counts)
    done, failed, skipped, pending = (
        counts[s] for s in ("complete", "failed", "skipped", "pending")
    )
    message = f"{done} downloaded, {failed} failed, {skipped} skipped, {pending} pending"
    if not sum(counts.values()):
        message = "Playlist has no downloadable entries"
    if warning:
        message += f" — {warning}"
    conn.execute(
        """UPDATE playlist_runs SET successful_count=?,failed_count=?,skipped_count=?,
        pending_count=?,status=?,finished_at=CASE WHEN ?=0 THEN CURRENT_TIMESTAMP END WHERE id=?""",
        (done, failed, skipped, pending, status, pending, run_id),
    )
    conn.execute(
        """UPDATE jobs SET status=?,child_count=?,last_error=?,last_warning=?,
        finished_at=CASE WHEN ?=0 THEN CURRENT_TIMESTAMP END
        WHERE id=(SELECT parent_job_id FROM playlist_runs WHERE id=?)""",
        (
            status,
            sum(counts.values()),
            message if status == "failed" else None,
            message if status != "failed" else None,
            pending,
            run_id,
        ),
    )


def reconcile(conn, child_id=None):
    query = """SELECT DISTINCT i.run_id FROM playlist_run_items i JOIN playlist_runs r ON r.id=i.run_id
        WHERE r.status='processing' AND i.status='pending'"""
    rows = conn.execute(
        query if child_id is None else query + " AND i.child_job_id=?",
        () if child_id is None else (child_id,),
    ).fetchall()
    for row in rows:
        conn.execute(
            """UPDATE playlist_run_items AS i SET status=j.status,attempts=j.attempts,
            error=CASE WHEN j.status='failed' THEN j.last_error END,
            skip_reason=CASE WHEN j.status='skipped' THEN coalesce(j.last_warning,j.last_error) END
            FROM jobs j WHERE i.run_id=? AND i.status='pending' AND i.child_job_id=j.id
            AND j.status IN ('failed','complete','skipped')""",
            (row[0],),
        )
        aggregate(conn, row[0])
