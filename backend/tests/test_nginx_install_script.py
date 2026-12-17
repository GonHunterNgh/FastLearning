import os
import shutil
import stat
import subprocess
import tempfile
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
SCRIPT_PATH = REPO_ROOT / "deploy" / "install-nginx-vps.sh"


def make_executable(path: Path):
    path.chmod(path.stat().st_mode | stat.S_IEXEC)


@pytest.fixture
def fake_nginx_env():
    temp_dir = Path(tempfile.mkdtemp(prefix="quizfast_nginx_test_"))
    sites_available = temp_dir / "sites-available"
    sites_enabled = temp_dir / "sites-enabled"
    snippets_dir = temp_dir / "snippets"
    confd_dir = temp_dir / "conf.d"
    bin_dir = temp_dir / "bin"
    cache_dir = temp_dir / "cache" / "audio"

    sites_available.mkdir(parents=True)
    sites_enabled.mkdir(parents=True)
    snippets_dir.mkdir(parents=True)
    confd_dir.mkdir(parents=True)
    bin_dir.mkdir(parents=True)
    cache_dir.mkdir(parents=True)

    # Fake successful nginx binary
    fake_nginx = bin_dir / "nginx"
    fake_nginx.write_text("#!/bin/sh\nexit 0\n")
    make_executable(fake_nginx)

    # Fake successful systemctl binary
    fake_systemctl = bin_dir / "systemctl"
    fake_systemctl.write_text("#!/bin/sh\nexit 0\n")
    make_executable(fake_systemctl)

    conf_dest = sites_available / "quizfast"
    cert_dir = temp_dir / "letsencrypt" / "live" / "quizfast.nntz.tech"
    cert_dir.mkdir(parents=True)
    fullchain = cert_dir / "fullchain.pem"
    privkey = cert_dir / "privkey.pem"
    fullchain.write_text("DUMMY_CERT")
    privkey.write_text("DUMMY_KEY")

    env = os.environ.copy()
    env["NGINX_CONF_DEST"] = str(conf_dest)
    env["NGINX_SITES_ENABLED"] = str(sites_enabled)
    env["NGINX_SNIPPETS_DIR"] = str(snippets_dir)
    env["NGINX_CONFD_DIR"] = str(confd_dir)
    env["NGINX_BIN"] = str(fake_nginx)
    env["SYSTEMCTL"] = str(fake_systemctl)
    env["SSL_CERT_PATH"] = str(fullchain)
    env["SSL_KEY_PATH"] = str(privkey)

    yield {
        "temp_dir": temp_dir,
        "conf_dest": conf_dest,
        "sites_enabled": sites_enabled,
        "snippets_dir": snippets_dir,
        "bin_dir": bin_dir,
        "fake_nginx": fake_nginx,
        "fake_systemctl": fake_systemctl,
        "fullchain": fullchain,
        "env": env,
    }

    shutil.rmtree(temp_dir, ignore_errors=True)


def test_script_syntax_valid():
    res = subprocess.run(["bash", "-n", str(SCRIPT_PATH)], capture_output=True, text=True)
    assert res.returncode == 0, f"Bash syntax check failed: {res.stderr}"


def test_happy_path_install(fake_nginx_env):
    env = fake_nginx_env["env"]
    conf_dest = fake_nginx_env["conf_dest"]
    sites_enabled = fake_nginx_env["sites_enabled"]
    snippets_dir = fake_nginx_env["snippets_dir"]

    # Pre-create sites-enabled/default
    default_site = sites_enabled / "default"
    default_site.write_text("default site")

    res = subprocess.run(["bash", str(SCRIPT_PATH)], env=env, capture_output=True, text=True)
    assert res.returncode == 0, f"Script failed: {res.stderr}\nOutput: {res.stdout}"

    # Destination config created
    assert conf_dest.is_file(), "Destination config was not created"
    content = conf_dest.read_text(encoding="utf-8")
    assert "/var/www/FastLearning/cache/audio/" not in content
    assert "listen 443 ssl" in content or "ssl_certificate" in content

    # Symlink created
    symlink = sites_enabled / "quizfast"
    assert symlink.is_symlink() or symlink.is_file()

    # sites-enabled/default removed
    assert not default_site.exists()

    # Snippets copied
    assert (snippets_dir / "cloudflare-real-ip.conf").is_file()
    assert (snippets_dir / "websocket-map.conf").is_file()


def test_backup_created_when_destination_preexists(fake_nginx_env):
    env = fake_nginx_env["env"]
    conf_dest = fake_nginx_env["conf_dest"]
    conf_dest.write_text("PREEXISTING_HTTPS_CONFIG_WITH_CERTBOT")

    res = subprocess.run(["bash", str(SCRIPT_PATH)], env=env, capture_output=True, text=True)
    assert res.returncode == 0

    backups = list(conf_dest.parent.glob("quizfast.bak.*"))
    assert len(backups) >= 1
    assert backups[0].read_text() == "PREEXISTING_HTTPS_CONFIG_WITH_CERTBOT"


def test_rollback_on_nginx_test_failure(fake_nginx_env):
    env = fake_nginx_env["env"]
    conf_dest = fake_nginx_env["conf_dest"]
    sites_enabled = fake_nginx_env["sites_enabled"]
    conf_dest.write_text("ORIGINAL_SAFE_CONFIG")

    # Pre-create default site
    default_site = sites_enabled / "default"
    default_site.write_text("ORIGINAL_DEFAULT_SITE")

    # Make nginx -t fail
    fake_nginx = fake_nginx_env["fake_nginx"]
    fake_nginx.write_text("#!/bin/sh\necho 'syntax error' >&2\nexit 1\n")
    make_executable(fake_nginx)

    res = subprocess.run(["bash", str(SCRIPT_PATH)], env=env, capture_output=True, text=True)
    assert res.returncode != 0, "Script must exit with non-zero code when nginx -t fails"

    # Destination must be rolled back to original content
    assert conf_dest.read_text() == "ORIGINAL_SAFE_CONFIG"
    # Default site must be restored upon rollback
    assert default_site.exists()
    assert default_site.read_text() == "ORIGINAL_DEFAULT_SITE"


