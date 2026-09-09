import azure.cognitiveservices.speech as speechsdk

# 1. Thay thông tin lấy từ mục "Keys and Endpoint"
SPEECH_KEY = "REDACTED_AZURE_KEY"
SPEECH_REGION = "southeastasia"  # Ví dụ: "eastus" hoặc "southeastasia"

# 2. Cấu hình dịch vụ
speech_config = speechsdk.SpeechConfig(subscription=SPEECH_KEY, region=SPEECH_REGION)

# Chọn giọng đọc tiếng Việt (vi-VN-HoaiMyNeural hoặc vi-VN-NamMinhNeural)
speech_config.speech_synthesis_voice_name = "en-US-JennyNeural"

# 3. Xuất trực tiếp ra file âm thanh .wav
audio_config = speechsdk.audio.AudioOutputConfig(filename="output.wav")
synthesizer = speechsdk.SpeechSynthesizer(speech_config=speech_config, audio_config=audio_config)

# 4. Nội dung cần đọc
text = "Xin chào, dịch vụ Azure Speech đã hoạt động thành công."

result = synthesizer.speak_text_async(text).get()

# 5. Kiểm tra kết quả
if result.reason == speechsdk.ResultReason.SynthesizingAudioCompleted:
    print("Thành công! File âm thanh đã được lưu thành output.wav")
elif result.reason == speechsdk.ResultReason.Canceled:
    cancellation_details = result.cancellation_details
    print(f"Thất bại: {cancellation_details.reason}")
    if cancellation_details.error_details:
        print(f"Chi tiết lỗi: {cancellation_details.error_details}")


