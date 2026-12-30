"""Print reproducible row-content hashes for an isolated POC-46 rehearsal."""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "tools"))
from verify_rehearsal_recovery import container, docker


TABLE_KEYS = {
    "Assignments": "Id",
    "AssignmentRevisions": "ParticipationId",
    "AssignmentAuditLogs": "Id",
    "OutboxMessages": "EventId",
    "FeedbackReceipts": "EventId",
    "__EFMigrationsHistory": "MigrationId",
}


def snapshot(project):
    proxy = container(project, "proxy")
    if docker("inspect", "--format", '{{index .Config.Labels "org.assessor-assignment.rehearsal"}}', proxy) != "true":
        raise ValueError("The selected project is missing the local rehearsal label.")
    db = container(project, "mariadb")

    def read(query):
        return docker(
            "exec", "-i", db, "sh", "-c",
            'export MYSQL_PWD="$MARIADB_PASSWORD"; exec mariadb -u"$MARIADB_USER" '
            '-D "$MARIADB_DATABASE" --batch --skip-column-names',
            input_text=query,
        )

    queries = ["START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY"]
    for table, key in TABLE_KEYS.items():
        queries.extend([f"SELECT '@{table}'", f"SELECT * FROM `{table}` ORDER BY `{key}`"])
    queries.append("COMMIT")
    tables = {}
    for line in read(";\n".join(queries) + ";").splitlines():
        if line.startswith("@"):
            table = line[1:]
            tables[table] = []
        else:
            tables[table].append(line)
    if list(tables) != list(TABLE_KEYS):
        raise ValueError("The MariaDB output does not contain the expected tables.")
    return {
        table: {
            "rows": len(rows),
            "sha256": hashlib.sha256("\n".join(rows).encode("utf-8")).hexdigest(),
        }
        for table, rows in tables.items()
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"assessor-p46-[a-z0-9-]+", args.project):
        parser.error("Select a dedicated assessor-p46 rehearsal project.")
    print(json.dumps(snapshot(args.project), sort_keys=True, indent=2))


if __name__ == "__main__":
    main()
