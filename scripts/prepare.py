"""Rebuild from the pinned ZIP without a database, pip or network access."""
import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from engine.bundle import generate, sha


def main():
    parser = argparse.ArgumentParser(description="从 Olist 官方 v2 ZIP 生成可审计的回放数据")
    parser.add_argument("--source", required=True, type=Path, help="官方 ZIP 路径")
    parser.add_argument("--check", action="store_true", help="只读重算，逐字节比较全部结果")
    args = parser.parse_args()
    outputs = generate(args.source)
    for name, raw in outputs.items():
        target = ROOT / name
        if target.is_symlink() or target.parent.is_symlink() or ROOT not in target.resolve().parents:
            raise SystemExit(f"输出路径异常 {name}")
        if args.check and (not target.is_file() or target.read_bytes() != raw):
            raise SystemExit(f"重算不符 {name}")
    for name, raw in outputs.items():
        if not args.check:
            target = ROOT / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(raw)
        print("verified" if args.check else "generated", name, len(raw), sha(raw))


if __name__ == "__main__":
    main()
