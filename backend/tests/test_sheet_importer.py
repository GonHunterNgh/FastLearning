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

@pytest.mark.asyncio
async def test_sheet_fetch_error_does_not_expose_private_details(monkeypatch):
    import services.sheet_service as ss

    private_details = ("private-db.internal", "10.23.45.67", "fake-password-123")

    def mock_fetch(url):
        raise RuntimeError("connection failed: " + " ".join(private_details))

    monkeypatch.setattr(ss, "_fetch_url_sync", mock_fetch)

    with pytest.raises(ValueError) as exc:
        await parse_google_sheet_url("https://docs.google.com/spreadsheets/d/test-sheet/edit")

    message = str(exc.value)
    assert "Không thể đọc Google Sheet" in message
    assert "Vui lòng đảm bảo Sheet đã được bật chia sẻ 'Bất kỳ ai có liên kết đều có thể xem'." in message
    for detail in private_details:
        assert detail not in message
    assert "connection failed" not in message

@pytest.mark.asyncio
async def test_sheet_title_heuristics(monkeypatch):
    import services.sheet_service as ss

    test_url = "https://docs.google.com/spreadsheets/d/12FclRpt7-Rrs0Ctvj3FxT0GQexwcwpy_ryUbuqciYTw/edit"
    sample_sheet_html = '''
    <html>
        <body>
            <ul id="sheet-menu"><li><a href="#gid=0">Tab 1</a></li></ul>
        </body>
    </html>
    '''
    # CSV content with STT (1), Status (Đã học), Date (12/10), Topic Title, and Quizlet URL
    sample_csv = '''"1","Đã học","12/10","Unit 5: Sustainable Future","https://quizlet.com/999/unit-5"
"2","TRUE","","IELTS Vocabulary Topic Technology","https://quizlet.com/888/tech"
'''
    def mock_fetch(url):
        if "htmlview" in url:
            return sample_sheet_html
        return sample_csv

    monkeypatch.setattr(ss, "_fetch_url_sync", mock_fetch)

    result = await parse_google_sheet_url(test_url)
    assert result["success"] is True
    assert len(result["items"]) == 2
    assert result["items"][0]["title"] == "Unit 5: Sustainable Future"
    assert result["items"][1]["title"] == "IELTS Vocabulary Topic Technology"
