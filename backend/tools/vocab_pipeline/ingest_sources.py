"""Download and normalize open-license vocabulary sources into .scratch/vocab_raw/.

Strict legal hygiene:
- NGSL 1.2, NAWL 1.0, TSL 1.1: CC BY-SA 4.0
- ipa-dict (en_UK primary RP, en_US fallback): MIT
- ECDICT: MIT (ONLY word, phonetic, English definition, pos, oxford, tag, bnc, frq — Chinese translation column dropped immediately)
- Word Atlas: CC BY 4.0 (ONLY English word, pos, topic, cefr, ipa, en definition, collocations, word_family — all Chinese stripped)
"""

import csv
import json
from pathlib import Path
import re
import sys
import urllib.request
from typing import Dict, List, Set, Tuple

REPO_ROOT = Path(__file__).resolve().parents[3]
RAW_DIR = REPO_ROOT / ".scratch" / "vocab_raw"

SOURCE_URLS = {
    "ngsl_stats.csv": "https://www.newgeneralservicelist.com/s/NGSL_12_stats.csv",
    "nawl_stats.csv": "https://www.newgeneralservicelist.com/s/NAWL_10_stats.csv",
    "nawl_desc.txt": "https://www.newgeneralservicelist.com/s/NAWL_10_alphabetized_description.txt",
    "tsl_stats.csv": "https://www.newgeneralservicelist.com/s/TSL_11_stats.csv",
    "tsl_teaching.txt": "https://www.newgeneralservicelist.com/s/TSL_11_lemmatized_for_teaching.txt",
    "tsl_desc.txt": "https://www.newgeneralservicelist.com/s/TSL_11_alphabetized_description.txt",
    "ipa_en_uk.txt": "https://raw.githubusercontent.com/open-dict-data/ipa-dict/master/data/en_UK.txt",
    "ipa_en_us.txt": "https://raw.githubusercontent.com/open-dict-data/ipa-dict/master/data/en_US.txt",
    "ecdict.csv": "https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv",
    "word_atlas.json": "https://raw.githubusercontent.com/designfuchen/word-atlas/main/data/word-atlas.json",
}

_WORD_CLEAN_RE = re.compile(r"^[a-z][a-z' -]{0,40}$")


def download_all(force: bool = False) -> Dict[str, Path]:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    paths: Dict[str, Path] = {}
    for fname, url in SOURCE_URLS.items():
        dest = RAW_DIR / fname
        if dest.exists() and dest.stat().st_size > 100 and not force:
            paths[fname] = dest
            continue
        req = urllib.request.Request(url, headers={"User-Agent": "QuizFast-VocabPipeline/1.0"})
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = resp.read()
        dest.write_bytes(data)
        paths[fname] = dest
    return paths


def parse_ngsl_stats(path: Path) -> List[Tuple[str, int]]:
    words: List[Tuple[str, int]] = []
    seen: Set[str] = set()
    with path.open("r", encoding="utf-8-sig", errors="replace") as f:
        reader = csv.reader(f)
        header = next(reader, None)
        rank = 0
        for row in reader:
            if not row:
                continue
            w = row[0].strip().lower()
            if not w or not _WORD_CLEAN_RE.match(w) or w in seen:
                continue
            seen.add(w)
            rank += 1
            words.append((w, rank))
    return words


def parse_tab_or_line_wordlist(path: Path) -> List[str]:
    words: List[str] = []
    seen: Set[str] = set()
    for line in path.read_text(encoding="utf-8-sig", errors="replace").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        first = re.split(r"[\t,;]", line)[0].strip().lower()
        # Handle "word (extra)" or header lines
        if first in ("lemma", "word", "headword", "tsl", "nawl"):
            continue
        first = re.sub(r"\s*\(.*?\)\s*", "", first).strip()
        if not first or not _WORD_CLEAN_RE.match(first) or first in seen:
            continue
        seen.add(first)
        words.append(first)
    return words


def parse_ipa_dict(path: Path) -> Dict[str, str]:
    out: Dict[str, str] = {}
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        if "\t" not in line:
            continue
        w, ipa_raw = line.split("\t", 1)
        w = w.strip().lower()
        ipa = ipa_raw.split(",")[0].strip()
        if w and ipa and w not in out:
            out[w] = ipa
    return out


def load_ecdict_for_words(path: Path, target_words: Set[str]) -> Dict[str, Dict[str, str]]:
    """Stream ECDICT CSV keeping ONLY non-Chinese fields for target_words."""
    out: Dict[str, Dict[str, str]] = {}
    with path.open("r", encoding="utf-8-sig", errors="replace") as f:
        reader = csv.DictReader(f)
        for row in reader:
            w = (row.get("word") or "").strip().lower()
            if w not in target_words or w in out:
                continue
            # Strictly exclude Chinese 'translation' column
            out[w] = {
                "phonetic": (row.get("phonetic") or "").strip(),
                "definition_en": (row.get("definition") or "").strip(),
                "pos": (row.get("pos") or "").strip(),
                "oxford": (row.get("oxford") or "").strip(),
                "tag": (row.get("tag") or "").strip(),
                "bnc": (row.get("bnc") or "").strip(),
                "frq": (row.get("frq") or "").strip(),
            }
    return out


def compute_overlap_matrix(ngsl: List[str], nawl: List[str], tsl: List[str]) -> Dict[str, int]:
    s_ngsl, s_nawl, s_tsl = set(ngsl), set(nawl), set(tsl)
    union = s_ngsl | s_nawl | s_tsl
    return {
        "ngsl_raw": len(ngsl),
        "nawl_raw": len(nawl),
        "tsl_raw": len(tsl),
        "ngsl_nawl_overlap": len(s_ngsl & s_nawl),
        "ngsl_tsl_overlap": len(s_ngsl & s_tsl),
        "nawl_tsl_overlap": len(s_nawl & s_tsl),
        "three_way_overlap": len(s_ngsl & s_nawl & s_tsl),
        "total_unique_headwords": len(union),
    }


def main() -> None:
    paths = download_all()
    ngsl_pairs = parse_ngsl_stats(paths["ngsl_stats.csv"])
    ngsl_words = [w for w, _ in ngsl_pairs]
    nawl_words = parse_tab_or_line_wordlist(paths["nawl_desc.txt"])
    tsl_words = parse_tab_or_line_wordlist(paths["tsl_teaching.txt"])
    if len(tsl_words) < 500:
        tsl_words = parse_tab_or_line_wordlist(paths["tsl_desc.txt"])

    matrix = compute_overlap_matrix(ngsl_words, nawl_words, tsl_words)
    matrix_path = RAW_DIR / "overlap_matrix.json"
    matrix_path.write_text(json.dumps(matrix, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Overlap matrix saved to {matrix_path}:")
    print(json.dumps(matrix, indent=2))


if __name__ == "__main__":
    main()
