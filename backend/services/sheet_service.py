import asyncio
import csv
import io
import re
import urllib.request
from typing import Any
from urllib.parse import urlparse

_ALLOWED_SHEET_HOSTS = ("docs.google.com", "sheets.google.com", "google.com",
                        "googleapis.com", "gstatic.com", "googleusercontent.com")


_STATUS_BLACKLIST = {
    'true', 'false', 'check', 'x', 'v', 'done', 'đã học', 'chưa học', 'chưa',
    'hoàn thành', 'yes', 'no', 'ok', 'stt', 'link', 'status', 'trạng thái', 'stt.'
}

def _score_title_candidate(cell_clean: str) -> float:
    lower = cell_clean.lower().strip()
    if lower in _STATUS_BLACKLIST:
        return -1000.0
    if lower.startswith(('http://', 'https://')):
        return -1000.0
    if re.match(r'^\d+$', lower):
        return -1000.0
    if re.match(r'^\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?$', lower):
        return -1000.0
    if len(cell_clean) < 2:
        return -1000.0

    score = float(len(cell_clean))
    keywords = ('unit', 'bài', 'lesson', 'topic', 'chủ đề', 'từ vựng', 'vocab', 'day', 'tiết', 'session', 'ielts', 'toeic')
    if any(k in lower for k in keywords):
        score += 150.0

    if ' ' in cell_clean:
        score += 30.0

    if re.search(r'[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]', lower):
        score += 20.0

    return score

class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """H7: chỉ cho redirect sang host Google (SSRF guard)."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urlparse(newurl)
        host = (parsed.hostname or "").lower()
        if parsed.scheme != "https" or not any(host == h or host.endswith("." + h) for h in _ALLOWED_SHEET_HOSTS):
            raise urllib.error.URLError("Redirect not allowed (SSRF guard)")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


MAX_SHEET_RESPONSE_BYTES = 5 * 1024 * 1024
MAX_SHEET_TABS = 20


class SheetResponseTooLargeError(ValueError):
    """Raised when a Google Sheet HTML or CSV payload exceeds MAX_SHEET_RESPONSE_BYTES."""


def _fetch_url_sync(url: str) -> str:
    req = urllib.request.Request(
        url,
        headers={
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
    )
    opener = urllib.request.build_opener(_NoRedirectHandler())
    with opener.open(req, timeout=15) as response:
        raw = response.read(MAX_SHEET_RESPONSE_BYTES + 1)
        if len(raw) > MAX_SHEET_RESPONSE_BYTES:
            raise SheetResponseTooLargeError(
                f"Dữ liệu Google Sheet vượt quá giới hạn cho phép ({MAX_SHEET_RESPONSE_BYTES // (1024 * 1024)} MiB)."
            )
        return raw.decode('utf-8', errors='replace')

async def parse_google_sheet_url(sheet_url: str) -> dict[str, Any]:
    """
    Parses a public Google Spreadsheet URL, extracts all tabs,
    and searches for Quizlet study set links with lesson titles.
    """
    parsed = urlparse(sheet_url)
    if parsed.hostname not in ("docs.google.com", "sheets.google.com"):
        raise ValueError("Link Google Sheet không hợp lệ. Chỉ chấp nhận link Google Sheets.")
    match = re.search(r'/spreadsheets/d/([a-zA-Z0-9-_]+)', sheet_url)
    if not match:
        raise ValueError("Link Google Sheet không hợp lệ. Định dạng chuẩn: https://docs.google.com/spreadsheets/d/<ID>/...")

    sheet_id = match.group(1)
    html_url = f"https://docs.google.com/spreadsheets/d/{sheet_id}/htmlview"

    try:
        html_content = await asyncio.to_thread(_fetch_url_sync, html_url)
    except SheetResponseTooLargeError:
        raise
    except Exception:
        raise ValueError("Không thể đọc Google Sheet. Vui lòng đảm bảo Sheet đã được bật chia sẻ 'Bất kỳ ai có liên kết đều có thể xem'.") from None

    # Extract title
    title_match = re.search(r'<title>(.*?)</title>', html_content, re.IGNORECASE)
    sheet_title = title_match.group(1).replace(' - Google Trang tính', '').replace(' - Google Sheets', '').strip() if title_match else "Google Sheet"

    # Extract all tabs: e.g. items.push({name: "...", pageUrl: "...", gid: "..."});
    tabs_raw = re.findall(
        r'name:\s*"([^"]+)",\s*pageUrl:\s*"([^"]+)"(?:,\s*gid:\s*"([^"]+)")?',
        html_content
    )

    tabs = []
    for item in tabs_raw:
        tab_name = item[0]
        page_url = item[1].replace(r'\/', '/')
        gid = item[2] if len(item) > 2 and item[2] else None
        if not gid:
            gid_m = re.search(r'gid=(\d+)', page_url)
            gid = gid_m.group(1) if gid_m else "0"
        tabs.append({"name": tab_name, "gid": gid, "url": page_url})

    if not tabs:
        # Fallback to default sheet 0
        tabs = [{"name": "Trang tính 1", "gid": "0", "url": html_url}]

    total_tabs = len(tabs)
    tabs_truncated = total_tabs > MAX_SHEET_TABS
    tabs = tabs[:MAX_SHEET_TABS]
    items: list[dict[str, Any]] = []
    seen_urls = set()

    for tab in tabs:
        gid = tab["gid"]
        tab_name = tab["name"]
        csv_url = f"https://docs.google.com/spreadsheets/d/{sheet_id}/gviz/tq?tqx=out:csv&gid={gid}"
        try:
            csv_content = await asyncio.to_thread(_fetch_url_sync, csv_url)
            reader = csv.reader(io.StringIO(csv_content))
            rows = list(reader)

            for r_idx, row in enumerate(rows):
                quizlet_url = None
                date_cand = None
                title_candidates = []

                for c_idx, cell in enumerate(row):
                    cell_clean = cell.strip()
                    if not cell_clean:
                        continue

                    q_m = re.search(r'https?://quizlet\.com/[^\s",]+', cell_clean)
                    if q_m:
                        quizlet_url = q_m.group(0).split('?')[0] # normalize URL without tracking params
                    else:
                        if re.match(r'^\d{1,2}/\d{1,2}(?:/\d{2,4})?$', cell_clean):
                            date_cand = cell_clean
                        else:
                            score = _score_title_candidate(cell_clean)
                            if score > 0:
                                title_candidates.append((score, cell_clean))

                if quizlet_url and quizlet_url not in seen_urls:
                    seen_urls.add(quizlet_url)
                    title_cand = None
                    if title_candidates:
                        title_candidates.sort(key=lambda x: x[0], reverse=True)
                        title_cand = title_candidates[0][1]

                    final_title = title_cand or f"{tab_name} - Bài {len(items) + 1}"
                    items.append({
                        "id": f"{gid}-{r_idx}",
                        "title": final_title,
                        "quizletUrl": quizlet_url,
                        "tabName": tab_name,
                        "date": date_cand or "",
                    })
        except SheetResponseTooLargeError:
            raise
        except Exception as err:
            # Continue checking other tabs if one tab fails
            print(f"Warning: Failed to parse tab {tab_name} ({gid}): {err}")

    return {
        "success": True,
        "sheetId": sheet_id,
        "sheetTitle": sheet_title,
        "tabsCount": len(tabs),
        "totalTabsCount": total_tabs,
        "tabsTruncated": tabs_truncated,
        "skippedTabsCount": max(0, total_tabs - len(tabs)),
        "items": items[:200],
        "totalItems": len(items),
        "truncated": len(items) > 200 or tabs_truncated,
    }
