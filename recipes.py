#!/usr/bin/env python3
"""win-do 配方缓存检索：命中才读 recipe，未命中不调用。

用法:
  python recipes.py list
  python recipes.py match "淘宝 帮我加购物车"
  python recipes.py show taobao-add-to-cart
"""
import json
import os
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

RECIPES_DIR = Path(os.environ.get("WIN_DO_RECIPES", Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "win-do" / "recipes"))
INDEX = RECIPES_DIR / "index.json"


def load_index():
    if not INDEX.exists():
        return {"version": 1, "recipes": []}
    return json.loads(INDEX.read_text(encoding="utf-8"))


def cmd_list(_args):
    idx = load_index()
    for r in idx.get("recipes", []):
        print(f"{r.get('id')}\t{r.get('title')}\t{r.get('file')}")


def cmd_match(args):
    query = " ".join(args).strip().lower()
    idx = load_index()
    scored = []
    for r in idx.get("recipes", []):
        hit_terms = [t for t in r.get("triggers", []) if t.lower() in query]
        if hit_terms:
            scored.append((len(hit_terms), r, hit_terms))
    scored.sort(key=lambda x: (-x[0], x[1].get("id", "")))
    if not scored:
        print("NO_MATCH")
        return
    for score, r, hit_terms in scored:
        print(json.dumps({
            "id": r.get("id"),
            "title": r.get("title"),
            "score": score,
            "hits": hit_terms,
            "path": str(RECIPES_DIR / r.get("file", "")),
        }, ensure_ascii=False))


def cmd_show(args):
    if not args:
        print("usage: recipes.py show <id>", file=sys.stderr)
        return 1
    rid = args[0]
    idx = load_index()
    for r in idx.get("recipes", []):
        if r.get("id") == rid:
            p = RECIPES_DIR / r.get("file", "")
            if not p.exists():
                print(f"missing recipe file: {p}", file=sys.stderr)
                return 1
            print(p.read_text(encoding="utf-8"))
            return 0
    print(f"recipe not found: {rid}", file=sys.stderr)
    return 1


def main():
    cmds = {"list": cmd_list, "match": cmd_match, "show": cmd_show}
    if len(sys.argv) < 2 or sys.argv[1] not in cmds:
        print(__doc__.strip())
        sys.exit(0 if len(sys.argv) < 2 else 2)
    rc = cmds[sys.argv[1]](sys.argv[2:])
    sys.exit(rc or 0)


if __name__ == "__main__":
    main()