# Two-Tier Permanent Audio Cache Architecture

Hệ thống âm thanh sử dụng kiến trúc bộ nhớ đệm 2 tầng (Tier 1: Client in-memory LRU Blob URL + IndexedDB, Tier 2: Server Local Disk MD5 MP3 vĩnh viễn không TTL kết hợp Nginx `X-Accel-Redirect`) để tối ưu chi phí tổng hợp giọng nói (Kokoro-82M / optional fallback) và loại bỏ hoàn toàn độ trễ phát lại cho học viên.

## Status

Accepted (Updated for Server-side Kokoro-82M)

## Context

Tổng hợp TTS có chi phí tính toán và độ trễ mạng khi phát lại từ vừa học. Việc tái sử dụng audio là yêu cầu tối quan trọng. Trước đây, tồn tại các vấn đề:
1. Độ trễ mạng khi lật thẻ nghe lại từ vừa phát.
2. Cơ chế xoá cache theo TTL hoặc endpoint clean-cache làm mất dữ liệu MP3 đã render sẵn.
3. Sự sai lệch giữa text tạo hash key và text đưa vào bộ tổng hợp (như để sót POS tag) gây poison cache vĩnh viễn.

## Decision

1. **Tier 1 (Client)**: Duy trì `Map<cacheKey, blobUrl>` (LRU 60 phần tử) + IndexedDB tại frontend để replay tức thì (0ms).
2. **Tier 2 (Server)**: Lưu trữ file MP3 vĩnh viễn tại `cache/audio/<md5(voice:rate:text)>.mp3` và phân phối qua Nginx `X-Accel-Redirect`. Loại bỏ hoàn toàn mọi cơ chế xoá cache TTL và endpoint clean-cache.
3. **Atomic Write**: Mọi file ghi đĩa dùng quy trình atomic write (`.tmp` rồi rename qua `os.replace`) để chống file MP3 bị cụt khi đứt kết nối hoặc sập tiến trình.
4. **Normalization Parity**: Đồng nhất 100% logic tiền xử lý `clean_text_for_tts()` ở cả bước sinh hash key và bước tổng hợp TTS.
5. **BYOK Namespace**: Custom provider key gắn hậu tố hash sha256 vào cache key; server key giữ nguyên hash chuẩn.
