"""Retry a desktop build only when GitHub never assigned its Apple Silicon runner."""

import json
import os
from pathlib import Path
import subprocess
import time
from urllib.parse import urlencode


BACKOFF = (60, 180)
ARM_JOB = "Build CueArc-macOS-arm64"


def api(path, method="GET"):
    endpoint = f"repos/{os.environ['GITHUB_REPOSITORY']}/{path}"
    data = subprocess.check_output(["gh", "api", "--method", method, endpoint], timeout=30)
    if method == "GET":
        return json.loads(data)


def retry(run):
    attempt = run["run_attempt"]
    if run["conclusion"] != "failure" or not 1 <= attempt <= len(BACKOFF):
        return "Run did not fail or retry limit reached."

    jobs = api(f"actions/runs/{run['id']}/attempts/{attempt}/jobs")["jobs"]
    failed = [job for job in jobs if job["conclusion"] not in ("success", "skipped")]
    if len(failed) != 1 or failed[0]["name"] != ARM_JOB:
        return "Not an isolated ARM64 failure."
    job = failed[0]
    if (job["conclusion"] not in ("failure", "cancelled", "timed_out")
            or job["runner_name"] or job["steps"]):
        return "ARM64 job started or was not eligible for retry."

    # A capacity notice alone can also appear on a manually cancelled job.
    annotations = api(f"check-runs/{job['id']}/annotations")
    if not any(a["annotation_level"] == "failure" and
               "job was not acquired by runner of type hosted" in a["message"].lower()
               for a in annotations):
        return "No hosted runner allocation error."

    delay = BACKOFF[attempt - 1]
    print(f"ARM64 runner unavailable. Checking again in {delay}s.", flush=True)
    time.sleep(delay)

    # Rerunning a superseded build could cancel a newer run in its concurrency group.
    query = urlencode({"branch": run["head_branch"], "per_page": 1})
    latest = api(f"actions/workflows/{run['workflow_id']}/runs?{query}")["workflow_runs"]
    if (not latest or latest[0]["id"] != run["id"] or latest[0]["run_attempt"] != attempt
            or latest[0]["status"] != "completed" or latest[0]["conclusion"] != "failure"):
        return "Run superseded or already retried."

    # GitHub also reruns dependent jobs, including release on a tag.
    api(f"actions/jobs/{job['id']}/rerun", method="POST")
    return f"Requested ARM64 retry {attempt}/{len(BACKOFF)} for run {run['id']}."


if __name__ == "__main__":
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    print(retry(event["workflow_run"]))
