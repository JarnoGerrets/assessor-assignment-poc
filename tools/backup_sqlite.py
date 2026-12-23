"""Make a consistent SQLite backup without modifying the source or replacing an existing backup."""
import argparse
import sqlite3
from contextlib import closing
from pathlib import Path


def backup(source, destination):
    with closing(sqlite3.connect(source.resolve(strict=True).as_uri() + "?mode=ro", uri=True)) as db:
        destination.touch(exist_ok=False)
        with closing(sqlite3.connect(destination)) as copy:
            db.backup(copy)
            if copy.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or list(copy.execute("PRAGMA foreign_key_check")):
                raise ValueError("Invalid SQLite backup. Do not import.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    backup(args.source, args.destination)
    print("Verified", args.destination)
