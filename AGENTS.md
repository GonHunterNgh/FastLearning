# AGENTS.md — QuizFast Contributor & Agent Guide

> Slim public canonical guide (keep ≤ 5 KB). Architecture details live in [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) and [docs/adr/](./docs/adr/).

## 1. Tech Stack
- **Backend (`backend/`):** Python 3.12+, FastAPI, SQLAlchemy (SQLite local / PostgreSQL prod), `httpx`.
- **Frontend (`frontend/`):** React 18, Vite 8, Vanilla CSS (Light default + Dark tokens via CSS variables), PWA (`sw.js`).
- **Extension (`extension/`):** Manifest V3 (`extension/src/`).
- **Audio:** Server-side **Kokoro-82M** TTS + permanent disk MP3 cache (`cache/audio/<md5>.mp3`) + Nginx `X-Accel-Redirect` + client LRU Blob cache & IndexedDB.

## 2. Architectural Invariants (DO / DO NOT)

### Audio & TTS
- **DO:** Route all playback, prefetch, and TTS requests through the shared `cleanTextForTTS()` / `clean_text_for_tts()` helper so cache keys match spoken text.
- **DO:** Write cached MP3 files atomically (`.tmp` → `os.replace`) and keep server audio cache permanent (no TTL eviction).
- **DO:** Default to US-first voices (`af_bella`, `af_heart`, `bf_emma`) and styles (`articulate` `0.92x`, `natural` `1.0x`, `energetic` `1.05x`).
- **DO NOT:** Send raw POS tags like `(n)`, `(v)`, `(adj)` to TTS or use mismatched regexes between cache key generation and synthesis.

### Frontend, Mobile & UI Safety
- **DO:** Test both desktop (`> 768px`) and mobile (`<= 768px`) layouts, light & dark token contrast, and natural Vietnamese UI copy (avoid technical jargon).
- **DO:** Stop both `onClick` and `onTouchStart` propagation on interactive buttons nested inside flashcards.
- **DO:** Keep `touch-action: pan-y` on `.card-perspective-box` and modal overlays at `z-index: 1200`.
- **DO NOT:** Hardcode `#ffffff` for body text (use `var(--text-primary)`), write raw `->` in JSX (use `→`), use `overflow: hidden` with `line-height <= 1.25` (clips Vietnamese diacritics), or put `backdrop-filter: blur(...)` on 3D mobile flashcards.

### Study Modes, SRS & Folders
- **DO:** Re-insert missed flashcards 2–10 positions later within the session without penalizing SRS intervals on free study.
- **DO NOT:** Cascade-delete study sets when deleting a folder without offering move/undo.

### Backend Security & Data Integrity
- **DO:** Always pass `db=db` to `is_token_revoked(token, db=db)`, block admin self-lockout, enforce URL allowlists for external imports, and serialize UTC timestamps with trailing `'Z'`.
- **DO NOT:** Expose `context_info`, `user_agent`, or user emails on public community endpoints, or swallow errors silently with bare `except Exception: pass`.

## 3. Verification Commands
| Check | Command |
|---|---|
| Backend unit tests | `backend/venv/bin/pytest backend/tests -q` |
| Frontend unit tests | `cd frontend && npm test` |
| Frontend production build | `cd frontend && npm run build` |
| Quality gate | `bash tools/quality_gate.sh` |
| Release gate | `bash scripts/test_release.sh` |

## 4. Pull Request Hygiene
- Branch off `develop`; open a PR back to `develop` (never commit directly to `main` or `develop`).
- Update relevant docs and UI copy in the same PR when architecture or behavior changes.
- Do not commit scratch scripts, chat/debate logs, or temporary test artifacts.
