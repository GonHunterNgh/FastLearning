"""Hard & Soft QA Gate Validators for QuizFast Word Bank and Library Sets."""

import re
from typing import Any, Dict, List, Tuple

_CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]")
_BANNED_TRADEMARKS = (
    "oxford 3000",
    "oxford 5000",
    "barron's",
    "barrons",
    "cambridge vocabulary",
    "hackers toeic",
    "tomato toeic",
    "magoosh",
    "lac viet",
)
_IPA_ALLOWED_RE = re.compile(
    r"^/?[A-Za-zˈˌːˑɪʊeæʌɒɔɑɜəʉɨɵɐɯɤøœɶɛɞɘɵɚɝβθðʃʒçʝɣχʁħʕɦʔʈɖɟɡɢʡɱɳɲŋɴʙʀɾɽɬɮɹɻjɰlɭʎʟʍwɥʜʢɕʑɺɧʦʣʧʤtʃdʒ().\s,'~ː-]+/?$"
)
_VIET_DIACRITIC_RE = re.compile(
    r"[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]"
)

_POS_CANON = {
    "n": "n", "noun": "n", "nn": "n",
    "v": "v", "verb": "v", "vb": "v", "vi": "v", "vt": "v",
    "adj": "adj", "a": "adj", "adjective": "adj", "jj": "adj",
    "adv": "adv", "adverb": "adv", "r": "adv", "rb": "adv",
    "prep": "prep", "preposition": "prep", "in": "prep",
    "pron": "pron", "pronoun": "pron",
    "conj": "conj", "conjunction": "conj",
    "det": "det", "determiner": "det", "art": "det", "article": "det",
    "interj": "interj", "interjection": "interj", "int": "interj",
    "phrase": "phrase", "phr": "phrase", "idiom": "phrase",
}


def normalize_pos(raw_pos: Any) -> str:
    if not raw_pos:
        return "n"
    token = str(raw_pos).strip().lower().rstrip(".")
    # ECDICT format: "n:60/v:40" -> pick dominant pos
    if ":" in token or "/" in token:
        best_pos = "n"
        best_pct = -1
        for part in re.split(r"[/,;]", token):
            part = part.strip()
            if ":" in part:
                p, pct_s = part.split(":", 1)
                try:
                    pct = int(re.sub(r"[^0-9]", "", pct_s) or "0")
                except ValueError:
                    pct = 0
                mapped = _POS_CANON.get(p.strip(), "")
                if mapped and pct > best_pct:
                    best_pct = pct
                    best_pos = mapped
            else:
                mapped = _POS_CANON.get(part, "")
                if mapped and best_pct < 0:
                    best_pos = mapped
        return best_pos
    return _POS_CANON.get(token, "n")


def make_lemma_id(word: str, pos: str) -> str:
    clean_word = re.sub(r"\s+", "_", str(word or "").strip().lower())
    clean_word = re.sub(r"[^a-z0-9_' -]", "", clean_word).replace(" ", "_")
    canon_pos = normalize_pos(pos)
    return f"{clean_word}__{canon_pos}"


def contains_cjk(text: Any) -> bool:
    if not text:
        return False
    return bool(_CJK_RE.search(str(text)))


def contains_banned_trademark(text: Any) -> bool:
    if not text:
        return False
    low = str(text).lower()
    return any(term in low for term in _BANNED_TRADEMARKS)


def validate_lemma_record(rec: Dict[str, Any]) -> Tuple[List[str], List[str]]:
    """Return (hard_errors, soft_warnings). Any hard_error blocks publish."""
    hard: List[str] = []
    soft: List[str] = []

    word = str(rec.get("word") or "").strip()
    pos = str(rec.get("pos") or "").strip()
    lemma_id = str(rec.get("lemma_id") or "").strip()
    meaning_vi = str(rec.get("meaning_vi") or "").strip()
    meaning_en = str(rec.get("meaning_en") or "").strip()
    example_en = str(rec.get("example_en") or "").strip()
    example_vi = str(rec.get("example_vi") or "").strip()
    ipa = str(rec.get("ipa") or "").strip()
    attr = rec.get("source_attribution")

    if not word or not pos or not lemma_id:
        hard.append("missing word/pos/lemma_id")
    if not meaning_vi:
        hard.append("empty meaning_vi")
    if not example_en:
        hard.append("empty example_en")
    if not example_vi:
        hard.append("empty example_vi")

    for fname, fval in (
        ("word", word),
        ("meaning_vi", meaning_vi),
        ("meaning_en", meaning_en),
        ("example_en", example_en),
        ("example_vi", example_vi),
        ("ipa", ipa),
    ):
        if contains_cjk(fval):
            hard.append(f"cjk_character_in_{fname}")

    if not isinstance(attr, dict) or not attr.get("list_source") or not attr.get("license"):
        hard.append("missing_source_attribution")

    # Soft checks (trigger needs_review instead of hard crash)
    if meaning_vi and not _VIET_DIACRITIC_RE.search(meaning_vi) and len(meaning_vi) > 4:
        soft.append("meaning_vi_missing_vietnamese_diacritics")
    if example_en:
        wc = len(example_en.split())
        if wc < 4 or wc > 24:
            soft.append(f"example_en_word_count_{wc}")
        stem = word.lower().split()[0][: max(3, len(word.lower().split()[0]) - 2)]
        if stem and stem not in example_en.lower():
            soft.append("example_en_missing_lemma_stem")
    if ipa and not _IPA_ALLOWED_RE.match(ipa):
        soft.append("unusual_ipa_chars")

    return hard, soft


def validate_library_set(s: Dict[str, Any], valid_lemma_ids: set[str]) -> List[str]:
    errors: List[str] = []
    title = str(s.get("title") or "").strip()
    desc = str(s.get("description") or "").strip()
    track = str(s.get("track") or "").strip()
    lemma_ids = s.get("lemma_ids") or []

    if not s.get("id") or not s.get("slug") or not title:
        errors.append("missing set id/slug/title")
    if contains_banned_trademark(title) or contains_banned_trademark(desc):
        errors.append(f"banned_trademark_in_set:{s.get('id')}")
    if contains_cjk(title) or contains_cjk(desc):
        errors.append(f"cjk_in_set:{s.get('id')}")
    if not lemma_ids:
        errors.append(f"empty_set:{s.get('id')}")
    if len(set(lemma_ids)) != len(lemma_ids):
        errors.append(f"duplicate_lemma_in_set:{s.get('id')}")
    missing = [lid for lid in lemma_ids if lid not in valid_lemma_ids]
    if missing:
        errors.append(f"missing_lemmas_in_bank:{s.get('id')}:{len(missing)}")

    count = len(lemma_ids)
    is_final_chunk = bool(s.get("is_final_chunk", False))
    if track == "essential_1000" and count != 25:
        errors.append(f"essential_1000_size_mismatch:{s.get('id')}:{count}")
    elif track == "toeic_lesson" and count != 12:
        errors.append(f"toeic_lesson_size_mismatch:{s.get('id')}:{count}")
    elif track == "toeic_core" and count != 30 and not is_final_chunk:
        errors.append(f"toeic_core_size_mismatch:{s.get('id')}:{count}")
    elif track in ("essential_3000", "academic_nawl") and count != 30 and not is_final_chunk:
        errors.append(f"{track}_size_mismatch:{s.get('id')}:{count}")

    return errors
