#!/usr/bin/env python3
"""Install an optional SSA ZIP and index the archives in dist/data."""

import argparse
import json
import re
import shutil
import sys
from pathlib import Path, PurePosixPath
from tempfile import NamedTemporaryFile
from zipfile import BadZipFile, ZipFile

DATA = Path(__file__).resolve().parents[1] / "dist" / "data"
YEAR_FILE = re.compile(r"yob(\d{4})\.txt", re.IGNORECASE)


def coverage(path):
    with ZipFile(path) as archive:
        years = [
            int(match.group(1))
            for entry in archive.infolist()
            if not entry.is_dir()
            if (match := YEAR_FILE.fullmatch(PurePosixPath(entry.filename).name))
        ]
    if not years or len(set(years)) != len(years):
        raise ValueError("expected one national SSA yobYYYY.txt file per year")
    return min(years), max(years)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, nargs="?", help="SSA ZIP to copy into dist/data")
    args = parser.parse_args()
    DATA.mkdir(parents=True, exist_ok=True)
    if args.archive:
        try:
            first, last = coverage(args.archive)
            destination = DATA / f"names-{first}-{last}.zip"
            if args.archive.resolve() != destination.resolve():
                with NamedTemporaryFile(dir=DATA, delete=False) as temp:
                    temporary = Path(temp.name)
                    try:
                        with args.archive.open("rb") as source:
                            shutil.copyfileobj(source, temp)
                        temp.close()
                        temporary.chmod(0o644)
                        temporary.replace(destination)
                    finally:
                        temporary.unlink(missing_ok=True)
        except (BadZipFile, OSError, ValueError) as error:
            parser.error(str(error))

    catalog = []
    for path in DATA.iterdir():
        if not path.is_file() or path.suffix.lower() != ".zip":
            continue
        try:
            first, last = coverage(path)
        except (BadZipFile, OSError, ValueError) as error:
            print(f"Skipping {path.name}: {error}", file=sys.stderr)
            continue
        catalog.append({"file": path.name, "first": first, "last": last})

    catalog.sort(key=lambda item: (-item["last"], item["first"], item["file"]))
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=DATA, delete=False) as temp:
        json.dump(catalog, temp, indent=2)
        temp.write("\n")
        temporary = Path(temp.name)
    temporary.chmod(0o644)
    temporary.replace(DATA / "catalog.json")
    print(f"Indexed {len(catalog)} archive(s) in {DATA}")


if __name__ == "__main__":
    main()
