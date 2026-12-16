"""사진 실루엣과 모델 실루엣의 겹침 비율(IoU)을 잰다.

    python3 assets-src/blender/silhouette_iou.py \
        --photo assets/images/seungjil-ref/02-back-topdown-cutout.png --mode alpha \
        --model <실루엣 폴더>/backTop.png [--overlay <겹침 그림.png>]

- 사진 실루엣: `--mode alpha`는 알파 채널, `--mode white`는 흰 배경이 아닌 곳.
- 모델 실루엣: `seungjil.py --silhouettes <폴더>`가 사진과 같은 자세·카메라로 뽑은 마스크(밝은 곳 = 몸).
- 정렬: 모델 실루엣을 **등방 크기 조절 + 평행 이동 + ±8도 안쪽 회전**만으로 사진 위에 놓는다.
  크기·회전 후보마다 모든 평행 이동을 한꺼번에(FFT 상관) 따져 IoU가 가장 큰 자리를 고른다. 가로세로를 따로 늘리지 않는다.
- 사진 틀 밖으로 나간 모델 부분은 사진에도 찍히지 않은 곳이므로 세지 않는다. 대신 그 비율을
  `outside`로 함께 내고 `--max-outside`(기본 0.12)를 넘는 자리는 버린다(몸 대부분을 틀 밖에 숨기는 정렬 방지).

PIL이 없으면(Blender 내장 Python) `bpy` 이미지 API로 읽는다. 사진과 마스크는 저장소에 쓰지 않는다.
"""

import argparse
import math
import sys

import numpy as np


def load_rgba(path):
    """이미지 → (H, W, 4) float 0~1. 위가 0행."""
    try:
        from PIL import Image
    except ImportError:
        import bpy
        image = bpy.data.images.load(path)
        w, h = image.size
        data = np.empty(w * h * 4, dtype=np.float32)
        image.pixels.foreach_get(data)
        bpy.data.images.remove(image)
        return data.reshape(h, w, 4)[::-1]
    return np.asarray(Image.open(path).convert("RGBA"), dtype=np.float32) / 255.0


def photo_mask(path, mode):
    rgba = load_rgba(path)
    if mode == "alpha":
        return rgba[..., 3] > 0.5
    if mode == "white":
        return rgba[..., :3].min(axis=2) < 235 / 255
    if mode == "bright":
        return rgba[..., :3].max(axis=2) > 0.5
    raise ValueError(f"모르는 mode: {mode}")


