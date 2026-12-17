"""Hard & Soft QA Gate Validators for QuizFast Word Bank and Library Sets."""

import re
import unicodedata
from typing import Any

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
    "adj": "adj", "a": "adj", "s": "adj", "j": "adj", "adjective": "adj", "jj": "adj",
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


def validate_lemma_record(rec: dict[str, Any]) -> tuple[list[str], list[str]]:
    """Return (hard_errors, soft_warnings). Any hard_error blocks publish."""
    hard: list[str] = []
    soft: list[str] = []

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


_GENERIC_EXAMPLE_PATTERNS = (
    "understanding the term",
    "this is an example of",
    "hiểu thuật ngữ",
    "hiểu rõ thuật ngữ",
    "hiểu được thuật ngữ",
)

_ALLOWED_REGISTERS = {
    "", "neutral", "formal", "informal", "slang", "colloquial",
    "literary", "technical", "academic", "medical", "legal",
    "business", "archaic", "dated", "humorous", "ironic", "offensive",
}


def is_generic_placeholder_example(example_en: Any) -> bool:
    s = str(example_en or "").strip().lower()
    if not s:
        return True
    return any(p in s for p in _GENERIC_EXAMPLE_PATTERNS)


def validate_dict_enrichment(rec: dict[str, Any]) -> tuple[list[str], list[str]]:
    """Strict formal validator for Level 2 dictionary enrichment fields.

    Passing this validator promotes a record to `base_ai` ONLY (never `base_ai_verified`,
    which requires an independent semantic check or human review).
    """
    hard, soft = validate_lemma_record(rec)
    word_low = str(rec.get("word") or "").strip().lower()

    if is_generic_placeholder_example(rec.get("example_en")):
        hard.append("generic_placeholder_example_en")
    if is_generic_placeholder_example(rec.get("example_vi")):
        hard.append("generic_placeholder_example_vi")

    for list_field in ("collocations", "word_family", "synonyms", "antonyms"):
        val = rec.get(list_field)
        if val is None:
            continue
        if not isinstance(val, list):
            hard.append(f"{list_field}_not_list")
            continue
        for item in val:
            if not isinstance(item, str) or not item.strip():
                hard.append(f"{list_field}_invalid_item")
                break
            if contains_cjk(item):
                hard.append(f"cjk_in_{list_field}")
                break
        if list_field in ("synonyms", "antonyms") and word_low:
            if any(isinstance(x, str) and x.strip().lower() == word_low for x in val):
                soft.append(f"{list_field}_contains_self")

    conf = rec.get("confusables")
    if conf is not None:
        if not isinstance(conf, list):
            hard.append("confusables_not_list")
        else:
            for item in conf:
                if not isinstance(item, dict) or not str(item.get("word") or "").strip() or not str(item.get("note_vi") or "").strip():
                    hard.append("confusables_invalid_schema")
                    break
                if contains_cjk(item.get("word")) or contains_cjk(item.get("note_vi")):
                    hard.append("cjk_in_confusables")
                    break

    reg = str(rec.get("register") or "").strip().lower()
    if reg and reg not in _ALLOWED_REGISTERS:
        soft.append(f"unknown_register:{reg}")

    return hard, soft


def validate_library_set(s: dict[str, Any], valid_lemma_ids: set[str]) -> list[str]:
    errors: list[str] = []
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


_SHORT_GENERIC_BAD_PREFIXES = (
    "một người ",
    "người mà ",
    "một cái ",
    "cái gì đó",
    "một vật ",
    "hành động của ",
    "trạng thái của ",
    "quá trình của ",
    "một loại ",
    "để lại một ai đó",
    "một số lượng ",
    "thuộc về một ",
    "đừng ",
    "không thiếu một",
    "ngủ hơn là",
    "báo cáo việc",
    "có kiến thức về",
    "nhanh chóng để hiểu",
)

_STRAY_POS_PREFIX_RE = re.compile(r"^[nvadjrs]\.?\s+", re.IGNORECASE)


def normalize_vi_unicode(text: Any) -> str:
    """Fix legacy Google GTX combining marks (\\u0340/\\u0341) and normalize to NFC."""
    if not text:
        return ""
    s = str(text).replace("\u0340", "\u0300").replace("\u0341", "\u0301")
    return unicodedata.normalize("NFC", s)

