import math
import os
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 1200, 630
CARD_W, CARD_H = 460, 330
CENTER_X = 870
CENTER_Y = 315

FONT_DIR = "/System/Library/Fonts/Supplemental"
try:
    font_brand = ImageFont.truetype(f"{FONT_DIR}/Arial Bold.ttf", 26)
    font_tag = ImageFont.truetype(f"{FONT_DIR}/Arial Bold.ttf", 15)
    font_h1 = ImageFont.truetype(f"{FONT_DIR}/Arial Bold.ttf", 48)
    font_h2 = ImageFont.truetype(f"{FONT_DIR}/Arial.ttf", 20)
    font_pill = ImageFont.truetype(f"{FONT_DIR}/Arial Bold.ttf", 15)
    font_url = ImageFont.truetype(f"{FONT_DIR}/Arial Bold.ttf", 17)

    font_card_term = ImageFont.truetype(f"{FONT_DIR}/Arial Bold.ttf", 46)
    font_card_ipa = ImageFont.truetype(f"{FONT_DIR}/Arial.ttf", 22)
    font_card_pos = ImageFont.truetype(f"{FONT_DIR}/Arial Bold.ttf", 16)
    font_card_audio = ImageFont.truetype(f"{FONT_DIR}/Arial Bold.ttf", 15)
    font_card_hint = ImageFont.truetype(f"{FONT_DIR}/Arial.ttf", 14)

    font_card_mean = ImageFont.truetype(f"{FONT_DIR}/Arial Bold.ttf", 26)
    font_card_ex = ImageFont.truetype(f"{FONT_DIR}/Arial Italic.ttf", 18)
    font_card_ex_vi = ImageFont.truetype(f"{FONT_DIR}/Arial.ttf", 16)
    font_btn = ImageFont.truetype(f"{FONT_DIR}/Arial Bold.ttf", 15)
except Exception as e:
    print("Fallback font due to:", e)
    font_brand = font_h1 = font_card_term = ImageFont.load_default()

def create_base_canvas():
    img = Image.new("RGBA", (W, H), (11, 15, 25, 255))

    # Top-right indigo glow
    glow1 = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    g1_draw = ImageDraw.Draw(glow1)
    g1_draw.ellipse([700, 60, 1150, 520], fill=(79, 70, 229, 65))
    glow1 = glow1.filter(ImageFilter.GaussianBlur(80))
    img = Image.alpha_composite(img, glow1)

    # Left-bottom violet glow
    glow2 = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    g2_draw = ImageDraw.Draw(glow2)
    g2_draw.ellipse([100, 350, 550, 700], fill=(139, 92, 246, 45))
    glow2 = glow2.filter(ImageFilter.GaussianBlur(90))
    img = Image.alpha_composite(img, glow2)

    draw = ImageDraw.Draw(img)

    # 1. Brand Logo Badge
    draw.rounded_rectangle([70, 65, 118, 113], radius=12, fill=(66, 85, 255, 255))
    draw.text((84, 70), "⚡", fill=(255, 255, 255, 255), font=font_brand)
    draw.text((132, 73), "QuizFast", fill=(255, 255, 255, 255), font=font_brand)

    # 2. Hero Headline
    draw.text((70, 160), "Học Nhanh Hơn,", fill=(255, 255, 255, 255), font=font_h1)
    draw.text((70, 220), "Nhớ Lâu Thật Sự.", fill=(99, 102, 241, 255), font=font_h1)

    # 3. Description (Truth in advertising, clear and jargon-free)
    desc_lines = [
        "Nền tảng học từ vựng tiếng Anh hiện đại với",
        "thẻ Flashcard 3D lật mượt mà, 4 giọng đọc AI bản xứ",
        "và hệ thống tự động nhắc ôn tập đúng hạn."
    ]
    y_text = 300
    for line in desc_lines:
        draw.text((70, y_text), line, fill=(148, 163, 184, 255), font=font_h2)
        y_text += 32

    # 4. Feature Pills
    pills = [
        ("🗂️ Thẻ 3D đa chiều", (99, 102, 241, 40), (129, 140, 248, 255)),
        ("🎙️ 4 giọng AI bản xứ", (16, 185, 129, 40), (52, 211, 153, 255)),
        ("🧠 Tự động nhắc ôn", (245, 158, 11, 40), (251, 191, 36, 255)),
    ]
    x_pill = 70
    for text, bg_col, text_col in pills:
        bbox = font_pill.getbbox(text)
        pw = (bbox[2] - bbox[0]) + 26
        ph = 36
        draw.rounded_rectangle([x_pill, 435, x_pill + pw, 435 + ph], radius=18, fill=bg_col, outline=text_col, width=1)
        draw.text((x_pill + 13, 442), text, fill=text_col, font=font_pill)
        x_pill += pw + 12

    # 5. Bottom domain
    draw.text((70, 525), "🌐 fastlearning.onrender.com", fill=(203, 213, 225, 255), font=font_url)

    return img

