# Kế hoạch nâng cấp Skill + Agent Squad cho QuizFast

> Ngày lập: 2026-10-19 · Trạng thái: ĐÃ CÀI TOÀN CỤC (OpenCode + Antigravity)
> Nguồn khảo sát: `affaan-m/ECC` (MIT, 311 skills / 71 agents) và `anthropics/claude-plugins-official` (marketplace plugin Claude Code).
> Mục tiêu: biến pipeline 4 trụ cột hiện tại thành quy trình tự động nhiều agent, có gate và bằng chứng, không phá hệ skill đang chạy.

---

## 0. TL;DR

1. **Không cài ECC full.** Copy **13 skill P0/P1** + **13 agent lõi** + **48 agent coding bổ sung** từ ECC (tổng **61 agent**), đúng với stack FastAPI + React + Kokoro/Azure + Playwright và dùng được cho repo khác.
2. Trước nâng cấp: **80 skill toàn cục nhưng 0 custom agent** trong OpenCode → mọi việc nặng dồn vào `general`, context phình và review không độc lập.
3. Dựng **1 orchestrator primary + 12 subagent** theo 3 vòng: Build / Review / Meta.
4. Quy trình 7 pha có **2 human gate** (duyệt plan, duyệt commit) + **cổng confidence ≥ 80** + **2 reviewer độc lập** cho thay đổi rủi ro cao.
5. Học từ Claude plugins: **5 reviewer song song + chấm điểm confidence**, **reviewer tách theo mối quan tâm**, **Ralph loop**, **hookify rule dạng markdown**, **hook chặn edit đầu tiên (GateGuard)**.

---

## 1. Hiện trạng đo được

| Hạng mục | Hiện có | Thiếu / Hệ quả |
|---|---|---|
| Skill toàn cục | **90** (`~/.config/opencode/skills`) + **82** (`~/.gemini/config/skills`) | Đã bổ sung 13 skill theo stack: FastAPI, pytest, React testing, E2E, security, error handling |
| Custom agent | **61** OpenCode + **61** Antigravity | 13 lõi + 48 ECC; `general` không còn làm tất cả |
| Primary agent | `build`, `plan` mặc định | Không có orchestrator biết điều phối squad |
| Pipeline | 4 trụ cột + Tri-Brain + blind review 8 module | Quy trình viết tay, chưa có state file / gate tự động |
| Tài liệu dự án | `AGENTS.md`, `MODULES.md`, `module.md`, `LESSONS.md` | Chưa có `REGRESSION.md`, chưa có work-item ledger |
| Model free | longcat / laguna / step / mellum | Chưa gán model theo vai trò agent |

**Điểm nghẽn chính:** `AGENTS.md` 34KB + `module.md` 52KB + `LESSONS.md` 61KB được nạp mỗi phiên; nếu không có agent chuyên trách, mọi thao tác đọc/ghi đều đốt context và dễ trượt scope.

---

## 2. Skill còn thiếu (chọn lọc, không lấy full 311)

### P0 — lấy ngay (7 skill)

| Skill | Vì sao dự án này cần | Ghi chú |
|---|---|---|
| `fastapi-patterns` | Backend là FastAPI: Pydantic v2, DI, async, auth, test httpx | Không trùng skill nào đang có |
| `python-testing` | 16+ file pytest, fixture/mock/parametrize | Bổ trợ `test-driven-development` |
| `react-testing` | Frontend React 18, hiện chỉ có node:test + Playwright | Cần test component/hook, MSW |
| `e2e-testing` | Playwright đã dùng; thiếu POM, flaky strategy, artifact | Bổ trợ `webapp-testing` |
| `security-review` | Auth JWT, BYOK key, SSRF Sheets, rate limit | Checklist bảo mật theo endpoint |
| `error-handling` | Fallback Kokoro→Azure dễ nuốt lỗi; cần typed error/retry/circuit breaker | Rất khớp §2.5, §2.23 |
| `module-regression` | Có 8 module; cần `REGRESSION.md` ghi consumer + lệnh acceptance từng module | Khớp trực tiếp `module.md` |

