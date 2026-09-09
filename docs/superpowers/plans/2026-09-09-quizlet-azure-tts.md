# Quizlet Azure TTS (Jenny) & OpenCode Zen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a fullstack Quizlet-style flashcard learning web application featuring Azure Speech TTS (Jenny voice `en-US-JennyNeural`), OpenCode Zen AI vocabulary enrichment, and a 3-in-1 import modal (Quizlet URL scrape, Quizlet text export, AI auto-generation).

**Architecture:** A lightweight Python FastAPI backend handling Azure Speech TTS streaming/disk caching, OpenCode Zen LLM proxy, and CORS-free Quizlet scraping, coupled with a Vite + React frontend styled 100% like Quizlet with 3D flip cards, keyboard shortcuts, and local storage.

**Tech Stack:** Python 3 (FastAPI, Uvicorn, Httpx), Node.js / Vite / React, Vanilla CSS (Quizlet design system tokens), Azure Speech REST API, OpenCode Zen API (`https://opencode.ai/zen/v1`).

**Spec:** [docs/superpowers/specs/2026-09-09-quizlet-azure-tts-design.md](file:///Users/nguyenthoai/opencode/test/docs/superpowers/specs/2026-09-09-quizlet-azure-tts-design.md)

## Global Constraints

- Azure TTS default voice: `en-US-JennyNeural`, region `southeastasia`.
- Backend runs on `http://localhost:8000`, frontend on `http://localhost:5173`.
- Audio responses cached on disk (`cache/audio/<hash>.mp3`) for 0ms replay and quota savings.
- OpenCode Zen endpoint: `https://opencode.ai/zen/v1/chat/completions`.
- Design system: Quizlet dark theme (`#0a092d`, `#2e3856`, `#4255ff`, `#ffcd1f`).

---

### Task 1: Backend Foundation & Azure TTS Service with Jenny Voice + MD5 Audio Cache

**Files:**
- Create: `backend/requirements.txt`
- Create: `backend/config.py`
- Create: `backend/services/tts_service.py`
- Create: `backend/main.py`
- Test: `backend/tests/test_tts.py`

**Interfaces:**
- Produces: `POST /api/tts` accepting `{"text": str, "voice": str}` returning `audio/mpeg` streaming response or cached audio file.

- [ ] **Step 1: Write backend requirements and configuration**
  Create `backend/requirements.txt` and `backend/config.py` with environment variable loading for Azure Speech and OpenCode Zen.

- [ ] **Step 2: Write failing test for TTS service**
  Write `backend/tests/test_tts.py` testing audio generation and disk caching.

- [ ] **Step 3: Run test to verify it fails**
  Run: `pytest backend/tests/test_tts.py`
  Expected: FAIL (module not implemented)

- [ ] **Step 4: Implement TTS service and FastAPI route**
  Implement `backend/services/tts_service.py` using Azure Speech REST API (SSML with `en-US-JennyNeural`) + MD5 audio caching in `cache/audio/`.
  Implement `backend/main.py` with FastAPI, CORS middleware, and `/api/tts` endpoint.

- [ ] **Step 5: Run test to verify it passes**
  Run: `pytest backend/tests/test_tts.py`
  Expected: PASS

- [ ] **Step 6: Commit Task 1**
  ```bash
  git add backend/
  git commit -m "feat(backend): add azure speech tts service with jenny voice and audio caching"
  ```

---

### Task 2: OpenCode Zen AI Enrichment & Quizlet Scraper Services

**Files:**
- Create: `backend/services/ai_service.py`
- Create: `backend/services/quizlet_scraper.py`
- Modify: `backend/main.py`
- Test: `backend/tests/test_ai_and_scraper.py`

**Interfaces:**
- Consumes: `backend/config.py`
- Produces:
  - `POST /api/ai/enrich`: `{"words": list[str], "api_key": str | None}` -> `list[{"term", "ipa", "definition", "example", "example_vi"}]`
  - `POST /api/scrape-quizlet`: `{"url": str}` -> `{"title": str, "terms": list[{"term", "definition"}]}`

- [ ] **Step 1: Write failing test for AI enrichment and Quizlet parser**
  Create `backend/tests/test_ai_and_scraper.py` mocking OpenCode Zen response and testing Quizlet HTML/JSON parser.

- [ ] **Step 2: Run test to verify it fails**
  Run: `pytest backend/tests/test_ai_and_scraper.py`
  Expected: FAIL

- [ ] **Step 3: Implement AI service and Quizlet scraper**
  Implement `backend/services/ai_service.py` calling `https://opencode.ai/zen/v1/chat/completions`.
  Implement `backend/services/quizlet_scraper.py` fetching Quizlet URL with browser headers and parsing JSON-LD / NEXT_DATA.
  Register `/api/ai/enrich` and `/api/scrape-quizlet` in `backend/main.py`.

- [ ] **Step 4: Run test to verify it passes**
  Run: `pytest backend/tests/test_ai_and_scraper.py`
  Expected: PASS

- [ ] **Step 5: Commit Task 2**
  ```bash
  git add backend/
  git commit -m "feat(backend): add opencode zen enrichment and quizlet scraper"
  ```

---

### Task 3: Frontend Scaffolding & Quizlet Design System (Dark Navy Theme & Storage)

**Files:**
- Create: `frontend/package.json`
- Create: `frontend/vite.config.js`
- Create: `frontend/index.html`
- Create: `frontend/src/index.css`
- Create: `frontend/src/services/api.js`
- Create: `frontend/src/services/storage.js`
- Create: `frontend/src/main.jsx`

**Interfaces:**
- Produces:
  - `storage.js`: `getSets()`, `saveSets(sets)`, `getActiveSet()`, `createSet(title, cards)`
  - `api.js`: `playAudio(text)`, `enrichWords(words, apiKey)`, `scrapeQuizlet(url)`
  - CSS tokens: `--bg-primary: #0a092d`, `--bg-card: #2e3856`, `--color-accent: #4255ff`, `--color-star: #ffcd1f`

- [ ] **Step 1: Initialize Vite React frontend and install dependencies**
  Scaffold `frontend/` with Vite, React, Lucide-react (for sleek icons), and configure `vite.config.js` with proxy to `http://localhost:8000`.

- [ ] **Step 2: Implement Quizlet CSS Design System**
  Create `frontend/src/index.css` with 3D flip card transforms (`perspective: 1000px`, `transform-style: preserve-3d`), custom scrollbars, animations, and responsive layout.

- [ ] **Step 3: Implement storage and api client modules**
  Implement `frontend/src/services/storage.js` with local storage handling and a starter vocabulary set.
  Implement `frontend/src/services/api.js` handling `/api/tts` with frontend audio blob caching.

- [ ] **Step 4: Verify frontend builds and runs**
  Run: `cd frontend && npm run build`
  Expected: Build succeeds without errors.

- [ ] **Step 5: Commit Task 3**
  ```bash
  git add frontend/
  git commit -m "feat(frontend): scaffold vite react app with quizlet design system and storage"
  ```

---

### Task 4: Flashcard 3D Viewer, Jenny Audio Player & Keyboard Controls

**Files:**
- Create: `frontend/src/components/FlashcardViewer.jsx`
- Create: `frontend/src/components/TermsList.jsx`
- Create: `frontend/src/components/Header.jsx`
- Modify: `frontend/src/App.jsx`

**Interfaces:**
- Consumes: `storage.js`, `api.js`
- Produces:
  - 3D Flashcard interactive view with smooth flip animation.
  - Keyboard listeners: Space (flip), Arrow Left/Right (navigation), S (play audio), X (toggle star).
  - Terms list table below flashcard with individual Jenny audio playback.

- [ ] **Step 1: Implement Header component**
  Create `frontend/src/components/Header.jsx` with Quizlet logo, Study Set dropdown selector, "+ Tạo học phần mới" button, and Settings button.

- [ ] **Step 2: Implement FlashcardViewer component with 3D flip & Jenny audio**
  Create `frontend/src/components/FlashcardViewer.jsx`:
  - Front side: English word, IPA, speaker button, star button.
  - Back side: Vietnamese definition, English example sentence, Vietnamese example translation, example speaker button.
  - Controls: Prev / Next, counter (`1 / N`), Shuffle button, Auto-play audio switch.
  - Global keyboard shortcuts (`Space`, `ArrowLeft`, `ArrowRight`, `s`, `x`).

- [ ] **Step 3: Implement TermsList component**
  Create `frontend/src/components/TermsList.jsx` showing all terms in current set in a 2-column layout with quick audio playback for each word, star filter, and edit/delete actions.

- [ ] **Step 4: Assemble App.jsx and verify in browser**
  Connect Header, FlashcardViewer, and TermsList in `frontend/src/App.jsx`.
  Verify smooth flip, keyboard controls, and audio playback.

- [ ] **Step 5: Commit Task 4**
  ```bash
  git add frontend/src/
  git commit -m "feat(frontend): add 3d flashcard viewer with keyboard shortcuts and terms list"
  ```

---

### Task 5: 3-in-1 Import Modal & Settings Modal

**Files:**
- Create: `frontend/src/components/ImportModal.jsx`
- Create: `frontend/src/components/SettingsModal.jsx`
- Modify: `frontend/src/App.jsx`

**Interfaces:**
- Produces:
  - `ImportModal`: Tab 1 (Quizlet URL scrape), Tab 2 (Quizlet Text Export paste), Tab 3 (AI Auto-enrich with OpenCode Zen).
  - `SettingsModal`: Configure Azure Speech Key, Region, Voice, and OpenCode Zen API Key.

- [ ] **Step 1: Implement ImportModal with 3 tabs**
  - Tab 1: Input Quizlet set URL -> call `api.scrapeQuizlet(url)` -> preview and import into active set.
  - Tab 2: Textarea for pasting Quizlet export text -> parse delimiters (Tab, comma, dash) -> create cards.
  - Tab 3: Textarea for raw English words -> call `api.enrichWords(words)` -> AI generates definitions, IPA, and examples.

- [ ] **Step 2: Implement SettingsModal**
  Allow user to view and update Azure Speech Key, Region, Voice, and OpenCode Zen Key, saved in `localStorage`.

- [ ] **Step 3: Verify import flows and settings**
  Test importing via text paste, test AI enrichment call, test settings modal.

- [ ] **Step 4: Commit Task 5**
  ```bash
  git add frontend/src/
  git commit -m "feat(frontend): add 3-in-1 import modal and settings modal"
  ```

---

### Task 6: End-to-End Verification & Walkthrough

**Files:**
- Create: `run.sh` (one-click launch script for both backend & frontend)
- Create: `docs/superpowers/walkthrough.md`

- [ ] **Step 1: Create convenience launcher script**
  Create `run.sh` to start backend (`uvicorn`) and frontend (`vite`) simultaneously.

- [ ] **Step 2: End-to-end testing**
  - Verify Azure Jenny voice generation and caching.
  - Test Quizlet text import and card flipping.
  - Test OpenCode Zen AI term enrichment.
  - Test keyboard shortcuts (`Space`, `Arrows`, `S`, `X`).

- [ ] **Step 3: Document walkthrough**
  Record walkthrough with instructions and verification evidence.

- [ ] **Step 4: Final commit**
  ```bash
  git add .
  git commit -m "feat: complete quizlet clone with azure jenny tts and opencode zen"
  ```