def create_card_front():
    card = Image.new("RGBA", (CARD_W, CARD_H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(card)

    draw.rounded_rectangle([0, 0, CARD_W - 1, CARD_H - 1], radius=22, fill=(255, 255, 255, 255), outline=(226, 232, 240, 255), width=2)

    # POS tag pill
    draw.rounded_rectangle([28, 24, 88, 54], radius=10, fill=(241, 245, 249, 255), outline=(203, 213, 225, 255), width=1)
    draw.text((42, 30), "noun", fill=(71, 85, 105, 255), font=font_card_pos)

    # Voice audio pill
    draw.rounded_rectangle([CARD_W - 165, 24, CARD_W - 28, 54], radius=10, fill=(238, 242, 255, 255), outline=(199, 210, 254, 255), width=1)
    draw.text((CARD_W - 152, 30), "🔊 Korobo US", fill=(79, 70, 229, 255), font=font_card_audio)

    # Word & IPA
    draw.text((40, 115), "journey", fill=(15, 23, 42, 255), font=font_card_term)
    draw.text((40, 178), "/ˈdʒɜː.ni/", fill=(100, 116, 139, 255), font=font_card_ipa)

    draw.line([30, 245, CARD_W - 30, 245], fill=(241, 245, 249, 255), width=1)
    draw.text((CARD_W // 2 - 105, 275), "👆 Chạm để lật xem giải nghĩa", fill=(148, 163, 184, 255), font=font_card_hint)

    return card

def create_card_back():
    card = Image.new("RGBA", (CARD_W, CARD_H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(card)

    draw.rounded_rectangle([0, 0, CARD_W - 1, CARD_H - 1], radius=22, fill=(255, 255, 255, 255), outline=(99, 102, 241, 180), width=2)

    draw.rounded_rectangle([28, 20, 120, 48], radius=8, fill=(238, 242, 255, 255))
    draw.text((38, 25), "ĐỊNH NGHĨA", fill=(67, 56, 202, 255), font=font_card_pos)

    draw.text((32, 68), "cuộc hành trình, chặng đường", fill=(15, 23, 42, 255), font=font_card_mean)

    draw.rounded_rectangle([28, 120, CARD_W - 28, 225], radius=14, fill=(248, 250, 252, 255), outline=(226, 232, 240, 255), width=1)
    draw.text((44, 134), "“Life is a journey, not a destination.”", fill=(30, 41, 59, 255), font=font_card_ex)
    draw.text((44, 175), "Cuộc sống là một hành trình, không phải đích đến.", fill=(100, 116, 139, 255), font=font_card_ex_vi)

    # Action buttons
    draw.rounded_rectangle([28, 250, CARD_W // 2 - 8, 305], radius=12, fill=(254, 242, 242, 255), outline=(254, 202, 202, 255), width=1)
    draw.text((CARD_W // 4 - 38, 268), "Chưa thuộc", fill=(220, 38, 38, 255), font=font_btn)

    draw.rounded_rectangle([CARD_W // 2 + 8, 250, CARD_W - 28, 305], radius=12, fill=(240, 253, 244, 255), outline=(187, 247, 208, 255), width=1)
    draw.text((3 * CARD_W // 4 - 24, 268), "Thuộc", fill=(22, 163, 74, 255), font=font_btn)

    return card

def project_card(card_img, angle_deg):
    rad = math.radians(angle_deg)
    cos_val = math.cos(rad)
    sin_val = math.sin(rad)

    is_back = cos_val < 0
    abs_cos = max(0.015, abs(cos_val))

    depth_factor = 28 * sin_val
    h_left = CARD_H + depth_factor
    h_right = CARD_H - depth_factor

    proj_w = CARD_W * abs_cos
    half_w = proj_w / 2.0

    x0, y0 = -half_w, -h_left / 2.0
    x1, y1 = half_w, -h_right / 2.0
    x2, y2 = half_w, h_right / 2.0
    x3, y3 = -half_w, h_left / 2.0

    src = card_img
    if is_back:
        src = src.transpose(Image.FLIP_LEFT_RIGHT)

    canvas_w = int(CARD_W + 60)
    canvas_h = int(CARD_H + 80)
    cx, cy = canvas_w / 2.0, canvas_h / 2.0

    pts = [
        (cx + x0, cy + y0),
        (cx + x1, cy + y1),
        (cx + x2, cy + y2),
        (cx + x3, cy + y3)
    ]

    flat_pts = [p for pt in pts for p in pt]
    transformed = src.transform((canvas_w, canvas_h), Image.QUAD, flat_pts, resample=Image.BICUBIC)

    tilt_darken = int((1.0 - abs_cos) * 85)
    if tilt_darken > 0:
        dark_layer = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, tilt_darken))
        r, g, b, a = transformed.split()
        dark_layer.putalpha(a)
        transformed = Image.alpha_composite(transformed, dark_layer)

    return transformed, is_back, abs_cos

def render_frame(base_bg, front_card, back_card, angle_deg):
    frame = base_bg.copy()

    rad = math.radians(angle_deg)
    cos_val = math.cos(rad)
    is_back = cos_val < 0
    active_card = back_card if is_back else front_card

    proj, _, abs_cos = project_card(active_card, angle_deg)
    pw, ph = proj.size

    shadow_w = int((CARD_W * abs_cos) * 0.9 + 20)
    shadow_h = 24
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    s_draw = ImageDraw.Draw(shadow)
    sx0 = CENTER_X - shadow_w // 2
    sy0 = CENTER_Y + CARD_H // 2 + 10
    s_draw.ellipse([sx0, sy0, sx0 + shadow_w, sy0 + shadow_h], fill=(0, 0, 0, int(110 * abs_cos)))
    shadow = shadow.filter(ImageFilter.GaussianBlur(16))
    frame = Image.alpha_composite(frame, shadow)

    paste_x = int(CENTER_X - pw / 2.0)
    paste_y = int(CENTER_Y - ph / 2.0)
    frame.paste(proj, (paste_x, paste_y), proj)

    return frame

base_bg = create_base_canvas()
front_card = create_card_front()
back_card = create_card_back()

# 1. Static High-Res PNG
cover_img = render_frame(base_bg, front_card, back_card, angle_deg=0)
cover_img.save("frontend/public/og-cover.png", "PNG", optimize=True)
cover_img.save("frontend/dist/og-cover.png", "PNG", optimize=True)

# 2. Smooth 3D flip GIF
def ease_in_out(t):
    return 0.5 * (1.0 - math.cos(math.pi * t))

angles = []
for _ in range(8):
    angles.append(0.0)
N_FLIP = 16
for i in range(1, N_FLIP):
    t = ease_in_out(i / N_FLIP)
    angles.append(t * 180.0)
for _ in range(10):
    angles.append(180.0)
for i in range(1, N_FLIP):
    t = ease_in_out(i / N_FLIP)
    angles.append(180.0 + t * 180.0)

GIF_W, GIF_H = 800, 420
durations = []
frames = []

for idx, ang in enumerate(angles):
    f = render_frame(base_bg, front_card, back_card, ang)
    f_small = f.resize((GIF_W, GIF_H), Image.Resampling.LANCZOS)
    bg_rgb = Image.new("RGB", (GIF_W, GIF_H), (11, 15, 25))
    bg_rgb.paste(f_small, (0, 0), f_small)
    paletted = bg_rgb.quantize(colors=256, method=Image.Quantize.FASTOCTREE)
    frames.append(paletted)
    if ang in (0.0, 180.0):
        durations.append(180)
    else:
        durations.append(55)

gif_path = "frontend/public/og-flip.gif"
frames[0].save(
    gif_path,
    save_all=True,
    append_images=frames[1:],
    duration=durations,
    loop=0,
    optimize=True
)
frames[0].save(
    "frontend/dist/og-flip.gif",
    save_all=True,
    append_images=frames[1:],
    duration=durations,
    loop=0,
    optimize=True
)
print("Assets updated successfully!")