def shrink(mask, max_side):
    """긴 변이 max_side가 되게 줄인다(칸 평균 ≥ 0.5)."""
    h, w = mask.shape
    k = max(1, int(math.ceil(max(h, w) / max_side)))
    hh, ww = (h // k) * k, (w // k) * k
    small = mask[:hh, :ww].reshape(hh // k, k, ww // k, k).mean(axis=(1, 3)) >= 0.5
    return small, k


def crop(mask):
    ys, xs = np.where(mask)
    return mask[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def transform(mask, scale, degrees):
    """마스크를 등방 크기 조절·회전한 새 마스크(최근접 표본). 결과는 내용에 딱 맞게 잘라 돌려준다."""
    h, w = mask.shape
    t = math.radians(degrees)
    c, s = math.cos(t), math.sin(t)
    corners = np.array([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]) * scale
    rotated = corners @ np.array([[c, s], [-s, c]])
    half_w, half_h = np.abs(rotated[:, 0]).max(), np.abs(rotated[:, 1]).max()
    ow, oh = int(math.ceil(half_w * 2)) + 2, int(math.ceil(half_h * 2)) + 2
    ys, xs = np.mgrid[0:oh, 0:ow]
    dx, dy = (xs + 0.5 - ow / 2) / scale, (ys + 0.5 - oh / 2) / scale
    sx = np.floor(c * dx + s * dy + w / 2).astype(int)
    sy = np.floor(-s * dx + c * dy + h / 2).astype(int)
    ok = (sx >= 0) & (sx < w) & (sy >= 0) & (sy < h)
    out = np.zeros((oh, ow), dtype=bool)
    out[ok] = mask[sy[ok], sx[ok]]
    return crop(out) if out.any() else out


def best_shift(photo, model, max_outside):
    """model을 photo 위 어디에 놓을 때 IoU가 가장 큰지 모든 평행 이동에 대해 한 번에 계산한다."""
    ph, pw = photo.shape
    mh, mw = model.shape
    fh, fw = ph + mh, pw + mw
    f_model = np.conj(np.fft.rfft2(model.astype(np.float32), (fh, fw)))
    inter = np.fft.irfft2(np.fft.rfft2(photo.astype(np.float32), (fh, fw)) * f_model, (fh, fw))
    inside = np.fft.irfft2(np.fft.rfft2(np.ones((ph, pw), np.float32), (fh, fw)) * f_model, (fh, fw))
    area = float(model.sum())
    iou = inter / np.maximum(photo.sum() + inside - inter, 1.0)
    iou[(area - inside) / area > max_outside] = 0.0
    index = int(np.argmax(iou))
    ty, tx = divmod(index, fw)
    # 상관의 자리 = 모델 왼쪽 위 모서리가 놓이는 곳(음수는 뒤에서 감긴다)
    if ty >= ph:
        ty -= fh
    if tx >= pw:
        tx -= fw
    return float(iou.flat[index]), tx, ty, float((area - inside.flat[index]) / area)


def place(photo_shape, model, tx, ty):
    """model을 (tx, ty)에 놓고 사진 틀로 자른 마스크."""
    ph, pw = photo_shape
    canvas = np.zeros((ph, pw), dtype=bool)
    mh, mw = model.shape
    x0, y0, x1, y1 = max(tx, 0), max(ty, 0), min(tx + mw, pw), min(ty + mh, ph)
    if x1 > x0 and y1 > y0:
        canvas[y0:y1, x0:x1] = model[y0 - ty:y1 - ty, x0 - tx:x1 - tx]
    return canvas


def align(photo, model, max_side=320, max_outside=0.12, rotations=(-8, -6, -4, -2, 0, 2, 4, 6, 8),
          scale_span=0.45, scale_steps=13, refine=2):
    """정렬해서 가장 큰 IoU를 찾는다. 돌려주는 값의 크기·이동은 줄인 사진 기준이다.

    처음 크기는 두 실루엣의 넓이가 같아지는 배율이고, 그 둘레 ±scale_span을 훑은 뒤 간격을 좁혀 다시 훑는다.
    """
    photo, _ = shrink(photo, max_side)
    model = crop(model)
    base = math.sqrt(photo.sum() / model.sum())
    best = {"iou": 0.0}
    centre, span, rots = 1.0, scale_span, list(rotations)
    for _ in range(refine + 1):
        for rot in rots:
            for k in np.linspace(centre - span, centre + span, scale_steps):
                if k <= 0.2:
                    continue
                moved = transform(model, base * k, rot)
                iou, tx, ty, outside = best_shift(photo, moved, max_outside)
                if iou > best["iou"]:
                    best = {"iou": iou, "scale": base * k, "k": float(k), "rot": rot, "tx": tx, "ty": ty,
                            "outside": outside}
        centre, span = best["k"], span / (scale_steps - 1) * 2
        step = (rots[1] - rots[0]) / 2 if len(rots) > 1 else 0
        rots = [min(max(best["rot"] + d, min(rotations)), max(rotations))
                for d in ((-step, 0, step) if step >= 0.5 else (0,))]
    best["photo"] = photo
    best["model"] = place(photo.shape, transform(model, best["scale"], best["rot"]), best["tx"], best["ty"])
    return best


def edge(mask):
    inner = mask.copy()
    inner[1:, :] &= mask[:-1, :]
    inner[:-1, :] &= mask[1:, :]
    inner[:, 1:] &= mask[:, :-1]
    inner[:, :-1] &= mask[:, 1:]
    return mask & ~inner


def write_overlay(path, result, label):
    """겹침 그림: 겹친 곳 회색, 사진만 빨강, 모델만 파랑, 윤곽선(사진 빨강·모델 파랑)과 IoU 숫자."""
    from PIL import Image, ImageDraw
    photo, model = result["photo"], result["model"]
    rgb = np.full(photo.shape + (3,), 255, dtype=np.uint8)
    rgb[photo & model] = (150, 150, 150)
    rgb[photo & ~model] = (255, 170, 170)
    rgb[~photo & model] = (170, 190, 255)
    rgb[edge(photo)] = (220, 0, 0)
    rgb[edge(model)] = (0, 60, 230)
    image = Image.fromarray(rgb)
    scale = max(1, 640 // max(image.size))
    image = image.resize((image.size[0] * scale, image.size[1] * scale), Image.NEAREST)
    draw = ImageDraw.Draw(image)
    text = f"{label}  IoU {result['iou']:.3f}"
    draw.rectangle([0, 0, 8 * len(text) + 12, 18], fill=(255, 255, 255))
    draw.text((6, 4), text, fill=(0, 0, 0))
    image.save(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--photo", required=True)
    parser.add_argument("--mode", choices=("alpha", "white"), required=True)
    parser.add_argument("--model", required=True, help="모델 실루엣 이미지(밝은 곳 = 몸)")
    parser.add_argument("--overlay", default=None)
    parser.add_argument("--label", default="")
    parser.add_argument("--max-side", type=int, default=320)
    parser.add_argument("--max-outside", type=float, default=0.12)
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    args = parser.parse_args(argv)
    result = align(photo_mask(args.photo, args.mode), photo_mask(args.model, "bright"),
                   max_side=args.max_side, max_outside=args.max_outside)
    print(f"{args.label or args.photo}: IoU {result['iou']:.4f} "
          f"(scale {result['scale']:.3f}, rot {result['rot']:+.1f}deg, shift {result['tx']},{result['ty']}, "
          f"outside {result['outside']:.3f})")
    if args.overlay:
        write_overlay(args.overlay, result, args.label)


if __name__ == "__main__":
    main()
