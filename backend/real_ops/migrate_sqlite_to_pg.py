"""Optional SQLite-to-PostgreSQL migration utility with dry-run, PII protection, and rollback."""

from __future__ import annotations

import argparse
import os
import sqlite3
import sys
from pathlib import Path
from typing import Iterable

from backend.real_ops.db import RealOpsDatabase
from backend.real_ops.db_adapter import resolve_database_config

INFRASTRUCTURE_TABLES = ("supply_centres", "inventory_items")
OPERATIONAL_TABLES = (
    "users",
    "rescue_teams",
    "emergency_requests",
    "missions",
    "location_updates",
    "activity_logs",
)
SERIAL_TABLES = ("location_updates", "activity_logs")


def migrate_sqlite_to_postgres(
    *,
    sqlite_path: Path,
    target_database_url: str,
    dry_run: bool = False,
    include_operational_data: bool = False,
) -> dict[str, int]:
    """
    Migrate records from a local SQLite database into PostgreSQL cleanly.

    By default (`include_operational_data=False`), ONLY non-PII infrastructure tables
    (`supply_centres`, `inventory_items`) are migrated so private user accounts, reporter
    records, and GPS logs are never unintentionally uploaded to cloud storage.
    """
    if not sqlite_path.exists():
        raise FileNotFoundError(f"Source SQLite database not found: {sqlite_path}")

    config = resolve_database_config(database_url=target_database_url)
    if config.backend != "postgresql":
        raise ValueError("Target database URL must use postgresql:// or postgres://.")

    tables: tuple[str, ...] = (
        INFRASTRUCTURE_TABLES + OPERATIONAL_TABLES
        if include_operational_data
        else INFRASTRUCTURE_TABLES
    )

    src = sqlite3.connect(str(sqlite_path))
    src.row_factory = sqlite3.Row
    try:
        counts: dict[str, int] = {}
        rows_by_table: dict[str, list[dict]] = {}
        for tbl in tables:
            data = [dict(r) for r in src.execute(f"SELECT * FROM {tbl}").fetchall()]
            rows_by_table[tbl] = data
            counts[tbl] = len(data)
    finally:
        src.close()

    if dry_run:
        return counts

    # Ensure target PostgreSQL schema is initialized cleanly before copying
    target_db = RealOpsDatabase(database_url=target_database_url)
    try:
        with target_db._adapter.connection(write_tx=True) as conn:
            for tbl in tables:
                rows = rows_by_table[tbl]
                if not rows:
                    continue
                cols = list(rows[0].keys())
                col_list = ", ".join(cols)
                placeholders = ", ".join(["?"] * len(cols))
                insert_sql = f"INSERT INTO {tbl} ({col_list}) VALUES ({placeholders}) ON CONFLICT DO NOTHING"
                for row in rows:
                    conn.execute(insert_sql, tuple(row[c] for c in cols))

            for stbl in SERIAL_TABLES:
                if stbl in tables:
                    conn.execute(
                        f"SELECT setval(pg_get_serial_sequence('{stbl}', 'id'), COALESCE(MAX(id), 1), MAX(id) IS NOT NULL) FROM {stbl}"
                    )
    finally:
        target_db.close()

    return counts


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Safely migrate ReliefMatch Real Operations data from SQLite to PostgreSQL."
    )
    parser.add_argument(
        "--sqlite",
        default="data/real_ops.db",
        help="Path to source SQLite DB (default: data/real_ops.db)",
    )
    parser.add_argument(
        "--target-url",
        default=os.getenv("DATABASE_URL", ""),
        help="Target PostgreSQL DATABASE_URL (defaults to DATABASE_URL env var)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Inspect source row counts without modifying PostgreSQL.",
    )
    parser.add_argument(
        "--include-operational-data",
        action="store_true",
        help="Also migrate users, rescue_teams, emergencies, missions, GPS updates, and logs (off by default to protect PII).",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)

    if not args.dry_run and not args.target_url:
        print(
            "Error: Provide --target-url or set DATABASE_URL (or pass --dry-run).",
            file=sys.stderr,
        )
        return 1

    if args.dry_run and not args.target_url:
        # Validate dry-run row counts cleanly even without a live Postgres target
        src_path = Path(args.sqlite)
        if not src_path.exists():
            print(f"Error: Source SQLite database not found: {src_path}", file=sys.stderr)
            return 1
        src = sqlite3.connect(str(src_path))
        tables = (
            INFRASTRUCTURE_TABLES + OPERATIONAL_TABLES
            if args.include_operational_data
            else INFRASTRUCTURE_TABLES
        )
        counts = {t: src.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in tables}
        src.close()
    else:
        counts = migrate_sqlite_to_postgres(
            sqlite_path=Path(args.sqlite),
            target_database_url=args.target_url,
            dry_run=args.dry_run,
            include_operational_data=args.include_operational_data,
        )

    mode = "DRY-RUN" if args.dry_run else "MIGRATED"
    print(f"[{mode}] Table counts:")
    for tbl, cnt in counts.items():
        print(f"  - {tbl}: {cnt}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
