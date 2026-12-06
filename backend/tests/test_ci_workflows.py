import os
import stat
import subprocess
from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
AUTO_SCAN_YML = REPO_ROOT / ".github" / "workflows" / "auto-bug-scan.yml"
DEPLOY_VPS_YML = REPO_ROOT / ".github" / "workflows" / "deploy-vps.yml"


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
