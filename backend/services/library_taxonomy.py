"""Canonical Vocabulary Library Taxonomies, Track Metadata, and Legal Attribution.

Single source of truth shared by backend/routes/library_routes.py and
backend/tools/vocab_pipeline/.
"""

TRACK_META = [
    {
        "id": "essential_1000",
        "title": "1000 Từ Thiết Yếu",
        "shortTitle": "1000 Thiết yếu",
        "description": "1.000 từ thông dụng nhất từ NGSL 1.2 chia 40 bộ × 25 từ theo tần suất, kèm lọc 16 chủ đề đời sống.",
        "cardPerSet": 25,
        "badge": "A1–A2",
        "order": 1,
    },
    {
        "id": "toeic_lesson",
        "title": "TOEIC 50 Bài Theo Chủ Đề",
        "shortTitle": "TOEIC 50 Bài",
        "description": "50 bài học × 12 từ chia 10 khối chủ đề công sở & kinh doanh chuẩn cấu trúc TOEIC.",
        "cardPerSet": 12,
        "badge": "TOEIC 600+",
        "order": 2,
    },
    {
        "id": "toeic_core",
        "title": "TOEIC Core (TSL)",
        "shortTitle": "TOEIC Core",
        "description": "1.200 từ lõi TOEIC Service List chia 40 bộ × 30 từ — phủ tới 99% bài thi TOEIC khi ghép cùng NGSL.",
        "cardPerSet": 30,
        "badge": "TOEIC 750+",
        "order": 3,
    },
    {
        "id": "essential_3000",
        "title": "3000 Từ Thiết Yếu (NGSL)",
        "shortTitle": "3000 Thiết yếu",
        "description": "Toàn bộ 2.809 từ cốt lõi NGSL 1.2 chia 94 bộ × 30 từ (tự động kế thừa tiến độ từ 1000 Thiết yếu).",
        "cardPerSet": 30,
        "badge": "A1–B2",
        "order": 4,
    },
    {
        "id": "academic_nawl",
        "title": "IELTS Học Thuật Nền (NAWL)",
        "shortTitle": "IELTS Học thuật",
        "description": "963 từ học thuật NAWL chia 33 bộ × 30 từ, gắn nhãn phân nhóm AWL cho IELTS Academic.",
        "cardPerSet": 30,
        "badge": "B2–C1",
        "order": 5,
    },
    {
        "id": "ielts_topic",
        "title": "IELTS Theo 24 Chủ Đề",
        "shortTitle": "IELTS 24 Chủ đề",
        "description": "Tuyển chọn từ vựng trọng tâm cho 24 chủ đề thi IELTS Speaking & Writing.",
        "cardPerSet": 30,
        "badge": "IELTS 6.5–8.0",
        "order": 6,
    },
]

ESSENTIAL_1000_TOPICS = [
    {"id": "daily_life", "label": "Đời sống hàng ngày", "en": "Daily Life"},
    {"id": "family_people", "label": "Gia đình & Con người", "en": "Family & People"},
    {"id": "home_living", "label": "Nhà cửa & Sinh hoạt", "en": "Home & Living"},
    {"id": "food_dining", "label": "Ẩm thực & Ăn uống", "en": "Food & Dining"},
    {"id": "school_learning", "label": "Trường học & Học tập", "en": "School & Learning"},
    {"id": "work_office", "label": "Công việc & Văn phòng", "en": "Work & Office"},
    {"id": "travel_transport", "label": "Đi lại & Du lịch", "en": "Travel & Transport"},
    {"id": "health_body", "label": "Cơ thể & Sức khỏe", "en": "Health & Body"},
    {"id": "shopping_money", "label": "Mua sắm & Tiền bạc", "en": "Shopping & Money"},
    {"id": "time_numbers", "label": "Thời gian & Số lượng", "en": "Time & Numbers"},
    {"id": "nature_weather", "label": "Thiên nhiên & Thời tiết", "en": "Nature & Weather"},
    {"id": "tech_media", "label": "Công nghệ & Truyền thông", "en": "Tech & Media"},
    {"id": "hobbies_sport", "label": "Sở thích & Thể thao", "en": "Hobbies & Sport"},
    {"id": "feelings_character", "label": "Cảm xúc & Tính cách", "en": "Feelings & Character"},
    {"id": "society_law", "label": "Xã hội & Pháp luật", "en": "Society & Law"},
    {"id": "core_actions_connectors", "label": "Động từ lõi & Từ nối", "en": "Core Actions & Connectors"},
]