### P1 — lấy sau khi P0 ổn định (6 skill)

| Skill | Vì sao |
|---|---|
| `change-impact` | Phân tích blast radius trước khi sửa auth/cache/schema; so planned vs actual diff |
| `ai-regression-testing` | Cùng model viết và review → điểm mù hệ thống; cần test chống blind spot |
| `prompt-caching-strategy` | OpenCode Zen AI sinh định nghĩa/ví dụ; tối ưu cache để giảm chi phí |
| `react-performance` | Vuốt flashcard 440px, Kokoro worker, mobile Safari |
| `frontend-a11y` | Modal, form, bàn phím; hiện chưa có kiểm a11y |
| `browser-qa` | Smoke sau deploy: console error, CWV, 3 breakpoint, axe |

### P2 — chỉ lấy khi làm multi-agent thật (6 skill)

| Skill | Vì sao |
|---|---|
| `team-agent-orchestration` | Work item + owner + scope + Kanban + merge gate |
| `parallel-execution-optimizer` | Lane matrix, worktree isolation, batch read/check |
| `orch-pipeline` | Bộ khung phân loại task + 2 gate (plan/commit) |
| `santa-method` | 2 reviewer độc lập cùng rubric, escalate khi lệch |
| `gan-style-harness` | Generator–Evaluator cho UI/feature mơ hồ |
| `eval-harness` | Đo pass@k/pass^k cho agent, không đánh giá bằng cảm tính |

### Meta — quản trị chính hệ skill (3 skill)

| Skill | Vì sao |
|---|---|
| `skill-comply` | Đo xem agent có thật tuân `AGENTS.md`/skill không (34KB luật rất dễ bị bỏ qua) |
| `skill-stocktake` | Audit 80 skill: cái nào chết, cái nào trùng, cái nào sai |
| `agent-architecture-audit` | Soát thiết kế squad: vai trò trùng lặp, quyền quá rộng |

### Không lấy (trùng hoặc không hợp)

| ECC skill | Lý do bỏ |
|---|---|
| `verification-loop` | Trùng `verification-before-completion` đang có; chỉ lấy ý tưởng 6 pha |
| `continuous-learning-v2`, `unified-memory`, `knowledge-ops` | Trùng claude-mem + `lesson-recorder` + `LESSONS.md` |
| `codebase-onboarding`, `code-tour` | Đã có `.codegraph/` + `codegraph` skill |
| `content-hash-cache-pattern` | Dự án đã làm đúng: `md5(voice:rate:text)`, atomic write |
| `cost-tracking`, `context-budget` | Phụ thuộc metric của Claude Code; OpenCode không có log tương ứng |
| `token-card`, `token-budget-advisor` | Trùng `lean-response` |
| Toàn bộ Java/Kotlin/PHP/Ruby/Go/Rust/C++/Swift/Flutter... | Không dùng trong repo |

### Lệnh copy (chạy sau khi duyệt)

```bash
SRC=/var/folders/7j/w25ncpj15y5c9l2gwzl0553m0000gn/T/opencode/ECC/skills
DST=~/.config/opencode/skills
for s in fastapi-patterns python-testing react-testing e2e-testing security-review error-handling module-regression \
         change-impact ai-regression-testing prompt-caching-strategy react-performance frontend-a11y browser-qa; do
  cp -R "$SRC/$s" "$DST/"
done
```

> Giữ nguyên `metadata.origin` của ECC để truy vết. Ghi thêm 1 dòng vào `LESSONS.md` hoặc `docs/agents/` về nguồn skill.

---

## 3. Agent squad còn thiếu (12 agent)

Hiện `~/.config/opencode/agents/` chưa tồn tại. Đề xuất tạo theo thứ tự ưu tiên; mỗi agent là 1 file markdown.

### Vòng Build

