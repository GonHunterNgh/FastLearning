import pytest
from services.quizlet_scraper import clean_chinese_text, remove_chinese_characters, parse_quizlet_html
from services.scraper import clean_chinese_text as alias_clean, remove_chinese_characters as alias_remove

def test_clean_chinese_characters_basic():
    # String from task requirement
    input_str = "sự联系, mối qua lại"
    expected = "sự, mối qua lại"
    assert clean_chinese_text(input_str) == expected
    assert remove_chinese_characters(input_str) == expected
    assert alias_clean(input_str) == expected
    assert alias_remove(input_str) == expected

def test_clean_chinese_characters_various_patterns():
    assert clean_chinese_text("học tập 学习") == "học tập"
    assert clean_chinese_text("hello 你好 world") == "hello world"
    assert clean_chinese_text("sự liên lạc, 联系") == "sự liên lạc"
    assert clean_chinese_text("abandon (v) 放松 - to leave behind") == "abandon (v) - to leave behind"
    assert clean_chinese_text("  你好，世界  ") == ""
    assert clean_chinese_text(None) == ""
    assert clean_chinese_text("") == ""
    assert clean_chinese_text("Pure English text") == "Pure English text"
    assert clean_chinese_text("Tiếng Việt có dấu chuẩn 100%") == "Tiếng Việt có dấu chuẩn 100%"

def test_parse_quizlet_html_cleans_chinese_characters():
    html_sample = """
    <html>
      <head><title>English Set | Quizlet</title></head>
      <body>
        <script id="__NEXT_DATA__" type="application/json">
        {
          "props": {
            "pageProps": {
              "setTitle": "Test Set",
              "dehydratedReduxStateKey": {
                "studyModesCommon": {
                  "studiableData": {
                    "studiableItems": [
                      {
                        "cardSides": [
                          { "label": "word", "media": [{ "plainText": "contact" }] },
                          { "label": "definition", "media": [{ "plainText": "sự联系, mối qua lại" }] }
                        ]
                      }
                    ]
                  }
                }
              }
            }
          }
        }
        </script>
      </body>
    </html>
    """
    result = parse_quizlet_html(html_sample)
    assert result.count == 1
    assert result.terms[0]["term"] == "contact"
    assert result.terms[0]["definition"] == "sự, mối qua lại"
