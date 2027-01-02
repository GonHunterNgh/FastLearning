import json
import os
import stat
import subprocess
from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
AUTO_SCAN_YML = REPO_ROOT / ".github" / "workflows" / "auto-bug-scan.yml"
DEPLOY_VPS_YML = REPO_ROOT / ".github" / "workflows" / "deploy-vps.yml"
CRON_VPS_SYNC_YML = REPO_ROOT / ".github" / "workflows" / "cron-vps-sync.yml"
CODERABBIT_YML = REPO_ROOT / ".coderabbit.yaml"
VPS_AUTO_DEPLOY_SH = REPO_ROOT / "deploy" / "vps-auto-deploy.sh"
INSTALL_VPS_CRON_SH = REPO_ROOT / "deploy" / "install-vps-cron.sh"


def _load_yaml(path: Path) -> dict:
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def _write_exec(path: Path, content: str) -> None:
    path.write_text(content, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def test_pytest_steps_have_valid_ci_jwt_secret() -> None:
    scan_wf = _load_yaml(AUTO_SCAN_YML)
    scan_steps = {s.get("id"): s for s in scan_wf["jobs"]["scan"]["steps"] if s.get("id")}
    jwt_scan = scan_steps["backend_test"]["env"]["JWT_SECRET"]
    assert len(jwt_scan) >= 32

    deploy_wf = _load_yaml(DEPLOY_VPS_YML)
    verify_steps = deploy_wf["jobs"]["verify"]["steps"]
    pytest_step = next(s for s in verify_steps if "pytest" in s.get("run", ""))
    jwt_deploy = pytest_step["env"]["JWT_SECRET"]
    assert len(jwt_deploy) >= 32


def test_auto_bug_scan_splits_lint_and_test_and_propagates_failure() -> None:
    scan_wf = _load_yaml(AUTO_SCAN_YML)
    triggers = scan_wf.get("on") or scan_wf.get(True)
    assert triggers["push"]["branches"] == ["develop", "main"]
    steps = scan_wf["jobs"]["scan"]["steps"]
    by_id = {s.get("id"): s for s in steps if s.get("id")}

    assert "backend_lint" in by_id
    assert "backend_test" in by_id
    assert by_id["backend_lint"].get("continue-on-error") is True
    assert by_id["backend_test"].get("continue-on-error") is True

    prop = next(s for s in steps if s.get("name") == "Propagate Failure Status")
    assert "exit 1" in prop["run"]


def test_deploy_script_aborts_on_npm_ci_failure(tmp_path: Path) -> None:
    deploy_wf = _load_yaml(DEPLOY_VPS_YML)
    ssh_step = next(s for s in deploy_wf["jobs"]["deploy"]["steps"] if s.get("name") == "Deploy via SSH")
    raw_script: str = ssh_step["with"]["script"]

    app_dir = tmp_path / "app"
    (app_dir / "frontend").mkdir(parents=True)
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    marker = tmp_path / "markers.log"

    _write_exec(bin_dir / "git", "#!/usr/bin/env bash\nexit 0\n")
    _write_exec(
        bin_dir / "npm",
        f'#!/usr/bin/env bash\necho "npm $*" >> "{marker}"\nif [ "$1" = "ci" ]; then exit 23; fi\nexit 0\n',
    )
    _write_exec(bin_dir / "systemctl", '#!/usr/bin/env bash\necho "quizfast.service"\n')
    _write_exec(bin_dir / "sudo", f'#!/usr/bin/env bash\necho "sudo $*" >> "{marker}"\nexit 0\n')

    script = (
        raw_script.replace("${{ secrets.VPS_APP_DIR }}", str(app_dir))
        .replace("${{ github.sha }}", "deadbeef")
        .replace("${{ secrets.VPS_DEPLOY_CMD }}", "")
    )
    env = os.environ.copy()
    env["PATH"] = f"{bin_dir}:{env['PATH']}"
    res = subprocess.run(["bash", "-c", script], env=env, capture_output=True, text=True, check=False)

    assert res.returncode == 23
    assert "Deployed" not in res.stdout
    log = marker.read_text(encoding="utf-8")
    assert "npm ci --prefix frontend" in log
    assert "npm run build" not in log
    assert "sudo systemctl restart" not in log


def test_deploy_script_checks_out_verified_sha_not_mutable_main(tmp_path: Path) -> None:
    deploy_wf = _load_yaml(DEPLOY_VPS_YML)
    assert deploy_wf["jobs"]["verify"]["if"] == "github.ref == 'refs/heads/main'"
    assert deploy_wf["jobs"]["deploy"]["if"] == "github.ref == 'refs/heads/main'"

    remote = tmp_path / "remote.git"
    work = tmp_path / "work"
    vps_app = tmp_path / "vps_app"
    subprocess.run(["git", "init", "--bare", str(remote)], check=True, capture_output=True)
    subprocess.run(["git", "clone", str(remote), str(work)], check=True, capture_output=True)
    subprocess.run(["git", "-C", str(work), "config", "user.email", "ci@test.local"], check=True)
    subprocess.run(["git", "-C", str(work), "config", "user.name", "CI"], check=True)
    subprocess.run(["git", "-C", str(work), "checkout", "-b", "main"], check=True, capture_output=True)

    (work / "file.txt").write_text("commit A\n", encoding="utf-8")
    subprocess.run(["git", "-C", str(work), "add", "file.txt"], check=True)
    subprocess.run(["git", "-C", str(work), "commit", "-m", "A"], check=True, capture_output=True)
    sha_a = subprocess.check_output(["git", "-C", str(work), "rev-parse", "HEAD"], text=True).strip()
    subprocess.run(["git", "-C", str(work), "push", "-u", "origin", "main"], check=True, capture_output=True)

    # VPS is initially at A
    subprocess.run(["git", "clone", "--branch", "main", str(remote), str(vps_app)], check=True, capture_output=True)

    # New unverified commit B lands on origin/main while A is being verified
    (work / "file.txt").write_text("commit B\n", encoding="utf-8")
    subprocess.run(["git", "-C", str(work), "add", "file.txt"], check=True)
    subprocess.run(["git", "-C", str(work), "commit", "-m", "B"], check=True, capture_output=True)
    subprocess.run(["git", "-C", str(work), "push", "origin", "main"], check=True, capture_output=True)

    ssh_step = next(s for s in deploy_wf["jobs"]["deploy"]["steps"] if s.get("name") == "Deploy via SSH")
    raw_script: str = ssh_step["with"]["script"]
    script = (
        raw_script.replace("${{ secrets.VPS_APP_DIR }}", str(vps_app))
        .replace("${{ github.sha }}", sha_a)
        .replace("${{ secrets.VPS_DEPLOY_CMD }}", "true")
    )
    res = subprocess.run(["bash", "-c", script], capture_output=True, text=True, check=False)
    assert res.returncode == 0, res.stderr

    deployed_sha = subprocess.check_output(["git", "-C", str(vps_app), "rev-parse", "HEAD"], text=True).strip()
    assert deployed_sha == sha_a


def test_coderabbit_yaml_valid_and_tone_instructions_within_250_chars() -> None:
    cfg = _load_yaml(CODERABBIT_YML)
    tone = cfg["tone_instructions"]
    assert isinstance(tone, str)
    assert 0 < len(tone) <= 250
    base_branches = cfg["reviews"]["auto_review"]["base_branches"]
    assert "main" in base_branches
    assert "develop" in base_branches
    assert "!backend/data/library_seed/word_bank.jsonl" in cfg["reviews"]["path_filters"]


def test_cron_vps_sync_and_secret_guards() -> None:
    deploy_wf = _load_yaml(DEPLOY_VPS_YML)
    verify_job_name = deploy_wf["jobs"]["verify"]["name"]
    verify_steps = deploy_wf["jobs"]["verify"]["steps"]
    assert any("ruff check backend/" in s.get("run", "") for s in verify_steps)
    assert any("npm test" in s.get("run", "") for s in verify_steps)
    assert deploy_wf["concurrency"]["group"] == "deploy-vps-main"
    assert deploy_wf["concurrency"]["cancel-in-progress"] is False

    deploy_steps = deploy_wf["jobs"]["deploy"]["steps"]
    check_step = next(s for s in deploy_steps if s.get("id") == "check_secrets")
    assert "secrets.VPS_HOST" in check_step["env"]["SSH_READY"]
    ssh_step = next(s for s in deploy_steps if s.get("name") == "Deploy via SSH")
    assert ssh_step["if"] == "steps.check_secrets.outputs.configured == 'true'"
    assert ssh_step["with"].get("script_stop") is True

    cron_wf = _load_yaml(CRON_VPS_SYNC_YML)
    triggers = cron_wf.get("on") or cron_wf.get(True)
    assert isinstance(triggers, dict)
    assert triggers["schedule"][0]["cron"] == "*/30 * * * *"
    assert cron_wf["concurrency"]["group"] == deploy_wf["concurrency"]["group"]
    assert cron_wf["concurrency"]["cancel-in-progress"] is False
    assert cron_wf["jobs"]["cron-sync"]["if"] == "github.ref == 'refs/heads/main'"
    cron_ssh = next(s for s in cron_wf["jobs"]["cron-sync"]["steps"] if s.get("name") == "Sync Verified Main to VPS via SSH")
    assert cron_ssh["with"].get("script_stop") is True

    # Cross-file check-run name lock
    assert verify_job_name in VPS_AUTO_DEPLOY_SH.read_text(encoding="utf-8")
    assert verify_job_name in CRON_VPS_SYNC_YML.read_text(encoding="utf-8")


def test_vps_auto_deploy_ci_gating_and_rollback(tmp_path: Path) -> None:
    remote = tmp_path / "remote.git"
    work = tmp_path / "work"
    vps_app = tmp_path / "vps_app"
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()

    subprocess.run(["git", "init", "--bare", str(remote)], check=True, capture_output=True)
    subprocess.run(["git", "clone", str(remote), str(work)], check=True, capture_output=True)
    subprocess.run(["git", "-C", str(work), "config", "user.email", "ci@test.local"], check=True)
    subprocess.run(["git", "-C", str(work), "config", "user.name", "CI"], check=True)
    subprocess.run(["git", "-C", str(work), "checkout", "-b", "main"], check=True, capture_output=True)

    (work / "frontend").mkdir()
    (work / "frontend" / "package.json").write_text('{"name":"test"}\n', encoding="utf-8")
    (work / "version.txt").write_text("v1\n", encoding="utf-8")
    subprocess.run(["git", "-C", str(work), "add", "."], check=True)
    subprocess.run(["git", "-C", str(work), "commit", "-m", "v1"], check=True, capture_output=True)
    sha_a = subprocess.check_output(["git", "-C", str(work), "rev-parse", "HEAD"], text=True).strip()
    subprocess.run(["git", "-C", str(work), "push", "-u", "origin", "main"], check=True, capture_output=True)

    subprocess.run(["git", "clone", "--branch", "main", str(remote), str(vps_app)], check=True, capture_output=True)

    ci_response_file = tmp_path / "ci_response.json"
    health_mode_file = tmp_path / "health_mode.txt"
    restart_log = tmp_path / "systemctl.log"
    npm_log = tmp_path / "npm.log"

    _write_exec(
        bin_dir / "curl",
        f"""#!/usr/bin/env bash
if [[ "$*" == *"/check-runs"* ]]; then
  cat "{ci_response_file}"
  exit 0
fi
mode="$(cat "{health_mode_file}")"
if [ "$mode" = "ok" ]; then
  echo '{{"status":"healthy"}}'
  exit 0
fi
exit 22
""",
    )
    npm_fail_flag = tmp_path / "npm_fail.flag"
    _write_exec(
        bin_dir / "npm",
        f"""#!/usr/bin/env bash
echo "npm $*" >> "{npm_log}"
if [ -f "{npm_fail_flag}" ] && [ "$1" = "ci" ]; then
  exit 23
fi
if [[ "$*" == *"run build"* ]]; then
  rm -rf "{vps_app}/frontend/dist"
  mkdir -p "{vps_app}/frontend/dist"
  ver="$(cat "{vps_app}/version.txt")"
  echo "console.log('$ver');" > "{vps_app}/frontend/dist/app-$ver.js"
fi
exit 0
""",
    )
    _write_exec(
        bin_dir / "systemctl",
        f'#!/usr/bin/env bash\necho "systemctl $*" >> "{restart_log}"\nexit 0\n',
    )

    def _run_worker() -> subprocess.CompletedProcess[str]:
        env = os.environ.copy()
        env["PATH"] = f"{bin_dir}:{env['PATH']}"
        env.update(
            {
                "APP_DIR": str(vps_app),
                "BRANCH": "main",
                "CURL_BIN": str(bin_dir / "curl"),
                "NPM_BIN": str(bin_dir / "npm"),
                "SYSTEMCTL": str(bin_dir / "systemctl"),
                "VENV_PIP": str(tmp_path / "no-pip"),
                "HEALTH_RETRIES": "2",
                "HEALTH_SLEEP_SEC": "0",
                "LOCK_FILE": str(tmp_path / "deploy.lock"),
            }
        )
        return subprocess.run(["bash", str(VPS_AUTO_DEPLOY_SH)], env=env, capture_output=True, text=True, check=False)

    # Case 0: No-op when HEAD == origin/main AND deployed marker matches -> zero build, zero restart
    (vps_app / ".git" / "quizfast-deployed-sha").write_text(f"{sha_a}\n", encoding="utf-8")
    health_mode_file.write_text("ok", encoding="utf-8")
    res0 = _run_worker()
    assert res0.returncode == 0
    assert not npm_log.exists()
    assert not restart_log.exists()

    # Push sha_b to origin/main
    (work / "version.txt").write_text("v2\n", encoding="utf-8")
    subprocess.run(["git", "-C", str(work), "add", "version.txt"], check=True)
    subprocess.run(["git", "-C", str(work), "commit", "-m", "v2"], check=True, capture_output=True)
    sha_b = subprocess.check_output(["git", "-C", str(work), "rev-parse", "HEAD"], text=True).strip()
    subprocess.run(["git", "-C", str(work), "push", "origin", "main"], check=True, capture_output=True)

    # Case 0b: Empty check_runs or non-main Scan check only (fail-closed) -> stays on sha_a
    ci_response_file.write_text(
        json.dumps({"check_runs": [{"name": "Scan Backend, Frontend & Static Analysis", "status": "completed", "conclusion": "success"}]}),
        encoding="utf-8",
    )
    res0b = _run_worker()
    assert res0b.returncode == 0
    assert subprocess.check_output(["git", "-C", str(vps_app), "rev-parse", "HEAD"], text=True).strip() == sha_a
    assert not npm_log.exists()
    assert not restart_log.exists()

    # Case 1: CI in_progress -> stays on sha_a, no restart
    ci_response_file.write_text(
        json.dumps({"check_runs": [{"name": "Pre-Deploy Build & Test", "status": "in_progress", "conclusion": None}]}),
        encoding="utf-8",
    )
    res1 = _run_worker()
    assert res1.returncode == 0
    assert subprocess.check_output(["git", "-C", str(vps_app), "rev-parse", "HEAD"], text=True).strip() == sha_a
    assert not restart_log.exists()

    # Case 2: CI failure -> stays on sha_a, no restart
    ci_response_file.write_text(
        json.dumps({"check_runs": [{"name": "Pre-Deploy Build & Test", "status": "completed", "conclusion": "failure"}]}),
        encoding="utf-8",
    )
    res2 = _run_worker()
    assert res2.returncode == 0
    assert subprocess.check_output(["git", "-C", str(vps_app), "rev-parse", "HEAD"], text=True).strip() == sha_a
    assert not restart_log.exists()

    # Case 2b: npm ci exits 23 inside run_build_and_restart -> aborts BEFORE restart, rolls back to sha_a
    ci_response_file.write_text(
        json.dumps(
            {
                "check_runs": [
                    {"name": "Pre-Deploy Build & Test", "status": "completed", "conclusion": "success"},
                    {"name": "SSH Deploy to VPS (quizfast 1)", "status": "completed", "conclusion": "failure"},
                ]
            }
        ),
        encoding="utf-8",
    )
    npm_fail_flag.write_text("1", encoding="utf-8")
    res2b = _run_worker()
    assert res2b.returncode == 1
    assert subprocess.check_output(["git", "-C", str(vps_app), "rev-parse", "HEAD"], text=True).strip() == sha_a
    assert not restart_log.exists()
    npm_fail_flag.unlink()

    # Case 3: Pre-Deploy Build & Test success (even if SSH Deploy check failed) -> deploys sha_b + writes marker
    res3 = _run_worker()
    assert res3.returncode == 0, res3.stderr
    assert subprocess.check_output(["git", "-C", str(vps_app), "rev-parse", "HEAD"], text=True).strip() == sha_b
    assert (vps_app / ".git" / "quizfast-deployed-sha").read_text(encoding="utf-8").strip() == sha_b
    assert (vps_app / "frontend" / "dist" / "app-v2.js.gz").exists()
    assert len(restart_log.read_text(encoding="utf-8").splitlines()) == 1

    # Case 3b: HEAD == sha_b but missing deployed marker (interrupted previous deploy) -> recovers & deploys
    (vps_app / ".git" / "quizfast-deployed-sha").unlink()
    res3b = _run_worker()
    assert res3b.returncode == 0, res3b.stderr
    assert (vps_app / ".git" / "quizfast-deployed-sha").read_text(encoding="utf-8").strip() == sha_b
    assert len(restart_log.read_text(encoding="utf-8").splitlines()) == 2

    # Case 4: CI success on sha_c + unhealthy /api/health -> rolls back git, dist, .gz, and restarts service
    (work / "version.txt").write_text("v3\n", encoding="utf-8")
    subprocess.run(["git", "-C", str(work), "add", "version.txt"], check=True)
    subprocess.run(["git", "-C", str(work), "commit", "-m", "v3"], check=True, capture_output=True)
    sha_c = subprocess.check_output(["git", "-C", str(work), "rev-parse", "HEAD"], text=True).strip()
    subprocess.run(["git", "-C", str(work), "push", "origin", "main"], check=True, capture_output=True)
    health_mode_file.write_text("fail", encoding="utf-8")

    res4 = _run_worker()
    assert res4.returncode == 1
    assert subprocess.check_output(["git", "-C", str(vps_app), "rev-parse", "HEAD"], text=True).strip() == sha_b
    assert subprocess.check_output(["git", "-C", str(vps_app), "symbolic-ref", "--short", "HEAD"], text=True).strip() == "main"
    assert (vps_app / "frontend" / "dist" / "app-v2.js.gz").exists()
    assert not (vps_app / "frontend" / "dist" / "app-v3.js.gz").exists()
    assert len(restart_log.read_text(encoding="utf-8").splitlines()) == 4

    # Case 5: Subsequent tick once health recovers -> cleanly re-deploys sha_c without detached HEAD
    health_mode_file.write_text("ok", encoding="utf-8")
    res5 = _run_worker()
    assert res5.returncode == 0, res5.stderr
    assert subprocess.check_output(["git", "-C", str(vps_app), "rev-parse", "HEAD"], text=True).strip() == sha_c
    assert subprocess.check_output(["git", "-C", str(vps_app), "symbolic-ref", "--short", "HEAD"], text=True).strip() == "main"
    assert (vps_app / "frontend" / "dist" / "app-v3.js.gz").exists()


def test_install_vps_cron_script(tmp_path: Path) -> None:
    cron_file = tmp_path / "cron.d" / "quizfast-auto-deploy"
    env = os.environ.copy()
    env.update(
        {
            "APP_DIR": str(REPO_ROOT),
            "CRON_FILE": str(cron_file),
            "CRON_USER": "root",
            "LOG_FILE": str(tmp_path / "deploy.log"),
        }
    )
    # Verify default schedule (*/5 * * * *) without passing CRON_SCHEDULE
    res_install = subprocess.run(
        ["bash", str(INSTALL_VPS_CRON_SH), "--no-run-now"],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res_install.returncode == 0, res_install.stderr
    assert cron_file.exists()
    mode = stat.S_IMODE(cron_file.stat().st_mode)
    assert mode == 0o644
    content = cron_file.read_text(encoding="utf-8")
    assert "*/5 * * * * root" in content
    assert "vps-auto-deploy.sh" in content

    res_verify = subprocess.run(
        ["bash", str(INSTALL_VPS_CRON_SH), "--verify"],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res_verify.returncode == 0, res_verify.stderr

    # Negative verify check: missing cron file must exit non-zero
    cron_file.unlink()
    res_verify_missing = subprocess.run(
        ["bash", str(INSTALL_VPS_CRON_SH), "--verify"],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res_verify_missing.returncode != 0