| Agent | Mode | Model | Quyền | Nhiệm vụ |
|---|---|---|---|---|
| `orchestrator` | primary | `hermes/meituan/longcat-2.5-preview:free` | edit+bash allow, task allow có kiểm soát | Nhận task, phân loại size, tạo work item, gọi đúng subagent, giữ gate |
| `planner` | subagent | `hermes/poolside/laguna-s-2.1:free` | read/grep/glob, không edit | Plan từng bước + acceptance test, không code |
| `code-explorer` | subagent | `hermes/stepfun/step-3.7-flash:free` | read-only | Trace call path, importers, schema, blast radius (GateGuard facts) |
| `architect` | subagent | `hermes/poolside/laguna-s-2.1:free` | read-only | Thiết kế module/seam, ADR, trade-off |
| `tdd-guide` | subagent | `hermes/meituan/longcat-2.5-preview:free` | edit+bash | Viết test đỏ trước, tối thiểu hoá code xanh |
| `implementer` | subagent | `hermes/meituan/longcat-2.5-preview:free` | edit+bash | Thi công surgical diff theo plan |

### Vòng Review / Verify

| Agent | Mode | Model | Quyền | Nhiệm vụ |
|---|---|---|---|---|
| `code-reviewer` | subagent | `hermes/poolside/laguna-s-2.1:free` | read-only | Review tổng: đúng spec, scope drift, maintainability |
| `python-reviewer` | subagent | `hermes/poolside/laguna-s-2.1:free` | read-only | FastAPI/pytest/async/Pydantic |
| `react-reviewer` | subagent | `hermes/poolside/laguna-s-2.1:free` | read-only | Hook, render, mobile swipe, event propagation |
| `silent-failure-hunter` | subagent | `hermes/poolside/laguna-s-2.1:free` | read-only | Catch rỗng, fallback che lỗi, log thiếu |
| `security-reviewer` | subagent | `hermes/poolside/laguna-s-2.1:free` | read-only | JWT, BYOK, SSRF, rate limit, secrets |
| `pr-test-analyzer` | subagent | `hermes/stepfun/step-3.7-flash:free` | read-only | Test có thật bắt behavior thay đổi hay không |
| `e2e-runner` | subagent | `hermes/stepfun/step-3.7-flash:free` | edit+bash | Playwright, POM, flaky quarantine, artifact |

### Vòng Meta (chỉ bật sau khi squad ổn định)

| Agent | Mode | Model | Nhiệm vụ |
|---|---|---|---|
| `agent-evaluator` | subagent | `lmstudio/mellum2.1-12b-a2.5b-thinking-mlx` | Chấm 5 trục: accuracy, completeness, clarity, actionability, conciseness |
| `harness-optimizer` | subagent | `hermes/meituan/longcat-2.5-preview:free` | Soát prompt/tool/permission của squad, đề xuất sửa |
| `loop-operator` | subagent | `hermes/stepfun/step-3.7-flash:free` | Chạy loop có stop condition, phát hiện kẹt, kill |
| `doc-updater` | subagent | `hermes/stepfun/step-3.7-flash:free` | Đồng bộ `MODULES.md`, `ARCHITECTURE.md`, ADR |

### Mẫu frontmatter (OpenCode)

```md
---
description: Review Python/FastAPI changes for async safety, Pydantic v2, auth, and pytest quality. Read-only.
mode: subagent
model: hermes/poolside/laguna-s-2.1:free
temperature: 0.1
permission:
  edit: deny
  bash:
    "*": ask
    "git diff*": allow
    "git log*": allow
    "grep *": allow
  task: deny
---
You are the Python/FastAPI reviewer for QuizFast.
Scope: backend/** only. Read module.md module map before reviewing.
Report only issues with evidence: file:line + why it breaks behavior.
Skip style nits that ruff/pyright would catch.
Never edit files. End with PASS or FAIL and the exact test that should fail.
```

**Quy tắc quyền:**
- Reviewer: `edit: deny`, `task: deny`.
- Implementer: `edit: allow`, `bash: ask` cho `git push`, `rm`, `pip install`.
- Orchestrator: `task` chỉ cho phép đúng tên subagent trong squad, deny `*`.
- Không agent nào được push `main`; chỉ `develop` (theo §2.15).