IELTS_TOPICS = [
    {"id": "ielts_01_education", "no": 1, "en": "Education", "vi": "Giáo dục"},
    {"id": "ielts_02_work_careers", "no": 2, "en": "Work & Careers", "vi": "Công việc & nghề nghiệp"},
    {"id": "ielts_03_health", "no": 3, "en": "Health & Mental Health", "vi": "Sức khỏe"},
    {"id": "ielts_04_environment", "no": 4, "en": "Environment & Climate Change", "vi": "Môi trường"},
    {"id": "ielts_05_technology", "no": 5, "en": "Technology & AI", "vi": "Công nghệ"},
    {"id": "ielts_06_media", "no": 6, "en": "Media, Advertising & Social Media", "vi": "Truyền thông"},
    {"id": "ielts_07_crime_law", "no": 7, "en": "Crime, Law & Punishment", "vi": "Tội phạm & luật"},
    {"id": "ielts_08_government", "no": 8, "en": "Government, Politics & Society", "vi": "Chính phủ & xã hội"},
    {"id": "ielts_09_economy", "no": 9, "en": "Economy, Money & Business", "vi": "Kinh tế & kinh doanh"},
    {"id": "ielts_10_transport", "no": 10, "en": "Transport & Traffic", "vi": "Giao thông"},
    {"id": "ielts_11_cities", "no": 11, "en": "Cities, Housing & Urbanisation", "vi": "Đô thị & nhà ở"},
    {"id": "ielts_12_travel", "no": 12, "en": "Travel, Tourism & Culture", "vi": "Du lịch & văn hóa"},
    {"id": "ielts_13_family", "no": 13, "en": "Family, Children & Relationships", "vi": "Gia đình"},
    {"id": "ielts_14_food", "no": 14, "en": "Food, Nutrition & Agriculture", "vi": "Ẩm thực & nông nghiệp"},
    {"id": "ielts_15_sport", "no": 15, "en": "Sport, Leisure & Hobbies", "vi": "Thể thao & giải trí"},
    {"id": "ielts_16_arts", "no": 16, "en": "Arts, Books, Film & Music", "vi": "Nghệ thuật"},
    {"id": "ielts_17_science", "no": 17, "en": "Science, Research & Space", "vi": "Khoa học"},
    {"id": "ielts_18_language", "no": 18, "en": "Language, Communication & Culture", "vi": "Ngôn ngữ & giao tiếp"},
    {"id": "ielts_19_globalisation", "no": 19, "en": "Globalisation & International Development", "vi": "Toàn cầu hóa"},
    {"id": "ielts_20_nature", "no": 20, "en": "Animals, Nature & Conservation", "vi": "Động vật & thiên nhiên"},
    {"id": "ielts_21_energy", "no": 21, "en": "Energy & Natural Resources", "vi": "Năng lượng & tài nguyên"},
    {"id": "ielts_22_history", "no": 22, "en": "History, Heritage & Museums", "vi": "Lịch sử & di sản"},
    {"id": "ielts_23_shopping", "no": 23, "en": "Shopping, Fashion & Consumerism", "vi": "Mua sắm & thời trang"},
    {"id": "ielts_24_personality", "no": 24, "en": "Personality, Emotions & Wellbeing", "vi": "Tính cách & cảm xúc"},
]

TOEIC_UNITS = [
    {"id": "unit_01", "range": "Bài 1–5", "en": "General Business", "vi": "Kinh doanh tổng quát"},
    {"id": "unit_02", "range": "Bài 6–10", "en": "Office Issues", "vi": "Vấn đề văn phòng"},
    {"id": "unit_03", "range": "Bài 11–15", "en": "Personnel", "vi": "Nhân sự"},
    {"id": "unit_04", "range": "Bài 16–20", "en": "Purchasing", "vi": "Mua sắm & mua hàng"},
    {"id": "unit_05", "range": "Bài 21–25", "en": "Financing & Budgeting", "vi": "Tài chính & ngân sách"},
    {"id": "unit_06", "range": "Bài 26–30", "en": "Management Issues", "vi": "Quản trị"},
    {"id": "unit_07", "range": "Bài 31–35", "en": "Restaurants & Events", "vi": "Nhà hàng & sự kiện"},
    {"id": "unit_08", "range": "Bài 36–40", "en": "Travel", "vi": "Du lịch & di chuyển"},
    {"id": "unit_09", "range": "Bài 41–45", "en": "Entertainment", "vi": "Giải trí"},
    {"id": "unit_10", "range": "Bài 46–50", "en": "Health", "vi": "Sức khỏe"},
]

