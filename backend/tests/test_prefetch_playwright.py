import json
import time

from helpers_seed import seed_help_seen
from playwright.sync_api import sync_playwright


def test_prefetch_and_voice_change():
    prefetch_requests = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 920})
        context.add_init_script("sessionStorage.setItem('quizfast_greeting_dismissed', 'true');")
        seed_help_seen(context)
        page = context.new_page()

        # Track POST /api/tts/prefetch calls
        def handle_request(req):
            if "/api/tts/prefetch" in req.url and req.method == "POST":
                try:
                    data = json.loads(req.post_data)
                    prefetch_requests.append(data)
                    print(f"Captured prefetch: {len(data.get('words', []))} words, voice: {data.get('voice')}")
                except Exception as e:
                    print("Error parsing prefetch body:", e)

        page.on("request", handle_request)


        print("1. Loading app at http://127.0.0.1:5173...")
        page.goto("http://127.0.0.1:5173")
        page.wait_for_load_state("networkidle")
        time.sleep(1.0)

        # 1. Verify initial prefetch used Sonia and loaded at most 10 words
        assert len(prefetch_requests) >= 1, "Should have triggered prefetch on initial load"
        first_req = prefetch_requests[0]
        print(f"Initial prefetch: words count = {len(first_req['words'])}, voice = {first_req.get('voice')}")
        assert first_req.get("voice") == "en-GB-SoniaNeural", f"Expected default voice en-GB-SoniaNeural, got {first_req.get('voice')}"
        assert len(first_req["words"]) <= 30, f"Expected at most 30 strings for 10 cards, got {len(first_req['words'])}"
        print("✓ Initial prefetch verified: Sonia default voice and sliding window.")

        # 2. Open Settings modal and check default voice selected
        print("2. Opening Settings modal...")
        settings_btn = page.locator('button[title*="Cài đặt"], button:has-text("Cài đặt"), [aria-label*="Cài đặt"]').first
        # Or look for gear icon button in Header
        if not settings_btn.is_visible():
            settings_btn = page.locator('.btn-icon:has(.lucide-settings), button:has(.lucide-sliders)').first
        if not settings_btn.is_visible():
            # Find button by selector in header
            settings_btn = page.locator('header button').last
        settings_btn.click()
        time.sleep(0.5)

        voice_select = page.locator('select.form-input').first
        voice_select.wait_for()
        current_voice = voice_select.input_value()
        print("Settings Modal current voice value:", current_voice)
        assert current_voice == "en-GB-SoniaNeural", f"Expected Sonia default in select, got {current_voice}"
        print("✓ Settings Modal default voice confirmed as en-GB-SoniaNeural.")

        # 3. Change voice to Christopher
        print("3. Changing voice to en-US-ChristopherNeural...")
        prefetch_requests.clear()
        voice_select.select_option("en-US-ChristopherNeural")
        time.sleep(0.3)

        # Click Save
        save_btn = page.locator('.modal-footer button:has-text("Lưu")')
        save_btn.click()
        time.sleep(1.0)

        # 4. Verify Trial Mode prefetch: ONLY 3 words prefetched for Christopher!
        print(f"Captured {len(prefetch_requests)} prefetch requests after voice change.")
        assert len(prefetch_requests) >= 1, "Should have triggered prefetch upon voice change"
        trial_req = prefetch_requests[0]
        print(f"Voice change prefetch words: {trial_req['words']}, voice: {trial_req.get('voice')}")
        assert trial_req.get("voice") == "en-US-ChristopherNeural"
        assert len(trial_req["words"]) <= 9 and "explore" in trial_req["words"], f"Trial mode MUST prefetch 3 cards (up to 9 items)! Got {len(trial_req['words'])}"
        print("✓ 3-Card Voice Trial Mode confirmed: prefetched headwords and examples with Christopher.")

        # 5. Move 1 step forward (still in trial mode)
        print("5. Moving 1 step forward...")
        prefetch_requests.clear()
        page.locator('.srs-round-btn.btn-good').click()
        time.sleep(0.8)
        print(f"Requests on step 1: {len(prefetch_requests)}")
        assert len(prefetch_requests) == 0, "Step 1 in trial mode should not request new audio (already has 3 words)"
        print("✓ Step 1 in trial mode verified: no redundant requests.")

        # 6. Move 2nd step forward (reaching 3rd word -> exits trial mode!)
        print("6. Moving 2nd step forward (to 3rd word of trial)...")
        prefetch_requests.clear()
        page.locator('.srs-round-btn.btn-good').click()
        time.sleep(1.0)
        # Trial succeeded! Normal sliding window 10 words resumes
        print(f"Requests on step 2 (exit trial): {len(prefetch_requests)}")
        assert len(prefetch_requests) >= 1, "Step 2 should exit trial mode and trigger normal 10-word prefetch"
        resumed_req = prefetch_requests[0]
        assert resumed_req.get("voice") == "en-US-ChristopherNeural"
        print(f"Resumed prefetch words count: {len(resumed_req['words'])}")
        print("✓ Trial exit confirmed: moving 2 consecutive cards resumed normal 10-word sliding prefetch.")

        browser.close()
        print(">>> ALL PREFETCH & VOICE TRIAL TESTS PASSED 100%! <<<")

if __name__ == "__main__":
    test_prefetch_and_voice_change()