---

## 4. Quy trình tự động 7 pha

```
User request
   │
   ▼
[0] INTAKE        orchestrator: classify size S/M/L, tạo .scratch/work/<id>.md
   │              ghi: goal, must-haves, non-goals, module, branch, gate
   ▼
[1] RESEARCH      code-explorer + codegraph: importers, schema, call path, blast radius
   │              output: FACTS.md (bắt buộc trước khi sửa — kiểu GateGuard)
   ▼
[2] PLAN          planner + architect: bước tuần tự, acceptance test từng bước
   │              ⛔ HUMAN GATE #1: duyệt plan
   ▼
[3] BUILD         tdd-guide (test đỏ) → implementer (code xanh) trong worktree riêng
   │              mỗi bước 1 commit nhỏ trên nhánh develop
   ▼
[4] REVIEW        chạy song song: code-reviewer + python/react-reviewer
   │              + silent-failure-hunter (+ security-reviewer nếu auth/audio/payment)
   │              mỗi issue chấm confidence 0-100; chỉ giữ >= 80
   ▼
[5] VERIFY        gate theo §2.18: A (1 file) / B (shared) / C (build/dep)
   │              e2e-runner chỉ khi diff chạm UI flow
   │              output: raw command + exit code + coverage
   ▼
[6] FRESH EYES    nếu rủi ro cao: santa-method 2 reviewer độc lập cùng rubric
   │              lệch verdict → escalate user; không tự "duyệt cho xong"
   ▼
[7] SHIP + LEARN  ⛔ HUMAN GATE #2: duyệt commit
                  commit-reviewer + lesson-recorder + doc-updater
                  cập nhật REGRESSION.md, LESSONS.md, ROADMAP.md
```

### Work item schema (`.scratch/work/<id>.md`)

```md
---
id: QF-2026-1019-01
state: backlog | ready | running | review | blocked | merged
owner: orchestrator
module: M4
branch: develop
worktree: .worktrees/qf-1019-01
scope_allow: [backend/services/tts_service.py, frontend/src/services/api.js]
scope_deny: [backend/auth.py, frontend/src/components/Flashcard.jsx]
gate: scoped-B
acceptance:
  - "pytest backend/tests/test_tts.py -q exits 0"
  - "prefetch key == playAudio key == SSML key"
evidence: []
---
```

### Chống loop chết

- Mỗi loop có `max_iterations` (mặc định 5) + `no_progress` detector (diff rỗng 2 vòng → dừng).
- `loop-operator` chỉ can thiệp khi: không output > 120s, lặp cùng lỗi 2 lần, hoặc vượt cost cap.
- Không bật loop tự động cho: auth, migration, xoá dữ liệu, push `main`.

---

## 5. Cấu trúc file đề xuất

```
~/.config/opencode/
├── agents/                     # 61 file agent (global)
│   ├── orchestrator.md
│   ├── planner.md
│   ├── code-explorer.md
│   ├── architect.md
│   ├── tdd-guide.md
│   ├── implementer.md
│   ├── code-reviewer.md
│   ├── python-reviewer.md
│   ├── react-reviewer.md
│   ├── silent-failure-hunter.md
│   ├── security-reviewer.md
│   ├── pr-test-analyzer.md
│   └── e2e-runner.md
├── skills/                     # +13 skill copy từ ECC
└── commands/
    └── squad.md                # /squad <task> gọi orchestrator

<repo>/
├── .opencode/
│   ├── skills/                 # skill riêng dự án (nếu cần)
│   └── plugins/
│       ├── gate-facts.ts       # chặn edit đầu tiên, buộc nêu facts
│       └── session-idle.ts     # nhắc verify + cập nhật work item
├── .scratch/work/              # work item ledger
├── reports/                    # review-<date>.md
├── REGRESSION.md               # module → consumer → acceptance command
└── docs/agents/multi-agent-squad-plan.md
```

