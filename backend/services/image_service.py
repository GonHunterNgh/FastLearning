import re
import ipaddress
import urllib.request
import urllib.parse
import asyncio
from typing import List

def _is_private_host(host: str) -> bool:
    if not host:
        return True
    host_lower = host.lower().strip()
    if host_lower in ("localhost", "0.0.0.0"):
        return True
    try:
        ip = ipaddress.ip_address(host_lower)
        return ip.is_private or ip.is_reserved or ip.is_loopback or ip.is_link_local
    except ValueError:
        return False

def _fetch_bing_images_sync(query: str, max_results: int = 4) -> List[str]:
    cleaned = (query or "").strip()
    if not cleaned:
        return []

    url = f"https://www.bing.com/images/search?q={urllib.parse.quote(cleaned)}&form=HDRSC2"
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/122.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    }

    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=7) as resp:
            content = resp.read().decode("utf-8", errors="ignore")
            # Extract image URLs from murl attribute
            raw_murls = re.findall(r'&quot;murl&quot;:&quot;(https?://[^&"\']+)&quot;', content)
            
            valid_images = []
            seen = set()
            for u in raw_murls:
                u_clean = u.strip()
                try:
                    parsed = urllib.parse.urlparse(u_clean)
                except Exception:
                    continue
                # Security: Only allow https/http schemes, reject private hosts & dangerous protocols
                if parsed.scheme not in ("http", "https"):
                    continue
                host = parsed.hostname or ""
                if not host or _is_private_host(host):
                    continue
                if any(bad in u_clean.lower() for bad in ("javascript:", "data:")):
                    continue
                
                if u_clean not in seen:
                    seen.add(u_clean)
                    valid_images.append(u_clean)
                    if len(valid_images) >= max_results:
                        break
            
            return valid_images
    except Exception as e:
        print(f"Warning: image search error for '{query}': {e}")
        return []

async def search_contextual_images(query: str, max_results: int = 4) -> List[str]:
    """
    Tìm kiếm hình ảnh trực quan theo ngữ cảnh thông minh, bất đồng bộ và an toàn.
    """
    if not query or not query.strip():
        return []
    return await asyncio.to_thread(_fetch_bing_images_sync, query, max_results)
