"""Tests for YouTube playlist detection and flat-extraction parsing."""

import json

import pytest

from media_dl.playlist import (
    is_playlist_url,
    is_spotify_playlist_url,
    is_youtube_playlist_url,
    parse_spotify_playlist_json,
    parse_youtube_playlist_json,
)


def test_detects_youtube_playlist_urls():
    """Verify playlist detection includes YouTube Music and watch URLs with list ids."""
    assert is_youtube_playlist_url("https://www.youtube.com/playlist?list=PL123")
    assert is_youtube_playlist_url("https://music.youtube.com/playlist?list=PL123")
    assert is_youtube_playlist_url("https://www.youtube.com/watch?v=abc&list=PL123")
    assert not is_youtube_playlist_url("https://www.youtube.com/watch?v=abc")
    assert not is_youtube_playlist_url("https://open.spotify.com/playlist/abc")


def test_parse_youtube_playlist_json_normalizes_video_urls():
    """Verify parser returns normalized child video URLs and counts bad entries."""
    payload = json.dumps(
        {
            "entries": [
                {"id": "abc"},
                {"url": "def"},
                {"webpage_url": "https://www.youtube.com/watch?v=ghi&list=PL123"},
                {"webpage_url": "https://example.com/nope"},
                {},
            ]
        }
    )

    items = parse_youtube_playlist_json(payload)

    assert items.urls == [
        "https://www.youtube.com/watch?v=abc",
        "https://www.youtube.com/watch?v=def",
        "https://www.youtube.com/watch?v=ghi",
    ]
    assert items.error_count == 2
    assert items.entries[0].title == "Unknown title"
    assert items.entries[0].provider_id == "abc"


def test_parse_youtube_playlist_json_rejects_invalid_payload():
    """Verify invalid or non-playlist JSON payloads fail clearly."""
    with pytest.raises(ValueError, match="invalid playlist JSON"):
        parse_youtube_playlist_json("not json")

    with pytest.raises(ValueError, match="did not include entries"):
        parse_youtube_playlist_json("{}")


def test_parse_youtube_playlist_metadata():
    """Verify title and artist metadata are retained for the dashboard."""
    items = parse_youtube_playlist_json(
        json.dumps(
            {
                "title": "Mix",
                "entries": [
                    {
                        "id": "abc",
                        "title": "Track",
                        "artist": "Artist",
                        "uploader": "Fallback",
                    }
                ],
            }
        )
    )

    assert items.title == "Mix"
    assert items.entries[0].title == "Track"
    assert items.entries[0].artist == "Artist"


def test_spotify_playlist_detection_and_metadata_parsing():
    """Verify Spotify playlist URLs and spotDL save JSON normalize correctly."""
    url = "https://open.spotify.com/playlist/list123"
    assert is_spotify_playlist_url(url)
    assert is_playlist_url(url)
    assert not is_spotify_playlist_url("https://open.spotify.com/track/track123")

    items = parse_spotify_playlist_json(
        "log line\n"
        + json.dumps(
            [
                {
                    "song_id": "track123",
                    "url": "https://open.spotify.com/track/track123",
                    "name": "Song",
                    "artists": ["First", "Second"],
                    "duration_ms": 203000,
                }
            ]
        )
    )

    assert items.urls == ["https://open.spotify.com/track/track123"]
    assert items.entries[0].provider_id == "track123"
    assert items.entries[0].artist == "First, Second"
    assert items.entries[0].duration_seconds == 203


@pytest.mark.parametrize(
    "warning",
    [
        "",
        "WARNING: 9 unavailable videos are hidden",
        "WARNING: JavaScript runtime missing\nWARNING: other",
    ],
)
def test_separate_inventory_streams(monkeypatch, warning):
    import subprocess
    from media_dl.playlist import extract_youtube_playlist_items

    def extract(cmd, **kwargs):
        assert kwargs["stdout"] == kwargs["stderr"] == subprocess.PIPE
        payload = json.dumps({"entries": [{"id": f"video{i}"} for i in range(32)]})
        return subprocess.CompletedProcess(cmd, 0, payload, warning)

    monkeypatch.setattr(subprocess, "run", extract)
    result = extract_youtube_playlist_items("yt-dlp", "playlist")
    assert len(result.entries) == 32 and result.error_count == 0
    assert result.warning == (warning or None)


@pytest.mark.parametrize(
    "code,payload,diagnostic,expected",
    [
        (0, "", "", "invalid playlist JSON"),
        (0, "garbage", "warning", "invalid playlist JSON"),
        (0, "{}", "", "did not include entries"),
        (1, "", "ERROR: denied", "denied"),
        (1, '{"entries":[]}', "fatal", "fatal"),
        (2, "", "", "exit 2"),
    ],
)
def test_inventory_errors(monkeypatch, code, payload, diagnostic, expected):
    import subprocess
    from media_dl.playlist import extract_youtube_playlist_items

    monkeypatch.setattr(
        subprocess,
        "run",
        lambda cmd, **kwargs: subprocess.CompletedProcess(cmd, code, payload, diagnostic),
    )
    with pytest.raises(RuntimeError if code else ValueError, match=expected):
        extract_youtube_playlist_items("yt-dlp", "playlist")


def test_provider_display_metadata():
    result = parse_youtube_playlist_json(json.dumps({"entries":[
        {"id":"a","album":"Record","thumbnails":[{"url":"https://i.ytimg.com/a.jpg"}]},
        {"id":"b","thumbnail":"https://untrusted.example/test.jpg"}]}))
    assert result.entries[0].thumbnail == "https://i.ytimg.com/a.jpg"
    assert result.entries[0].album == "Record"
    assert result.entries[1].thumbnail is None