> Đã cài thực tế: OpenCode `~/.config/opencode/{agents,skills}`; Antigravity `~/.gemini/config/{agents,skills}`. Antigravity nhận cả `<name>.md` và `<name>/agent.md`. Đồng bộ 2 harness bằng `python3 ~/.config/opencode/scripts/sync-squad-global.py`.

---

## 6. Lộ trình 3 sprint

| Sprint | Việc | Tiêu chí xong |
|---|---|---|
| S1 (1-2 ngày) | Copy 7 skill P0; tạo `python-reviewer`, `react-reviewer`, `silent-failure-hunter`, `pr-test-analyzer` | Chạy 1 vòng review trên diff thật, ra PASS/FAIL có file:line |
| S2 (3-5 ngày) | Thêm `orchestrator`, `planner`, `code-explorer`, `tdd-guide`, `implementer`; tạo work item schema + `REGRESSION.md` | 1 feature nhỏ đi hết 7 pha, 2 human gate hoạt động |
| S3 (1 tuần) | Thêm `security-reviewer`, `e2e-runner`, `agent-evaluator`, `loop-operator`; plugin gate-facts; confidence scoring | 3 task liên tiếp không lọt lỗi silent-failure; loop dừng đúng khi kẹt |

**Không làm ngay:** 71 agent, hooks runtime ECC, AgentShield, memory MCP thay claude-mem.

---

## 7. Học được gì từ `claude-plugins-official`

| # | Pattern | Cách áp dụng cho QuizFast |
|---|---|---|
| 1 | **5 reviewer song song + confidence 0-100, lọc < 80** (`code-review` command) | Chấm điểm từng issue ở pha 4; chỉ báo cáo issue ≥ 80, tránh noise |
| 2 | **Reviewer tách theo mối quan tâm** (`pr-review-toolkit`: comments, tests, errors, types, simplify) | Tách `python-reviewer`, `react-reviewer`, `silent-failure-hunter`, `pr-test-analyzer` thay vì 1 reviewer chung |
| 3 | **Chain explorer → architect → implementer → reviewer** (`feature-dev`) | Đúng thứ tự pha 1-4; không cho implementer tự khảo sát rồi tự review |
| 4 | **Ralph loop**: stop hook chặn exit, feed lại prompt, `completion-promise`, `max-iterations` | Viết plugin `session.idle` (hoặc loop-operator) với 3 điều kiện: promise, max 5 vòng, no-progress stop |
| 5 | **Hookify**: rule markdown + regex, không cần restart | Rule nhanh: chặn `rm -rf`, cảnh báo `console.log`, cấm sửa `auth.py` ngoài scope |
| 6 | **GateGuard**: deny edit đầu tiên, buộc nêu importers/schema/instruction | Plugin `tool.execute.before`: lần edit đầu mỗi file yêu cầu facts trong work item |
| 7 | **`claude-md-management`**: audit + revise CLAUDE.md, capture learning | Định kỳ rút `AGENTS.md` 34KB; chuyển chi tiết sang skill chuyên biệt, giữ luật gốc ngắn |
| 8 | **Plugin packaging**: `plugin.json` + commands/agents/skills + LICENSE + README; tên bất biến + bảng `renames` | Nếu chia sẻ squad, đóng gói theo cấu trúc này; đặt tên agent không đổi |
| 9 | **LSP/MCP có sẵn**: pyright-lsp, typescript-lsp, playwright, context7, serena | Bật pyright LSP (đã có `pyrightconfig.json`) và Playwright MCP thay vì tự viết tool |
| 10 | **`allowed-tools` + `disable-model-invocation`** trên command | Giới hạn command nào agent được tự gọi; command review không được tự chạy khi không có người |

### Không nên bê nguyên

