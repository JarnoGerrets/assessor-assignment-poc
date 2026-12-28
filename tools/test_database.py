"""Disposable schemas on the isolated MariaDB Compose service, never the developer database."""
import json
import os
import re
import subprocess
import sys
import uuid
from contextlib import contextmanager
from pathlib import Path

COMPOSE = ["docker", "compose", "-f", str(Path(__file__).resolve().parents[1] /
                                         "infrastructure/docker-compose.mariadb-test.yml")]


def execute(sql, name=None):
    if name and not re.fullmatch("poc_test_[0-9a-f]{32}", name):
        raise ValueError("Invalid test database name")
    command = COMPOSE + ["exec", "-T", "database", "sh", "-c",
                         'export MYSQL_PWD="$MARIADB_PASSWORD"; exec mariadb -uassignment_test '
                         '--default-character-set=utf8mb4 --batch --raw --skip-column-names "$@"', "mariadb"]
    if name:
        command.append(name)
    return subprocess.check_output(command, input=sql.encode(), timeout=45).decode().splitlines()


def connection(name):
    password = os.environ["ASSIGNMENT_TEST_PASSWORD"]
    if not re.fullmatch("[a-zA-Z0-9]+", password):
        raise ValueError("Use an alphanumeric test password")
    port = int(os.environ.get("ASSIGNMENT_TEST_PORT", "3316"))
    return f"Server=127.0.0.1;Port={port};Database={name};User ID=assignment_test;Password={password}"


def create():
    name = "poc_test_" + uuid.uuid4().hex
    execute(f"CREATE DATABASE {name} CHARACTER SET utf8mb4")
    return name


@contextmanager
def database(work):
    name = create()
    try:
        (work / "schema").write_text(name)
        yield name
    finally:
        execute(f"DROP DATABASE {name}")


def snapshot(work):
    return read_snapshot((work / "schema").read_text())


def read_snapshot(name):
    schema = execute("SELECT TABLE_NAME, COLUMN_NAME, ENGINE FROM information_schema.COLUMNS "
                     "JOIN information_schema.TABLES USING (TABLE_SCHEMA, TABLE_NAME) "
                     "WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION", name)
    tables = {}
    for line in schema:
        table, field, engine = line.split("\t")
        assert engine == "InnoDB" and re.fullmatch(r"\w+", table) and re.fullmatch(r"\w+", field)
        tables.setdefault(table, []).append(field)
    data = {t: [] for t in tables}
    queries = ["START TRANSACTION WITH CONSISTENT SNAPSHOT"]
    for table, fields in tables.items():
        pairs = ",".join(f"'{field}', `{field}`" for field in fields)
        queries.append(f"SELECT '{table}', JSON_OBJECT({pairs}) FROM `{table}` ORDER BY 2")
    for line in execute(";\n".join(queries) + "; COMMIT;", name):
        table, row = line.split("\t", 1)
        data[table].append(json.loads(row))
    return data


if __name__ == "__main__":
    # The browser test needs its own schema and an injected transaction failure.
    action = sys.argv[1]
    if action == "create":
        print(create())
    else:
        schema = sys.argv[2]
        if action == "snapshot":
            print(json.dumps(read_snapshot(schema)))
            sys.exit(0)
        sql = {"fail": "CREATE TRIGGER FailLive BEFORE INSERT ON OutboxMessages FOR EACH ROW "
                       "SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='rollback'",
               "recover": "DROP TRIGGER FailLive",
               "drop": f"DROP DATABASE `{schema}`"}
        if action == "assessor-counts":
            counts = execute("SELECT AssessorId, COUNT(*) FROM Assignments WHERE EndedAt IS NULL "
                             "GROUP BY AssessorId", schema)
            print(json.dumps({key: int(count) for key, count in (line.split("\t") for line in counts)}))
            sys.exit(0)
        if action == "verify-bulk":
            ids = [str(uuid.UUID(key)) for key in json.load(sys.stdin)]
            assert len(ids) == len(set(ids)) == 300
            keys = ",".join(f"'{key}'" for key in ids)
            for table, field, conditions in [
                ("Assignments", "ParticipationId", "EndedAt IS NULL"),
                ("AssignmentAuditLogs l JOIN Assignments a ON a.Id=l.AssignmentId", "a.ParticipationId", "1"),
                ("AssignmentRevisions", "ParticipationId", "Revision=1"),
                ("OutboxMessages", "ParticipationId", "Revision=1")
            ]:
                result = execute(f"SELECT COUNT(*),COUNT(DISTINCT {field}),SUM({conditions}) "
                                 f"FROM {table} WHERE {field} IN ({keys})", schema)
                assert result == ["300\t300\t300"], (table, result)
            sys.exit(0)
        if action in ("hold-transfer", "publication-failure", "release-transfer"):
            # POC-40, disposable schema only. Let the actual dispatcher send this
            # exact event separately once the consumer is in the intended mode.
            participation = uuid.UUID(sys.argv[3])
            if action == "release-transfer":
                execute("DROP TRIGGER HoldTransfer; UPDATE OutboxMessages SET NextAttemptAt=NULL "
                        f"WHERE ParticipationId='{participation}' AND PublishedAt IS NULL", schema)
            else:
                failure = ("SET NEW.LastError='Simulated publication failure', NEW.RetryCount=1, "
                           "NEW.PublicationFailedAt=NEW.CreatedAt; " if action == "publication-failure" else "")
                execute("DELIMITER //\nCREATE TRIGGER HoldTransfer BEFORE INSERT ON OutboxMessages FOR EACH ROW "
                        f"BEGIN IF NEW.ParticipationId='{participation}' THEN "
                        f"SET NEW.NextAttemptAt=NEW.CreatedAt+36000000000; {failure}END IF; END//\n", schema)
            sys.exit(0)
        if action == "lock":
            participation = uuid.UUID(sys.argv[3])
            sql[action] = ("DELIMITER //\nCREATE TRIGGER FailLive BEFORE INSERT ON OutboxMessages FOR EACH ROW "
                           f"BEGIN IF NEW.ParticipationId='{participation}' THEN "
                           "SIGNAL SQLSTATE 'HY000' SET MYSQL_ERRNO=1205; END IF; END//\n")
        execute(sql[action], schema)