TOEIC_LESSONS = [
    # Unit 1: General Business
    {"lesson_no": 1, "unit_id": "unit_01", "unit_label": "General Business — Kinh doanh tổng quát", "en": "Contracts", "vi": "Hợp đồng"},
    {"lesson_no": 2, "unit_id": "unit_01", "unit_label": "General Business — Kinh doanh tổng quát", "en": "Marketing", "vi": "Tiếp thị"},
    {"lesson_no": 3, "unit_id": "unit_01", "unit_label": "General Business — Kinh doanh tổng quát", "en": "Warranties", "vi": "Bảo hành"},
    {"lesson_no": 4, "unit_id": "unit_01", "unit_label": "General Business — Kinh doanh tổng quát", "en": "Business Planning", "vi": "Kế hoạch kinh doanh"},
    {"lesson_no": 5, "unit_id": "unit_01", "unit_label": "General Business — Kinh doanh tổng quát", "en": "Conferences", "vi": "Hội nghị"},
    # Unit 2: Office Issues
    {"lesson_no": 6, "unit_id": "unit_02", "unit_label": "Office Issues — Vấn đề văn phòng", "en": "Computers", "vi": "Máy tính"},
    {"lesson_no": 7, "unit_id": "unit_02", "unit_label": "Office Issues — Vấn đề văn phòng", "en": "Office Technology", "vi": "Công nghệ văn phòng"},
    {"lesson_no": 8, "unit_id": "unit_02", "unit_label": "Office Issues — Vấn đề văn phòng", "en": "Office Procedures", "vi": "Quy trình văn phòng"},
    {"lesson_no": 9, "unit_id": "unit_02", "unit_label": "Office Issues — Vấn đề văn phòng", "en": "Electronics", "vi": "Thiết bị điện tử"},
    {"lesson_no": 10, "unit_id": "unit_02", "unit_label": "Office Issues — Vấn đề văn phòng", "en": "Correspondence", "vi": "Thư tín"},
    # Unit 3: Personnel
    {"lesson_no": 11, "unit_id": "unit_03", "unit_label": "Personnel — Nhân sự", "en": "Job Advertising & Recruiting", "vi": "Tuyển dụng"},
    {"lesson_no": 12, "unit_id": "unit_03", "unit_label": "Personnel — Nhân sự", "en": "Applying & Interviewing", "vi": "Ứng tuyển & phỏng vấn"},
    {"lesson_no": 13, "unit_id": "unit_03", "unit_label": "Personnel — Nhân sự", "en": "Hiring & Training", "vi": "Tuyển & đào tạo"},
    {"lesson_no": 14, "unit_id": "unit_03", "unit_label": "Personnel — Nhân sự", "en": "Salaries & Benefits", "vi": "Lương & phúc lợi"},
    {"lesson_no": 15, "unit_id": "unit_03", "unit_label": "Personnel — Nhân sự", "en": "Promotions, Pensions & Awards", "vi": "Thăng chức, lương hưu & khen thưởng"},
    # Unit 4: Purchasing
    {"lesson_no": 16, "unit_id": "unit_04", "unit_label": "Purchasing — Mua sắm & mua hàng", "en": "Shopping", "vi": "Mua sắm"},
    {"lesson_no": 17, "unit_id": "unit_04", "unit_label": "Purchasing — Mua sắm & mua hàng", "en": "Ordering Supplies", "vi": "Đặt vật tư"},
    {"lesson_no": 18, "unit_id": "unit_04", "unit_label": "Purchasing — Mua sắm & mua hàng", "en": "Shipping", "vi": "Vận chuyển"},
    {"lesson_no": 19, "unit_id": "unit_04", "unit_label": "Purchasing — Mua sắm & mua hàng", "en": "Invoices", "vi": "Hóa đơn"},
    {"lesson_no": 20, "unit_id": "unit_04", "unit_label": "Purchasing — Mua sắm & mua hàng", "en": "Inventory", "vi": "Tồn kho"},
    # Unit 5: Financing & Budgeting
    {"lesson_no": 21, "unit_id": "unit_05", "unit_label": "Financing & Budgeting — Tài chính & ngân sách", "en": "Banking", "vi": "Ngân hàng"},
    {"lesson_no": 22, "unit_id": "unit_05", "unit_label": "Financing & Budgeting — Tài chính & ngân sách", "en": "Accounting", "vi": "Kế toán"},
    {"lesson_no": 23, "unit_id": "unit_05", "unit_label": "Financing & Budgeting — Tài chính & ngân sách", "en": "Investments", "vi": "Đầu tư"},
    {"lesson_no": 24, "unit_id": "unit_05", "unit_label": "Financing & Budgeting — Tài chính & ngân sách", "en": "Taxes", "vi": "Thuế"},
    {"lesson_no": 25, "unit_id": "unit_05", "unit_label": "Financing & Budgeting — Tài chính & ngân sách", "en": "Financial Statements", "vi": "Báo cáo tài chính"},
    # Unit 6: Management Issues
    {"lesson_no": 26, "unit_id": "unit_06", "unit_label": "Management Issues — Quản trị", "en": "Property & Departments", "vi": "Tài sản & phòng ban"},
    {"lesson_no": 27, "unit_id": "unit_06", "unit_label": "Management Issues — Quản trị", "en": "Board Meetings & Committees", "vi": "Họp HĐQT & ủy ban"},
    {"lesson_no": 28, "unit_id": "unit_06", "unit_label": "Management Issues — Quản trị", "en": "Quality Control", "vi": "Kiểm soát chất lượng"},
    {"lesson_no": 29, "unit_id": "unit_06", "unit_label": "Management Issues — Quản trị", "en": "Product Development", "vi": "Phát triển sản phẩm"},
    {"lesson_no": 30, "unit_id": "unit_06", "unit_label": "Management Issues — Quản trị", "en": "Renting & Leasing", "vi": "Thuê & cho thuê"},
    # Unit 7: Restaurants & Events
    {"lesson_no": 31, "unit_id": "unit_07", "unit_label": "Restaurants & Events — Nhà hàng & sự kiện", "en": "Selecting a Restaurant", "vi": "Chọn nhà hàng"},
    {"lesson_no": 32, "unit_id": "unit_07", "unit_label": "Restaurants & Events — Nhà hàng & sự kiện", "en": "Eating Out", "vi": "Ăn ngoài"},
    {"lesson_no": 33, "unit_id": "unit_07", "unit_label": "Restaurants & Events — Nhà hàng & sự kiện", "en": "Ordering Lunch", "vi": "Gọi bữa trưa"},
    {"lesson_no": 34, "unit_id": "unit_07", "unit_label": "Restaurants & Events — Nhà hàng & sự kiện", "en": "Cooking as a Career", "vi": "Nghề đầu bếp"},
    {"lesson_no": 35, "unit_id": "unit_07", "unit_label": "Restaurants & Events — Nhà hàng & sự kiện", "en": "Events", "vi": "Sự kiện"},
    # Unit 8: Travel
    {"lesson_no": 36, "unit_id": "unit_08", "unit_label": "Travel — Du lịch & di chuyển", "en": "General Travel", "vi": "Du lịch nói chung"},
    {"lesson_no": 37, "unit_id": "unit_08", "unit_label": "Travel — Du lịch & di chuyển", "en": "Airlines", "vi": "Hàng không"},
    {"lesson_no": 38, "unit_id": "unit_08", "unit_label": "Travel — Du lịch & di chuyển", "en": "Trains", "vi": "Tàu hỏa"},
    {"lesson_no": 39, "unit_id": "unit_08", "unit_label": "Travel — Du lịch & di chuyển", "en": "Hotels", "vi": "Khách sạn"},
    {"lesson_no": 40, "unit_id": "unit_08", "unit_label": "Travel — Du lịch & di chuyển", "en": "Car Rentals", "vi": "Thuê xe"},
    # Unit 9: Entertainment
    {"lesson_no": 41, "unit_id": "unit_09", "unit_label": "Entertainment — Giải trí", "en": "Movies", "vi": "Phim ảnh"},
    {"lesson_no": 42, "unit_id": "unit_09", "unit_label": "Entertainment — Giải trí", "en": "Theater", "vi": "Sân khấu"},
    {"lesson_no": 43, "unit_id": "unit_09", "unit_label": "Entertainment — Giải trí", "en": "Music", "vi": "Âm nhạc"},
    {"lesson_no": 44, "unit_id": "unit_09", "unit_label": "Entertainment — Giải trí", "en": "Museums", "vi": "Bảo tàng"},
    {"lesson_no": 45, "unit_id": "unit_09", "unit_label": "Entertainment — Giải trí", "en": "Media", "vi": "Truyền thông"},
    # Unit 10: Health
    {"lesson_no": 46, "unit_id": "unit_10", "unit_label": "Health — Sức khỏe", "en": "Doctor's Office", "vi": "Phòng khám bác sĩ"},
    {"lesson_no": 47, "unit_id": "unit_10", "unit_label": "Health — Sức khỏe", "en": "Dentist's Office", "vi": "Phòng khám nha"},
    {"lesson_no": 48, "unit_id": "unit_10", "unit_label": "Health — Sức khỏe", "en": "Health Insurance", "vi": "Bảo hiểm y tế"},
    {"lesson_no": 49, "unit_id": "unit_10", "unit_label": "Health — Sức khỏe", "en": "Hospitals", "vi": "Bệnh viện"},
    {"lesson_no": 50, "unit_id": "unit_10", "unit_label": "Health — Sức khỏe", "en": "Pharmacy", "vi": "Nhà thuốc"},
]

