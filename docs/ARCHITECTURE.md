# QuizFast Architecture

## High-Level System Overview

```text
[ Browser / PWA (React 18 + Vite 8) ] <──> [ Reverse Proxy (Nginx) ] <──> [ FastAPI Backend ]
[ Browser Extension (Manifest V3)   ]                  │                         │
                                                       │ X-Accel-Redirect        ├── SQLAlchemy (SQLite / PostgreSQL)
                                                       ▼                         ├── Kokoro-82M TTS Server (local HTTP)
                                            [ Permanent MP3 Cache ]              └── Pre-gen Audio Worker
```

## Directory Layout

| Directory | Purpose | Scale (Verified) |
|---|---|---|
| `backend/routes/` | Modular FastAPI routers (`auth`, `sets`, `sync`, `tts`, `dictionary`, `quizlet`, `library`, `feedback`, `admin`, `reports`, `legal`, etc.) | 15 route modules |
| `backend/services/` | Domain logic: auth/JWT revocation, sync version & ID normalization, TTS orchestration, dictionary/ECDICT lookup, library seeding | 23 services |
| `backend/tools/` | Background workers & pipelines (`kokoro_tts_server.py`, `pregen_audio_worker.py`, vocabulary enrichment) | 9 tools |
| `frontend/src/components/` | Study modes (Flashcard, Quiz, Match, Spelling, Shadowing), Catalog, Dictionary, Modals, Community Feedback | 49 components |
| `frontend/src/hooks/` | Shared React hooks (study session state, keyboard/gesture controls, theme, auth) | 10 hooks |
| `frontend/src/services/` | API clients, audio engine, IndexedDB/storage adapter, sync queue, card parser | 48 services |
| `extension/src/` | Manifest V3 extension (popup, content scripts, background service worker, Folder-First picker & import bridge) | 7 files |
| `shared/` | Cross-target shared helpers/contracts | 2 files |
| `deploy/` | Deployment scripts and Nginx configuration templates | 4 scripts + `nginx/` |

## Core Subsystems

### 1. Audio & TTS Pipeline
1. **Text Normalization:** Every client prefetch and backend synthesis request strips POS tags and formatting through `cleanTextForTTS()` / `clean_text_for_tts()` to guarantee cache-key parity.
2. **Tier 1 (Client):** In-memory LRU Blob URL cache (60 entries) + IndexedDB (`localAudioStorage.js`) for instant 0ms replay and offline access.
3. **Tier 2 (Server):** Permanent disk MP3 cache (`cache/audio/<md5(voice:rate:text)>.mp3`) written atomically (`.tmp` → `os.replace`) and served with zero Python CPU overhead via Nginx `X-Accel-Redirect`.
4. **Synthesis:** Server-side **Kokoro-82M** handles interactive requests and background pre-generation (`pregen_audio_worker.py`). Optional fallback/BYOK providers are namespaced by hashed key.

### 2. Data Model & Offline-First Sync
- **Folder-First Hierarchy:** Users organize vocabulary sets inside folders (`folders` → `sets` → `terms`).
- **Sync Engine:** Client writes locally first (IndexedDB/storage adapter) and synchronizes deltas with server version tracking and normalized IDs (see [ADR-0004](./adr/0004-modular-backend-routers.md)).
- **Database:** SQLite for local development, PostgreSQL for production via SQLAlchemy ORM.

### 3. Security & Privacy Boundaries
- **Authentication:** JWT access tokens with database-backed revocation checks (`is_token_revoked(token, db=db)`) across workers/restarts.
- **Admin Safeguards:** Self-lockout protection prevents admins from deleting or demoting themselves.
- **Public Endpoints:** Community feedback and dictionary endpoints strip PII (`email`, `user_agent`, internal `context_info`).
- **Import Allowlists:** External spreadsheet imports are restricted to `docs.google.com` and `sheets.googleapis.com`; Quizlet imports run via the browser extension bridge.

## Architecture Decision Records (ADRs)
- [ADR-0001: Two-Tier Permanent Audio Cache](./adr/0001-two-tier-audio-cache.md)
- [ADR-0002: Deep Audio Engine](./adr/0002-deep-audio-engine.md)
- [ADR-0003: `useStudySession` Hook](./adr/0003-use-study-session-hook.md)
- [ADR-0004: Modular Backend Routers](./adr/0004-modular-backend-routers.md)
