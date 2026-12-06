#!/usr/bin/env python3
"""
Hermes QA Tester Bridge for Antigravity & OpenCode
- Uses Hermes CLI (default: xingchi / gpt-6.1-sol with --reasoning max)
- Audits Git Diffs, target files, acceptance criteria, and edge-cases
- Outputs structured markdown report to reports/hermes_tester_log.md
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime

HERMES_BIN = shutil.which("hermes") or os.path.expanduser("~/.local/bin/hermes")
DEFAULT_PROVIDER = os.environ.get("HERMES_TESTER_PROVIDER", "xingchi")
DEFAULT_MODEL = os.environ.get("HERMES_TESTER_MODEL", "gpt-6.1-sol")
DEFAULT_REASONING = os.environ.get("HERMES_TESTER_REASONING", "max")
FALLBACK_TARGETS = [
    ("nous", "upstage/solar-mini4:free"),
    ("nous", "poolside/laguna-s-2.1:free"),
    ("nous", "stepfun/step-3.7-flash:free"),
]


def _clean_hermes_output(text: str) -> str:
    return re.sub(r"\n+session_id:\s*\S+\s*$", "", text.strip()).strip()


def run_hermes_cli(
    prompt: str,
    model: str = DEFAULT_MODEL,
    provider: str = DEFAULT_PROVIDER,
    reasoning: str = DEFAULT_REASONING,
    timeout: int = 240,
) -> tuple:
    # 1. Primary path: Hermes CLI (`hermes chat -Q --oneshot`) with xingchi/gpt-6.1-sol (thinking max)
    if os.path.exists(HERMES_BIN):
        targets_to_try = [(provider, model)]
        for fb in FALLBACK_TARGETS:
            if fb not in targets_to_try:
                targets_to_try.append(fb)

        for target_provider, target_model in targets_to_try:
            cmd = [
                HERMES_BIN,
                "chat",
                "--provider",
                target_provider,
                "-m",
                target_model,
                "--reasoning",
                reasoning,
                "-t",
                "",
                "--max-turns",
                "2",
                "-Q",
                "--oneshot",
                "-q",
                prompt,
            ]
            try:
                res = subprocess.run(
                    cmd,
                    stdin=subprocess.DEVNULL,
                    capture_output=True,
                    text=True,
                    timeout=timeout,
                )
                output = _clean_hermes_output(res.stdout)
                if output and res.returncode in (0, 1):
                    err_indicators = [
                        "Error from provider:",
                        "APIError:",
                        "RateLimitError:",
                        "Fair-share limit reached",
                        "AuthenticationError:",
                        "Hermes couldn't confirm how this turn ended",
                        "Primary auth failed",
                    ]
                    if not any(err in output for err in err_indicators):
                        return output, f"{target_provider}/{target_model} (reasoning={reasoning})"
                if res.stderr and not output:
                    output = res.stderr.strip()
            except subprocess.TimeoutExpired:
                continue
            except Exception:
                continue

    # 2. Fallback path: Local LM Studio (Mellum 2.1 Thinking) if Hermes CLI is unavailable
    try:
        import urllib.request
        req_data = json.dumps({
            "model": "mellum2.1-12b-a2.5b-thinking-mlx",
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.1,
            "max_tokens": 5000
        }).encode("utf-8")
        req = urllib.request.Request("http://127.0.0.1:1234/v1/chat/completions", data=req_data, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            msg = data["choices"][0]["message"]
            content = (msg.get("content") or "").strip()
            reasoning = (msg.get("reasoning_content") or "").strip()
            res_text = (content + "\n\n" + reasoning).strip() if content and reasoning else (content or reasoning)
            if res_text and len(res_text) > 20:
                return res_text, "local/mellum2.1-thinking-mlx"
    except Exception:
        pass

    return "[Error]: All Hermes tester models in fallback chain failed", "none"

def run_test_audit(
    target_files: list | None = None,
    test_command: str | None = None,
    git_diff: str | None = None,
    acceptance_criteria: str | None = None,
    log_file: str = "reports/hermes_tester_log.md"
) -> dict:
    target_files = target_files or []
    
    # 1. Gather Git Diff with -U1 for compact token usage
    diff_text = git_diff or ""
    if not diff_text:
        try:
            target_args = ["--"] + target_files if target_files else []
            diff_res = subprocess.run(["git", "diff", "-U1", "HEAD"] + target_args, capture_output=True, text=True, timeout=10)
            diff_text = diff_res.stdout
            if not diff_text.strip():
                diff_res2 = subprocess.run(["git", "diff", "-U1", "HEAD~1"] + target_args, capture_output=True, text=True, timeout=10)
                diff_text = diff_res2.stdout
        except Exception:
            diff_text = ""

    # 2. Construct QA Prompt
    prompt_parts = [
        "You are an expert QA Red-Team Tester & Code Reviewer (Hermes Tester).",
        "Analyze the following changes, verify logic edge-cases, and confirm test completeness."
    ]
    if acceptance_criteria:
        prompt_parts.append(f"\n### [ACCEPTANCE CRITERIA]:\n{acceptance_criteria}")
    if diff_text.strip():
        prompt_parts.append(f"\n### [GIT DIFF]:\n```diff\n{diff_text[:20000]}\n```")
    if test_command:
        prompt_parts.append(f"\n### [TEST COMMAND & OUTPUT]:\n{test_command}")

    prompt_parts.append(
        "\nDeliver your QA & Edge-Case evaluation directly:\n"
        "- Hunt aggressively for boundary/edge cases, null/empty/unicode inputs, race conditions, stale state, and regression risks.\n"
        "- Flag any missing unit/integration tests for changed paths.\n"
        "- Conclude with your explicit verdict line: 'STATUS: PASSED' or 'STATUS: FAILED' followed by concise, actionable findings."
    )

    full_prompt = "\n".join(prompt_parts)
    review_output, model_used = run_hermes_cli(full_prompt)

    status = "PASSED" if "STATUS: PASSED" in review_output else ("FAILED" if "STATUS: FAILED" in review_output else ("VETO" if "STATUS: VETO" in review_output else "REVIEWED"))

    # Write log file
    os.makedirs(os.path.dirname(log_file) if os.path.dirname(log_file) else ".", exist_ok=True)
    report_content = f"""# 🛡️ Hermes QA Tester Audit Log

- **Thời gian**: `{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}`
- **Model**: `{model_used}`
- **Status**: `{status}`
- **Test Command**: `{test_command or 'N/A'}`

---

## 🧠 Phản biện & Đánh giá từ Hermes Tester

{review_output}
"""
    try:
        with open(log_file, "w", encoding="utf-8") as f:
            f.write(report_content)
    except Exception as e:
        print(f"Warning: could not write {log_file}: {e}", file=sys.stderr)

    return {
        "status": status,
        "model": model_used,
        "review": review_output,
        "log_file": log_file
    }

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Hermes QA Tester CLI")
    parser.add_argument("--files", nargs="*", default=[], help="Target files touched")
    parser.add_argument("--test-cmd", default="", help="Executed test command")
    parser.add_argument("--criteria", default="", help="Acceptance criteria")
    parser.add_argument("--log-file", default="reports/hermes_tester_log.md", help="Path to output markdown log")
    args = parser.parse_args()

    result = run_test_audit(
        target_files=args.files,
        test_command=args.test_cmd,
        acceptance_criteria=args.criteria,
        log_file=args.log_file
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
