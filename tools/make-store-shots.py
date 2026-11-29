#!/usr/bin/env python3
"""더코 — App Store 스토어 스크린샷 (1290×2796 · iPhone 6.7")

  python3 tools/make-store-shots.py [rawDir] [outDir]

· raw/*.png : test/store-shots.mjs 가 라이브 앱에서 그대로 찍은 화면(1290×2796)
· 결과물    : 앱 화면 그대로(자르지 않음) + 화면 아래 빈 자리에 한 줄 소개.
              앱 배경이 짙은 그라데이션이라 소개 글을 아래에 얹으면 한 장처럼 보인다.
              소개 글은 앱 화면을 가리지 않는다(내용이 끝난 아래쪽 여백에만 놓는다).
"""
import os
import sys
from PIL import Image, ImageDraw, ImageFont, ImageStat

RAW = sys.argv[1] if len(sys.argv) > 1 else 'store-assets/raw'
OUT = sys.argv[2] if len(sys.argv) > 2 else 'store-assets/iphone-6.7'
FONT_BOLD = '/workspace/work/fonts/Pretendard-Bold.ttf'
FONT_MED = '/workspace/work/fonts/Pretendard-Medium.ttf'

W, H = 1290, 2796
CREAM = (246, 239, 226)
GOLD = (232, 200, 122)
SAND = (170, 158, 136)

SHOTS = [
    ('01-home.png', '영화 300문제를 한 문제씩', '명대사 250 · 명장면 50, 253편의 영화'),
    ('02-quote.png', '이 대사, 어느 영화였더라', '명대사만 읽고 영화를 맞히는 4지선다'),
    ('03-scene.png', '장면만 보고 대사를 맞힙니다', '기억 속 영화를 다시 떠올리는 문제'),
    ('04-room4.png', '넷이서 같은 문제로 겨루기', '방 코드 하나로 최대 4명, 실시간 대결'),
    ('05-sudden.png', '15초, 목숨 세 개', '틀리면 바로 끝나는 서든데스'),
]


def content_bottom(img):
    """화면에서 내용이 끝나는 높이 — 아래쪽 빈 자리를 찾는다."""
    g = img.convert('L')
    w, h = g.size
    for y in range(h - 1, 0, -4):
        st = ImageStat.Stat(g.crop((0, y, w, y + 1)))
        if st.stddev[0] > 10 or (st.extrema[0][1] - st.extrema[0][0]) > 45:
            return y
    return h // 2


def caption_block(draw, caption, sub, top, bottom):
    area = max(0, bottom - top)
    cap_size = 88
    while cap_size > 52:
        f_cap = ImageFont.truetype(FONT_BOLD, cap_size)
        if draw.textlength(caption, font=f_cap) <= W - 200:
            break
        cap_size -= 2
    f_cap = ImageFont.truetype(FONT_BOLD, cap_size)
    f_sub = ImageFont.truetype(FONT_MED, 42)
    f_brand = ImageFont.truetype(FONT_MED, 34)

    gap1, gap2 = 54, 78
    block_h = 34 + gap1 + cap_size + gap2 + 42
    y = top + max(0, (area - block_h) // 2)

    def center(text, font, yy, fill):
        tw = draw.textlength(text, font=font)
        draw.text(((W - tw) / 2, yy), text, font=font, fill=fill)

    center('더코', f_brand, y, GOLD)
    center(caption, f_cap, y + 34 + gap1, CREAM)
    center(sub, f_sub, y + 34 + gap1 + cap_size + gap2, SAND)


def compose(raw_path, caption, sub):
    img = Image.open(raw_path).convert('RGB')
    if img.size != (W, H):
        img = img.resize((W, H), Image.LANCZOS)

    end = content_bottom(img)
    top = min(end + 90, H - 380)
    caption_block(ImageDraw.Draw(img), caption, sub, top, H - 120)
    return img


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, cap, sub in SHOTS:
        src = os.path.join(RAW, name)
        if not os.path.exists(src):
            print('건너뜀(없음):', src)
            continue
        out = os.path.join(OUT, name)
        compose(src, cap, sub).save(out, 'PNG')
        print('만듦', out)


if __name__ == '__main__':
    main()
