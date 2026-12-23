"""Replace published data only after the new build passes validation (last-known-good)."""

from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

from pipeline.common.config import PUBLIC_DATA
from pipeline.validation.validate_public_data import validate_manifest


def promote(staging: Path, target: Path) -> list[str]:
    """Swap staging into target. Returns the validation errors; on any error target is untouched."""
    errors = validate_manifest(staging / "manifest.json")
    if not errors and (target / "manifest.json").exists():
        errors = regression_errors(staging / "manifest.json", target / "manifest.json")
    if errors:
        return errors
    target.parent.mkdir(parents=True, exist_ok=True)
    backup = target.with_name(target.name + ".previous")
    incoming = target.with_name(target.name + ".incoming")
    for p in (backup, incoming):
        shutil.rmtree(p, ignore_errors=True)
    shutil.copytree(staging, incoming)
    if target.exists():
        target.rename(backup)
    try:
        incoming.rename(target)
    except OSError:
        if backup.exists():
            backup.rename(target)
        raise
    shutil.rmtree(backup, ignore_errors=True)
    return []


def regression_errors(new: Path, old: Path) -> list[str]:
    import json

    a, b = json.loads(new.read_text(encoding="utf-8")), json.loads(old.read_text(encoding="utf-8"))
    if b.get("status") != "ready":
        return []
    out = []
    if a.get("mode") != b.get("mode"):
        out.append(f"mode would change from {b.get('mode')} to {a.get('mode')}")
    if a.get("status") != "ready":
        out.append("new build is not ready but a ready dataset is already published")
    if (a.get("latestValid") or "") < (b.get("latestValid") or ""):
        out.append(f"latest valid observation would go back from {b['latestValid']} to {a.get('latestValid')}")
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("staging", type=Path)
    ap.add_argument("--target", type=Path, default=PUBLIC_DATA / "production")
    args = ap.parse_args()
    if errors := promote(args.staging, args.target):
        print("Rejected; the published data was left unchanged:", *errors, sep="\n  - ", file=sys.stderr)
        return 1
    print(f"Published {args.staging} -> {args.target}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
