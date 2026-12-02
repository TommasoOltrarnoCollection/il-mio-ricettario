"""Generate versioned public WebP derivatives from explicitly approved Drive PNGs.

Run with a private directory containing files named by the short aliases below.
The originals remain outside the repository. Never include a photo merely
because it is present in Drive: the editorial approval is a separate gate.
"""
import hashlib
import json
import subprocess
import sys
from pathlib import Path

APPROVED = {
    "bun": ("bun-di-patate-per-hamburger", "1Rbpnl1yUFpezBw2GGp_RkK8oNLMkjvoA"),
    "paccheri": ("paccheri-cremosi-con-gorgonzola-speck-e-noci", "1V5fD-EZO8hld_q5MJCJjVsxG00QOS4jT"),
    "zuppa": ("zuppa-rustica-d-orzo-porri-patate-verza-e-pancetta", "1sQRr-dOlJ_BO-VrTH78sO2zkBgB1SG0b"),
    "sovracosce": ("sovracosce-di-pollo-alla-leffe-brune-scalogni-e-timo", "1mFmn4_ISg0bbaU-MHzGarcyx3NBv5WgR"),
    "arrosto": ("arrosto-di-vitello-al-latte-con-scalogno-e-timo", "1PdMi_qhCbxg07aMiosn2mVRLgYypyc3w"),
    "rosticciana": ("rosticciana-a-bassa-temperatura", "1Z4N4PlAZwoL6vTeAobLgjt6RWXtWJXbB"),
    "schiacciata": ("schiacciata-ad-alta-idratazione-75-metodo-rapido-3h30", "1KRHv7ASmZmbJm6MZtC6mJwqfxMUUL1Lx"),
    "guancia": ("guancia-o-sorra-di-manzo-brasata-al-vino-rosso-e-timo", "1sTYuR0520in6gBF2syqB6evRMWK5r8hm"),
    "poolish": ("schiacciata-croccante-ad-alta-idratazione-75-metodo-poolish-48h", "1Hq5QyNn_PZNEW7uBq4HQyXaScVN1Hpbc"),
    "bbq": ("marinatura-bbq-piccante", "14C0DreaS7C1LI5kGDZ1z-0Tw1xBQiFJU"),
    "erbe": ("erbe-miele-rustica", "1HVDBZlk7-sUjx2kAaDISwMnzci7oh1d_"),
}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main(source_dir, aliases):
    root = Path(__file__).resolve().parents[1]
    target = root / "public/assets/approved"
    manifest_path = root / "src/data/approved-photos.json"
    manifest = json.loads(manifest_path.read_text())
    for alias in aliases:
        slug, drive_id = APPROVED[alias]
        source = source_dir / f"recipe-{alias}.png"
        if not source.is_file() or source.read_bytes()[:8] != b"\x89PNG\r\n\x1a\n":
            raise ValueError(f"Missing or invalid private PNG: {alias}")
        digest = sha(source)
        width = int(subprocess.check_output(["magick", "identify", "-format", "%w", str(source)]))
        prefix = target / f"{slug}-{digest[:8]}"
        full = Path(str(prefix) + ".webp")
        thumb = Path(str(prefix) + "-thumb.webp")
        subprocess.run(["magick", str(source), "-resize", "1600x>", "-strip", "-quality", "82", f"webp:{full}"], check=True)
        subprocess.run(["magick", str(source), "-resize", "480x", "-strip", "-quality", "78", f"webp:{thumb}"], check=True)
        manifest[slug] = {"driveId": drive_id, "sourceSha256": digest,
                          "fullSha256": sha(full), "thumbSha256": sha(thumb), "width": min(width, 1600)}
        print(f"{slug}: {digest[:8]} {full.stat().st_size}+{thumb.stat().st_size} bytes")
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("usage: integrate_approved_photos.py PRIVATE_SOURCE_DIR [APPROVED_ALIAS ...]")
    main(Path(sys.argv[1]), sys.argv[2:] or APPROVED)
