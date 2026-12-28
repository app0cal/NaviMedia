"""Private per-attempt diagnostics."""

import re


def log_path(config, job_id: int, attempt: int):
    return config.state_dir / "logs" / "jobs" / str(job_id) / f"attempt-{attempt}.log"


def redact(text):
    text = re.sub(
        r"(?im)^.*(?:authorization|cookie|password|token|api[-_]?key).*", "[redacted]", text
    )
    return re.sub(r"(https?://)[^\s]+", r"\1[redacted]", text)


def record(config, job, output):
    path = log_path(config, job.id, job.attempts)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.write_text(redact(output), encoding="utf8")
    path.chmod(0o600)
