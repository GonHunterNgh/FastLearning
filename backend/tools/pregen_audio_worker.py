#!/usr/bin/env python3
"""Sequential Background Audio Pre-generator for QuizFast VPS.

Runs as a low-priority systemd daemon (Nice=19, CPUQuota=40%) that continuously
pre-generates MP3 audio files into AUDIO_CACHE_DIR using the local Kokoro TTS service:
  1. Priority 1: US voice (af_bella) + default emotion (articulate) for all published
     WordBankLemma headwords (ordered by frequency_rank ASC), then examples.
  2. Priority 2: Custom user StudySet cards (headwords + examples).
  3. Priority 3: Remaining US emotions (natural, energetic) and UK voice (bf_emma).

Every item already present on disk is skipped (0ms, 100% resumable).
Once the entire queue is complete, sleeps --poll-interval seconds and wakes up
automatically whenever new words or examples are added.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import config
from database import SessionLocal
from models import StudySet, WordBankLemma
from services.audio_serve import admit_and_write_audio, disk_path, is_audio_cache_full
from services.server_kokoro_tts import (
    kokoro_cache_key,
    synthesize_via_server_kokoro,
)
from services.tts_service import clean_text_for_tts

# Priority order: US default first, then US emotions, then UK
DEFAULT_PLAN: list[tuple[str, str]] = [
    ("af_bella", "articulate"),
    ("af_bella", "natural"),
    ("af_bella", "energetic"),
    ("bf_emma", "articulate"),
    ("bf_emma", "natural"),
    ("bf_emma", "energetic"),
]


def collect_corpus_texts() -> tuple[list[str], list[str]]:
    """Collect unique headwords & example sentences from WordBankLemma + user StudySets."""
    headwords: list[str] = []
    examples: list[str] = []
    seen_hw: set[str] = set()
    seen_ex: set[str] = set()

    def _add(target: list[str], seen: set[str], raw: str | None):
        cleaned = clean_text_for_tts(raw or "")
        if not cleaned or len(cleaned) > 300:
            return
        k = cleaned.lower()
        if k not in seen:
            seen.add(k)
            target.append(cleaned)

    db = SessionLocal()
    try:
        lemmas = (
            db.query(WordBankLemma)
            .filter(WordBankLemma.status == "published")
            .order_by(WordBankLemma.frequency_rank.is_(None), WordBankLemma.frequency_rank.asc())
            .all()
        )
        for lm in lemmas:
            _add(headwords, seen_hw, lm.word)
            _add(examples, seen_ex, lm.example_en)

        for st in db.query(StudySet).all():
            try:
                cards = json.loads(st.cards_json or "[]")
            except Exception:
                cards = []
            if not isinstance(cards, list):
                continue
            for card in cards:
                if not isinstance(card, dict):
                    continue
                _add(headwords, seen_hw, str(card.get("term") or ""))
                _add(examples, seen_ex, str(card.get("example") or ""))
    finally:
        db.close()

    return headwords, examples


MIN_AUDIO_CACHE_FREE_BYTES = 64 * 1024


async def run_pass(
    plan: list[tuple[str, str]],
    *,
    sleep_ms: int = 150,
    max_items: int = 0,
) -> dict[str, int]:
    """Run one sequential pre-generation pass. Returns counters."""
    cache_dir = Path(config.AUDIO_CACHE_DIR)
    headwords, examples = await asyncio.to_thread(collect_corpus_texts)
    ordered_texts = headwords + examples
    stats = {"generated": 0, "skipped": 0, "failed": 0, "total_texts": len(ordered_texts)}

    for voice, emotion in plan:
        for text in ordered_texts:
            if max_items > 0 and stats["generated"] >= max_items:
                return stats
            if is_audio_cache_full(cache_dir, MIN_AUDIO_CACHE_FREE_BYTES)[0]:
                print("[pregen] Audio cache ceiling reached; pausing pre-generation.")
                return stats

            key = kokoro_cache_key(text, voice, emotion)
            if disk_path(cache_dir, key).exists():
                stats["skipped"] += 1
                continue

            t0 = time.perf_counter()
            mp3_bytes = await synthesize_via_server_kokoro(text, voice=voice, emotion=emotion)
            if mp3_bytes:
                admit_and_write_audio(cache_dir, key, mp3_bytes)
                stats["generated"] += 1
                if stats["generated"] % 50 == 0:
                    ms = (time.perf_counter() - t0) * 1000.0
                    print(
                        f"[pregen] {voice}/{emotion}: generated={stats['generated']} "
                        f"skipped={stats['skipped']} failed={stats['failed']} last={ms:.0f}ms"
                    )
            else:
                stats["failed"] += 1
                # Back off slightly if kokoro service is restarting
                await asyncio.sleep(2.0)

            if sleep_ms > 0:
                await asyncio.sleep(sleep_ms / 1000.0)

    return stats


async def main_loop(plan: list[tuple[str, str]], sleep_ms: int, poll_interval: int, once: bool, max_items: int):
    while True:
        stats = await run_pass(plan, sleep_ms=sleep_ms, max_items=max_items)
        print(
            f"[pregen] Pass done: generated={stats['generated']} "
            f"skipped={stats['skipped']} failed={stats['failed']} corpus={stats['total_texts']}"
        )
        if once:
            break
        await asyncio.sleep(poll_interval)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="QuizFast sequential background audio pre-generator")
    parser.add_argument("--sleep-ms", type=int, default=150, help="Delay between syntheses (ms)")
    parser.add_argument("--poll-interval", type=int, default=300, help="Sleep seconds after full pass")
    parser.add_argument("--once", action="store_true", help="Run a single pass and exit")
    parser.add_argument("--max-items", type=int, default=0, help="Stop after N generated items (0=unlimited)")
    parser.add_argument("--us-only", action="store_true", help="Only pre-generate US voice (af_bella)")
    args = parser.parse_args()

    selected_plan = [p for p in DEFAULT_PLAN if p[0].startswith("af_")] if args.us_only else DEFAULT_PLAN
    asyncio.run(main_loop(selected_plan, args.sleep_ms, args.poll_interval, args.once, args.max_items))
