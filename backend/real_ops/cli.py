"""Controlled CLI for provisioning ReliefMatch operator or rescue-team accounts."""

from __future__ import annotations

import argparse
import getpass
import sys

from backend.real_ops.db import RealOpsDatabase


def main() -> int:
    parser = argparse.ArgumentParser(description="ReliefMatch Real Operations account provisioning CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    op_cmd = sub.add_parser("create-operator", help="Create a new operator user account")
    op_cmd.add_argument("--username", required=True)
    op_cmd.add_argument("--display-name", default=None)
    op_cmd.add_argument("--password", default=None)

    tm_cmd = sub.add_parser("create-team-user", help="Create a login account linked to an existing rescue team")
    tm_cmd.add_argument("--username", required=True)
    tm_cmd.add_argument("--team-id", required=True)
    tm_cmd.add_argument("--display-name", default=None)
    tm_cmd.add_argument("--password", default=None)

    args = parser.parse_args()
    password = args.password or getpass.getpass("Password (min 6 chars): ")
    if len(password) < 6:
        print("Error: Password must be at least 6 characters.", file=sys.stderr)
        return 1

    db = RealOpsDatabase()
    if args.command == "create-operator":
        user = db.register_user(
            username=args.username,
            display_name=args.display_name or args.username,
            password=password,
            role="operator",
        )
        print(f"Created operator account '{user['username']}' (id={user['id']}).")
        return 0

    user = db.register_user(
        username=args.username,
        display_name=args.display_name or args.username,
        password=password,
        role="rescue_team",
        team_id=args.team_id,
    )
    print(f"Created rescue_team account '{user['username']}' linked to '{args.team_id}' (id={user['id']}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
