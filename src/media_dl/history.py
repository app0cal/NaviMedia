"""Build job cards in batches without fetching track detail pages."""

import json
from dataclasses import replace


def history_page(db, rows):
    from .db import _row_to_job

    if not rows:
        return []
    conn = db.conn
    ids = [r["id"] for r in rows]
    marks = ",".join("?" for _ in ids)
    runs = {
        r["parent_job_id"]: dict(r)
        for r in conn.execute(
            f"""SELECT * FROM playlist_runs WHERE id IN
        (SELECT max(id) FROM playlist_runs WHERE parent_job_id IN ({marks}) GROUP BY parent_job_id)""",
            ids,
        )
    }
    titles = {
        r["id"]: r["title"]
        for r in conn.execute(
            f"SELECT id,title FROM playlists WHERE id IN ({marks})",
            [r["playlist_id"] for r in rows],
        )
    }
    linked_media = {}
    url_media = {}
    for media in conn.execute(
        f"""SELECT id, normalized_url, title, thumbnail FROM media_items
        WHERE id IN ({marks}) OR normalized_url IN ({marks}) ORDER BY updated_at DESC,id DESC""",
        [r["media_item_id"] for r in rows] + [r["normalized_url"] for r in rows],
    ):
        linked_media[media["id"]] = media
        url_media.setdefault(media["normalized_url"], []).append(media)
    cards = {}
    if runs:
        run_ids = [r["id"] for r in runs.values()]
        for i in conn.execute(
            f"""SELECT i.run_id,i.thumbnail,i.duration_seconds,
            CASE WHEN i.status='pending' THEN coalesce(j.status,'pending') ELSE i.status END state
            FROM playlist_run_items i LEFT JOIN jobs j ON j.id=i.child_job_id
            WHERE i.run_id IN ({",".join("?" for _ in runs)}) ORDER BY i.run_id,i.position,i.id""",
            run_ids,
        ):
            c = cards.setdefault(
                i["run_id"],
                dict(
                    thumbnails=[],
                    duration_seconds=0,
                    duration_complete=True,
                    track_statuses=[],
                ),
            )
            c["track_statuses"].append(i["state"])
            if i["thumbnail"] and len(c["thumbnails"]) < 4:
                c["thumbnails"].append(i["thumbnail"])
            if i["duration_seconds"]:
                c["duration_seconds"] += i["duration_seconds"]
            else:
                c["duration_complete"] = False
    result = []
    for row in rows:
        job = _row_to_job(row)
        run = runs.get(job.id)
        if run and (job.job_kind != "playlist" or run["status"] != job.status):
            run = None
        card = json.loads(row["card_json"] or "{}")
        if job.job_kind != "playlist":
            for media in [linked_media.get(job.media_item_id), *url_media.get(job.normalized_url, ())]:
                if media is None:
                    continue
                if not card.get("title") and media["title"] and media["title"] != "Unknown title":
                    card["title"] = media["title"]
                if not card.get("thumbnails") and media["thumbnail"]:
                    card["thumbnails"] = [media["thumbnail"]]
        if job.job_kind == "playlist" and not card.get("title"):
            card["title"] = titles.get(job.playlist_id)
        if run:
            card.update(cards.get(run["id"], {}))
            card["inventory_warning"] = run["inventory_warning"]
        card.update(created_at=row["first_seen"], finished_at=row["finished_at"])
        result.append(replace(job, progress=run, card=card))
    return result
