import pytest
from services.sheet_service import parse_google_sheet_url

@pytest.mark.asyncio
async def test_parse_google_sheet_url(monkeypatch):
    test_url = "https://docs.google.com/spreadsheets/d/12FclRpt7-Rrs0Ctvj3FxT0GQexwcwpy_ryUbuqciYTw/edit?usp=sharing"
    sample_sheet_html = '''
    <html>
        <body>
            <ul id="sheet-menu">
                <li><a href="#gid=0">IELTS Vocabulary</a></li>
            </ul>
            <div id="0">
                <table>
                    <tr><td>Lesson 1: Technology</td><td>https://quizlet.com/vn/123456789/lesson-1-flash-cards/</td></tr>
                    <tr><td>Lesson 2: Environment</td><td>https://quizlet.com/vn/987654321/lesson-2-flash-cards/</td></tr>
                </table>
            </div>
        </body>
    </html>
    '''
    import services.sheet_service as ss
    monkeypatch.setattr(ss, "_fetch_url_sync", lambda url: sample_sheet_html)

    result = await parse_google_sheet_url(test_url)
    
    assert result["success"] is True
    assert result["sheetId"] == "12FclRpt7-Rrs0Ctvj3FxT0GQexwcwpy_ryUbuqciYTw"
    assert len(result["items"]) > 0
    
    # Check that items contain quizlet links
    first_item = result["items"][0]
    assert "quizletUrl" in first_item
    assert "quizlet.com" in first_item["quizletUrl"]
    assert len(first_item["title"]) > 0
    print(f"Total items found in test sheet: {len(result['items'])}")

@pytest.mark.asyncio
async def test_parse_invalid_google_sheet_url():
    with pytest.raises(ValueError) as exc:
        await parse_google_sheet_url("https://invalid-url.com")
    assert "không hợp lệ" in str(exc.value)