_SHORT_ALLOWED_ASCII_VI = {
    "ba", "ban", "bao", "bay", "bi", "bo", "ca", "cam", "can", "cao", "cay", "cha",
    "chi", "cho", "chu", "co", "con", "cua", "cung", "da", "dan", "dau", "day", "de",
    "den", "di", "do", "don", "du", "em", "ga", "gan", "giao", "giu", "goi", "hai",
    "hang", "hay", "hoa", "hoc", "hoi", "ke", "ket", "khi", "kho", "khong", "la",
    "lam", "lan", "lau", "len", "lo", "loai", "lon", "luc", "ma", "mai", "mang", "mat",
    "may", "me", "moi", "mua", "muc", "muon", "nam", "nay", "nen", "ngay", "nghe",
    "nghi", "ngoai", "nha", "nhanh", "nhau", "nhieu", "nho", "nhu", "noi", "nuoc",
    "ong", "phai", "phan", "phong", "qua", "quan", "quay", "ra", "rat", "rieng", "roi",
    "rong", "sang", "sau", "se", "so", "song", "su", "ta", "tai", "tam", "tang", "tao",
    "tat", "tay", "ten", "tha", "thay", "the", "them", "theo", "thi", "thich", "thoi",
    "thu", "thuc", "thuong", "tien", "tim", "tin", "tinh", "to", "toi", "tot", "tra",
    "trai", "trang", "tren", "trong", "truoc", "tu", "tuan", "tui", "tuy", "va", "vai",
    "van", "vao", "vat", "ve", "vi", "viec", "viet", "vo", "voi", "vua", "vui", "xa",
    "xanh", "xay", "xe", "xem", "xin", "xuong", "yeu",
}


def validate_short_meaning_vi(
    short_vi: Any,
    word: str = "",
    meaning_vi: str = "",
) -> tuple[bool, list[str]]:
    """
    Validate a candidate short_meaning_vi (1-4 core Vietnamese words, <= 45 chars).
    Returns (is_valid, reasons).
    """
    reasons: list[str] = []
    s = re.sub(r"\s+", " ", normalize_vi_unicode(short_vi).strip()).strip(" .;")
    if not s:
        return False, ["empty"]
    if len(s) > 45:
        reasons.append("too_long_chars")
    if contains_cjk(s):
        reasons.append("contains_cjk")
    if contains_banned_trademark(s):
        reasons.append("banned_trademark")

    # Split glosses separated by ',' or ';' (allow up to 2 concise glosses, each 1-4 words, total <= 5 words)
    glosses = [g.strip() for g in re.split(r"[,;/]", s) if g.strip()]
    total_words = len(s.replace(",", " ").replace(";", " ").replace("/", " ").split())
    if total_words < 1 or total_words > 5:
        reasons.append("word_count_out_of_range")
    if any(len(g.split()) > 4 for g in glosses):
        reasons.append("gloss_too_many_words")

    low = s.lower()
    if _STRAY_POS_PREFIX_RE.match(low):
        reasons.append("stray_pos_prefix")
    if any(low.startswith(p) for p in _SHORT_GENERIC_BAD_PREFIXES):
        reasons.append("generic_definition_phrase")

    # Reject raw English echo
    clean_word = str(word or "").strip().lower()
    if clean_word and low == clean_word:
        reasons.append("english_echo")

    # Require Vietnamese diacritics OR recognized Vietnamese ASCII tokens (prevent raw English definitions)
    if not _VIET_DIACRITIC_RE.search(s):
        tokens = re.findall(r"[a-z]+", low)
        if not tokens or not all(t in _SHORT_ALLOWED_ASCII_VI for t in tokens):
            reasons.append("missing_vietnamese_diacritics")

    # Reject full-sentence long definition verbatim copy (> 4 words in meaning_vi)
    norm_meaning = re.sub(r"\s+", " ", str(meaning_vi or "").strip()).strip(" .;").lower()
    if norm_meaning and len(norm_meaning.split()) > 4 and low == norm_meaning:
        reasons.append("duplicates_long_meaning_vi")

    return (len(reasons) == 0), reasons
