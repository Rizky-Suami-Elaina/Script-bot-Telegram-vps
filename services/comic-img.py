import sys
import os
from PIL import Image

def list_images(src):
    exts = (".webp", ".jpg", ".jpeg", ".png", ".gif")
    files = [f for f in os.listdir(src) if f.lower().endswith(exts)]
    files.sort()
    return [os.path.join(src, f) for f in files]

def load_rgb(path):
    im = Image.open(path)
    if im.mode in ("RGBA", "LA", "P"):
        bg = Image.new("RGB", im.size, (255, 255, 255))
        if im.mode == "P":
            im = im.convert("RGBA")
        if "A" in im.getbands():
            bg.paste(im, mask=im.split()[-1])
            return bg
        return im.convert("RGB")
    return im.convert("RGB")

def do_pdf(src, out):
    files = list_images(src)
    if not files:
        raise SystemExit("no images in " + src)
    imgs = []
    for f in files:
        try:
            imgs.append(load_rgb(f))
        except Exception as e:
            print("skip " + f + ": " + str(e), file=sys.stderr)
    if not imgs:
        raise SystemExit("no readable images in " + src)
    imgs[0].save(out, "PDF", save_all=True, append_images=imgs[1:], resolution=100.0)
    print("OK " + str(len(imgs)) + " pages -> " + out)

def split_tall(im):
    w, h = im.size
    if h <= 2500 and (w == 0 or h / max(w, 1) <= 3.0):
        return [im]
    parts = []
    top = 0
    while top < h:
        bottom = min(top + 2000, h)
        parts.append(im.crop((0, top, w, bottom)))
        top = bottom
    return parts

def do_jpg(src, outdir):
    files = list_images(src)
    if not files:
        raise SystemExit("no images in " + src)
    os.makedirs(outdir, exist_ok=True)
    n = 0
    for f in files:
        try:
            im = load_rgb(f)
        except Exception as e:
            print("skip " + f + ": " + str(e), file=sys.stderr)
            continue
        for part in split_tall(im):
            n += 1
            part.save(os.path.join(outdir, "%03d.jpg" % n), "JPEG", quality=88)
    if not n:
        raise SystemExit("no readable images in " + src)
    print("OK " + str(n) + " images -> " + outdir)

if __name__ == "__main__":
    mode = sys.argv[1]
    if mode == "pdf":
        do_pdf(sys.argv[2], sys.argv[3])
    elif mode == "jpg":
        do_jpg(sys.argv[2], sys.argv[3])
    else:
        raise SystemExit("unknown mode: " + mode)