def test_rollback_on_fresh_install_cleans_destination_and_symlink(fake_nginx_env):
    env = fake_nginx_env["env"]
    conf_dest = fake_nginx_env["conf_dest"]
    sites_enabled = fake_nginx_env["sites_enabled"]

    # Destination does not pre-exist
    if conf_dest.exists():
        conf_dest.unlink()

    # Make nginx -t fail
    fake_nginx = fake_nginx_env["fake_nginx"]
    fake_nginx.write_text("#!/bin/sh\necho 'syntax error' >&2\nexit 1\n")
    make_executable(fake_nginx)

    res = subprocess.run(["bash", str(SCRIPT_PATH)], env=env, capture_output=True, text=True)
    assert res.returncode != 0

    # Because it was a fresh install, rollback must NOT leave a broken config or broken symlink
    assert not conf_dest.exists()
    assert not (sites_enabled / "quizfast").exists()


def test_idempotent_execution(fake_nginx_env):
    env = fake_nginx_env["env"]
    res1 = subprocess.run(["bash", str(SCRIPT_PATH)], env=env, capture_output=True, text=True)
    assert res1.returncode == 0

    res2 = subprocess.run(["bash", str(SCRIPT_PATH)], env=env, capture_output=True, text=True)
    assert res2.returncode == 0


def test_verify_flag_passes_after_install_and_catches_regressions(fake_nginx_env):
    env = fake_nginx_env["env"]
    conf_dest = fake_nginx_env["conf_dest"]
    snippets_dir = fake_nginx_env["snippets_dir"]
    fake_nginx = fake_nginx_env["fake_nginx"]

    res_install = subprocess.run(["bash", str(SCRIPT_PATH)], env=env, capture_output=True, text=True)
    assert res_install.returncode == 0

    res_ok = subprocess.run(["bash", str(SCRIPT_PATH), "--verify"], env=env, capture_output=True, text=True)
    assert res_ok.returncode == 0, f"--verify should pass after install: {res_ok.stderr}\n{res_ok.stdout}"

    # 1. Missing CF-Connecting-IP strip fails --verify
    original_conf = conf_dest.read_text(encoding="utf-8")
    conf_dest.write_text(original_conf.replace('proxy_set_header CF-Connecting-IP "";', '# stripped'), encoding="utf-8")
    res_no_cf = subprocess.run(["bash", str(SCRIPT_PATH), "--verify"], env=env, capture_output=True, text=True)
    assert res_no_cf.returncode != 0
    conf_dest.write_text(original_conf, encoding="utf-8")

    # 2. Missing included cloudflare-real-ip.conf file fails --verify
    cf_snippet = snippets_dir / "cloudflare-real-ip.conf"
    cf_backup = cf_snippet.read_text(encoding="utf-8")
    cf_snippet.unlink()
    res_no_snippet = subprocess.run(["bash", str(SCRIPT_PATH), "--verify"], env=env, capture_output=True, text=True)
    assert res_no_snippet.returncode != 0
    cf_snippet.write_text(cf_backup, encoding="utf-8")

    # 3. Failing nginx -t fails --verify
    fake_nginx.write_text("#!/bin/sh\necho 'invalid nginx syntax' >&2\nexit 1\n")
    make_executable(fake_nginx)
    res_bad_nginx = subprocess.run(["bash", str(SCRIPT_PATH), "--verify"], env=env, capture_output=True, text=True)
    assert res_bad_nginx.returncode != 0


def test_default_target_is_quizfast_nntz_and_verify_catches_duplicate_server_name(fake_nginx_env):
    """Script must default to quizfast-nntz (not sslip quizfast) and --verify must fail on duplicate server_name."""
    script_text = SCRIPT_PATH.read_text(encoding="utf-8")
    assert "/etc/nginx/sites-available/quizfast-nntz" in script_text

    env = fake_nginx_env["env"]
    sites_enabled = fake_nginx_env["sites_enabled"]
    res_install = subprocess.run(["bash", str(SCRIPT_PATH)], env=env, capture_output=True, text=True)
    assert res_install.returncode == 0

    # Simulate another active vhost declaring the same server_name quizfast.nntz.tech
    other_vhost = sites_enabled / "quizfast-nntz"
    other_vhost.write_text("server {\n    listen 443 ssl;\n    server_name quizfast.nntz.tech;\n}\n", encoding="utf-8")
    res_dup = subprocess.run(["bash", str(SCRIPT_PATH), "--verify"], env=env, capture_output=True, text=True)
    assert res_dup.returncode != 0, "--verify must fail when another enabled vhost shares server_name quizfast.nntz.tech"
    other_vhost.unlink()

    # Simulate nginx -t exiting 0 with 'conflicting server name' warning
    fake_nginx = fake_nginx_env["fake_nginx"]
    fake_nginx.write_text("#!/bin/sh\necho 'nginx: [warn] conflicting server name \"quizfast.nntz.tech\" on 0.0.0.0:443, ignored' >&2\nexit 0\n")
    make_executable(fake_nginx)
    res_warn = subprocess.run(["bash", str(SCRIPT_PATH), "--verify"], env=env, capture_output=True, text=True)
    assert res_warn.returncode != 0, "--verify must fail on nginx -t conflicting server name warning"