- Prompt trong plugin Claude dùng `CLAUDE.md`, model `haiku/sonnet/opus`, tool `Task` — không khớp OpenCode; phải đổi sang `AGENTS.md`, model free hiện có, và `task`.
- Cơ chế `Stop hook` của Claude Code không tồn tại nguyên bản trong OpenCode; chỉ mô phỏng bằng event `session.idle` + kiểm soát loop.
- Cài plugin Claude vào OpenCode là **không tương thích**; chỉ copy ý tưởng/quy trình.

---

## 8. Guardrails bắt buộc

1. **Không push `main`**; chỉ `develop` sau khi 2 gate + test xanh.
2. **Không cho agent tự sửa** `backend/auth.py`, migration, `.env`, `cache/` ngoài scope work item.
3. **Không chạy full suite** trừ Class C (§2.18); ghi raw output làm evidence.
4. **Không tin review tự động** nếu thiếu `file:line` + lệnh tái hiện.
5. **Không bật loop** cho auth/migration/xoá dữ liệu/thanh toán.
6. Mỗi root-cause fix ghi 1 dòng `LESSONS.md`; nếu bug lặp lần 2 → dừng, viết lesson trước.

---

## 9. Việc cần bạn duyệt

- [x] Copy 13 skill P0/P1 vào `~/.config/opencode/skills/` + `~/.gemini/config/skills/`
- [x] Tạo 13 agent lõi + import 48 agent coding từ ECC vào `~/.config/opencode/agents/` + `~/.gemini/config/agents/`
- [ ] Tạo `REGRESSION.md` + `.scratch/work/` + `reports/`
- [ ] Viết plugin `gate-facts.ts` / `session-idle.ts`
- [ ] Chỉ chọn một trong hai: `verification-loop` (ECC) hoặc `verification-before-completion` (đang có) — không dùng cả hai

---

## 10. Trạng thái cài đặt toàn cục (2026-10-19)

| Harness | Skills | Agents | Ghi chú |
|---|---|---|---|
| OpenCode | `~/.config/opencode/skills/` (90) | `~/.config/opencode/agents/` (61) | 13 lõi + 48 ECC; orchestrator là `primary` với `task: allow` |
| Antigravity | `~/.gemini/config/skills/` (82) | `~/.gemini/config/agents/` (61) | Frontmatter `mainAgent/subagent/model/tools/commandExecutionPolicy/skills`; tool names map theo ECC |

- Nguồn chuẩn (source of truth): skill + agent OpenCode. Chạy lại `python3 ~/.config/opencode/scripts/sync-squad-global.py` sau mỗi lần sửa để đồng bộ Antigravity.
- Antigravity đọc agent global tại `~/.gemini/config/agents/<name>.md` hoặc `<name>/agent.md`; workspace tại `.agents/agents/`.
- Import bổ sung: `python3 ~/.config/opencode/scripts/import-ecc-agents.py` (cache nguồn tại `~/.config/opencode/vendor/ecc-agents/`; không ghi đè 13 agent lõi).
- Loại trừ có chủ đích: `chief-of-staff`, `marketing-agent`, `conversation-analyzer`, `network-*`, `homelab-architect`, `healthcare-reviewer`, `bengali-reviewer`, `seo-specialist`, `opensource-*` (không phải coding hoặc thao tác release nguy hiểm).
- Đã verify: 61/61 agent OpenCode + 61/61 agent Antigravity parse YAML hợp lệ, đúng `name`, đúng model tier (`flash`/`pro`), không có tool lạ; hai bên khớp tập tên.
- Liveness 2026-10-19: `check-agent-models.py` PASS với 3 model sống (`longcat-2.5-preview:free` 2s, `laguna-s-2.1:free` 2-3s, `solar-mini4:free` 0.8s, đều tool-call OK). `step-3.7-flash:free` bị 429 nên 15 agent cơ học đã chuyển sang `solar-mini4:free`.
- Xác thực runtime Antigravity: mở `/agents` trong app/CLI, kiểm tra 61 agent xuất hiện dưới "Available Agents". OpenCode: `opencode debug agents` (nếu background service treo, mở TUI và kiểm tra danh sách agent).
