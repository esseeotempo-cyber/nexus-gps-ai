from pathlib import Path
from PIL import Image, ImageDraw

BG = (27, 33, 69, 255)      # #1b2145
CYAN = (47, 220, 242, 255)  # #2fdcf2
CYAN_SOFT = (47, 220, 242, round(255 * 0.35))
WHITE = (255, 255, 255, 255)

# Coordenadas exatas de src/app/icon.svg (viewBox 0 0 512 512)
BEAM = [(150, 430), (226, 250), (286, 250), (362, 430)]
ARROW_FULL = [(256, 96), (372, 372), (256, 318), (140, 372)]
ARROW_RIGHT = [(256, 96), (256, 318), (372, 372)]


def render_icon(size: int, logo_scale: float = 1.0) -> Image.Image:
    ss = 4  # supersampling 4x para bordas nítidas
    s = size * ss
    k = s / 512.0
    cx = cy = 256.0

    def map_pts(pts):
        return [(((x - cx) * logo_scale + cx) * k, ((y - cy) * logo_scale + cy) * k) for x, y in pts]

    img = Image.new("RGBA", (s, s), BG)
    overlay = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    od.polygon(map_pts(BEAM), fill=CYAN_SOFT)
    img = Image.alpha_composite(img, overlay)

    d = ImageDraw.Draw(img)
    d.polygon(map_pts(ARROW_FULL), fill=WHITE)
    d.polygon(map_pts(ARROW_RIGHT), fill=CYAN)
    return img.resize((size, size), Image.Resampling.LANCZOS).convert("RGB")


def main():
    pub = Path("public")
    pub.mkdir(parents=True, exist_ok=True)
    render_icon(192, 1.0).save(pub / "icon-192.png", optimize=True)
    render_icon(512, 1.0).save(pub / "icon-512.png", optimize=True)
    # Maskable: mantém todo o símbolo dentro da zona segura de 80% do Android
    render_icon(512, 0.72).save(pub / "icon-maskable-512.png", optimize=True)
    render_icon(180, 0.94).save(pub / "apple-touch-icon.png", optimize=True)
    print("Ícones PWA gerados em public/.")


if __name__ == "__main__":
    main()
