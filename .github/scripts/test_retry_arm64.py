import unittest
from unittest.mock import call, patch

from retry_arm64 import retry


class RetryArm64Test(unittest.TestCase):
    def setUp(self):
        self.run_info = dict(id=10, workflow_id=20, head_branch="v1.6.0", run_attempt=1,
                             status="completed", conclusion="failure")
        self.arm = dict(id=30, name="Build CueArc-macOS-arm64", conclusion="cancelled",
                        runner_name="", steps=[])
        self.jobs = [self.arm, dict(name="Build CueArc-Windows-x64", conclusion="success"),
                     dict(name="Build CueArc-macOS-x64", conclusion="success"),
                     dict(name="release", conclusion="skipped")]
        self.annotations = [
            dict(annotation_level="notice", message="Due to capacity constraints, jobs targeting "
                 "macOS arm64 runners may experience longer queue times."),
            dict(annotation_level="failure", message="The job was not acquired by Runner of type "
                 "hosted even after multiple attempts"),
        ]

    def check(self, *, delay=None, latest=None):
        attempt = self.run_info["run_attempt"]
        with patch("retry_arm64.api") as api, patch("retry_arm64.time.sleep") as sleep:
            api.side_effect = [{"jobs": self.jobs}, self.annotations,
                               {"workflow_runs": [latest or self.run_info]}, None]
            retry(self.run_info)
            if delay:
                sleep.assert_called_once_with(delay)
                self.assertEqual(api.call_args_list, [
                    call(f"actions/runs/10/attempts/{attempt}/jobs"),
                    call("check-runs/30/annotations"),
                    call("actions/workflows/20/runs?branch=v1.6.0&per_page=1"),
                    call("actions/jobs/30/rerun", method="POST"),
                ])
            else:
                if latest is None:
                    sleep.assert_not_called()
                for request in api.call_args_list:
                    self.assertNotIn("rerun", request.args[0])

    def test_unassigned_cancelled_job_with_skipped_release(self):
        self.check(delay=60)

    def test_only_arm_and_release_in_second_attempt(self):
        self.run_info["run_attempt"] = 2
        self.jobs = [self.arm, self.jobs[-1]]
        self.arm["conclusion"] = "failure"
        self.check(delay=180)

    def test_stop_after_three_attempts(self):
        self.run_info["run_attempt"] = 3
        self.check()

    def test_cancelled_run(self):
        self.run_info["conclusion"] = "cancelled"
        self.check()

    def test_notice_without_allocation_failure(self):
        self.annotations.pop()
        self.check()

    def test_started_build_or_other_platform(self):
        for change in (dict(runner_name="mac"), dict(steps=[dict(conclusion="failure")]),
                       dict(name="Build CueArc-macOS-x64")):
            with self.subTest(change=change):
                self.jobs[0] = dict(self.arm, **change)
                self.check()

    def test_another_build_failed(self):
        self.jobs[1]["conclusion"] = "failure"
        self.check()

    def test_superseded_or_manually_retried_during_wait(self):
        for change in (dict(id=11), dict(run_attempt=2), dict(status="in_progress"),
                       dict(conclusion="success")):
            with self.subTest(change=change):
                self.check(latest=dict(self.run_info, **change))
