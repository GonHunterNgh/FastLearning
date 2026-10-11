# Two-Tier Permanent Audio Cache Architecture

Hệ thống âm thanh sử dụng kiến trúc bộ nhớ đệm 2 tầng (Tier 1: LRU Client in-memory Blob URL, Tier 2: Server Local Disk MD5 MP3 vĩnh viễn không TTL) để tối ưu chi phí Azure Speech API và loại bỏ hoàn toàn độ trễ phát lại cho học viên.

## Status

Accepted

## Context

Azure Speech TTS tính chi phí theo ký tự và có độ trễ mạng khi phát lại từ vừa học. Việc tái sử dụng audio là yêu cầu tối quan trọng. Trước đây, tồn tại các vấn đề:
1. Độ trễ mạng khi lật thẻ nghe lại từ vừa phát.
2. Cơ chế xoá cache theo TTL (15 ngày) hoặc endpoint clean-cache làm mất dữ liệu mp3 đã trả phí.
3. Sự sai lệch giữa text tạo hash key và text đưa vào SSML (như để sót POS tag) gây poison cache vĩnh viễn.

## Decision

1. **Tier 1 (Client)**: Duy trì `Map<cacheKey, blobUrl>` (LRU 60 phần tử) tại frontend để replay tức thì (0ms).
2. **Tier 2 (Server)**: Lưu trữ file MP3 vĩnh viễn tại `cache/audio/<md5(voice:rate:text)>.mp3`. Loại bỏ hoàn toàn mọi cơ chế xoá cache TTL và endpoint clean-cache.
3. **Atomic Write**: Mọi file ghi đĩa dùng quy trình atomic write (`.tmp` rồi rename qua `os.replace`) để chống file MP3 bị cụt khi đứt kết nối hoặc sập tiến trình.
4. **SSML Parity**: Đồng nhất 100% logic tiền xử lý `clean_text_for_tts()` ở cả bước sinh hash key và bước tạo SSML.
5. **BYOK Namespace**: Custom key gắn hậu tố hash sha256 vào cache key; server key giữ nguyên hash chuẩn.
