"""
Alias module for quizlet_scraper.
Provides backwards-compatible and convenient imports for scraper utilities.
"""
from services.quizlet_scraper import (
    QuizletScrapeResult,
    QuizletBlockedException,
    validate_quizlet_url,
    parse_quizlet_html,
    scrape_quizlet_url,
    clean_chinese_text,
    remove_chinese_characters,
    get_cached_quizlet_set,
    save_cached_quizlet_set,
    extract_quizlet_id,
)

__all__ = [
    "QuizletScrapeResult",
    "QuizletBlockedException",
    "validate_quizlet_url",
    "parse_quizlet_html",
    "scrape_quizlet_url",
    "clean_chinese_text",
    "remove_chinese_characters",
    "get_cached_quizlet_set",
    "save_cached_quizlet_set",
    "extract_quizlet_id",
]