ATTRIBUTION_SOURCES = [
    {
        "name": "NGSL 1.2 / NAWL / TSL (New General Service List Project)",
        "authors": "Charles Browne, Brent Culligan & Joseph Phillips",
        "license": "CC BY-SA 4.0",
        "url": "https://www.newgeneralservicelist.com/",
        "usage": "Xương sống danh sách từ cốt lõi (Essential 1000/3000, Academic NAWL, TOEIC TSL) và thứ hạng tần suất.",
    },
    {
        "name": "Word Atlas",
        "authors": "Word Atlas Contributors",
        "license": "CC BY 4.0",
        "url": "https://github.com/designfuchen/word-atlas",
        "usage": "Khung tham chiếu chủ đề IELTS, CEFR, collocations và hồ ứng viên đã qua lọc duyệt (không dùng nội dung tiếng Trung).",
    },
    {
        "name": "Open English WordNet / Princeton WordNet",
        "authors": "Global WordNet Association & Princeton University",
        "license": "CC BY 4.0",
        "url": "https://en-word.net/",
        "usage": "Mỏ neo ngữ nghĩa tiếng Anh phục vụ biên soạn định nghĩa ngắn gọn cho người học.",
    },
    {
        "name": "ECDICT",
        "authors": "skywind3000",
        "license": "MIT",
        "url": "https://github.com/skywind3000/ECDICT",
        "usage": "Bảng đối chiếu loại từ (POS), tần suất BNC/FRQ và ngữ nghĩa tiếng Anh tham khảo.",
    },
    {
        "name": "ipa-dict",
        "authors": "open-dict-data contributors",
        "license": "MIT",
        "url": "https://github.com/open-dict-data/ipa-dict",
        "usage": "Phiên âm quốc tế IPA (chuẩn Anh-Anh RP en_UK và dự phòng Anh-Mỹ en_US).",
    },
    {
        "name": "Wikimedia Commons & English Wiktionary Audio",
        "authors": "Wikimedia Commons & Wiktionary Contributors (incl. Peter Isotalo, Lingua Libre)",
        "license": "CC BY-SA 3.0 / 4.0, CC0 & Public domain (tùy tệp)",
        "url": "https://commons.wikimedia.org/",
        "usage": "Bản ghi âm giọng người bản xứ cho 44 âm vị IPA (xem tác giả và giấy phép từng tệp IPA tại /audio/ipa/ATTRIBUTION.md) và bản ghi âm từ đơn tiếng Anh tải trực tiếp từ Wikimedia Commons / English Wiktionary theo giấy phép gốc của từng tệp trên commons.wikimedia.org.",
    },
    {
        "name": "Nghĩa tiếng Việt & Câu ví dụ song ngữ QuizFast",
        "authors": "QuizFast Original Content",
        "license": "QuizFast Original",
        "url": "",
        "usage": "Định nghĩa tiếng Việt, câu ví dụ tiếng Anh/tiếng Việt được biên soạn độc lập (có hỗ trợ gợi ý từ AI), không sao chép từ điển hay sách thương mại.",
    },
]

SHARE_ALIKE_NOTICE = (
    "Các danh sách từ gốc thuộc họ NGSL / NAWL / TSL được sử dụng theo giấy phép CC BY-SA 4.0. "
    "Mỗi mục từ trong hệ thống lưu tách biệt trường source_attribution khỏi phần biên soạn tiếng Việt "
    "và câu ví dụ độc lập của QuizFast để đảm bảo minh bạch bản quyền và tuân thủ ShareAlike khi chia sẻ danh sách từ."
)
