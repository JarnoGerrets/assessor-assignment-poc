"""Prepare an independent local deployment profile with fictitious test data."""

import argparse
import ipaddress
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys


def port_number(value):
    number = int(value)
    if not 1024 <= number <= 65535:
        raise argparse.ArgumentTypeError("Use a port between 1024 and 65535.")
    return number


def write_private(path, contents):
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as file:
        file.write(contents)


def prepare(args):
    directory = args.directory.resolve()
    if any(character in directory.as_posix() for character in "'\n\r"):
        raise ValueError("Choose a rehearsal directory without apostrophes or newlines.")

    network = ipaddress.IPv4Network(args.network)
    if network.prefixlen != 24 or not network.is_private or network.is_loopback:
        raise ValueError("Choose a private IPv4 /24 rehearsal subnet.")

    directory.mkdir(parents=True)
    with (directory / "openssl.cnf").open("x", encoding="ascii") as config:
        config.write("[req]\ndistinguished_name=subject\n[subject]\n")
    key_path = directory / "key.pem"
    result = subprocess.run(
        [
            "openssl", "req", "-config", str(directory / "openssl.cnf"), "-x509", "-newkey", "rsa:2048",
            "-nodes", "-days", "7", "-subj", "/CN=localhost", "-addext",
            "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", str(key_path),
            "-out", str(directory / "cert.pem"),
        ],
        capture_output=True,
        timeout=30,
    )
    if result.returncode:
        raise ValueError("OpenSSL could not generate the local HTTPS certificate.")
    key_path.chmod(0o600)

    migration_password = secrets.token_hex(24)
    runtime_password = secrets.token_hex(24)
    write_private(directory / "db-init.sql", f"""CREATE USER 'assignment_runtime'@'%' IDENTIFIED BY '{runtime_password}';
GRANT SELECT, INSERT, UPDATE, DELETE ON assignments.* TO 'assignment_runtime'@'%';
""")
    connection = "Server=mariadb;Database=assignments;Connection Timeout=5;SslMode=Disabled;"
    settings = {
        "COMPOSE_PROJECT_NAME": args.project,
        "ASPNETCORE_ENVIRONMENT": "Staging",
        "AllowedHosts": "localhost;127.0.0.1",
        "ReverseProxy__KnownProxies__0": network.network_address + 10,
        "Database__RequireTls": "false",
        "Demo__TechnologyColleagues": "true",
        "Demo__ReferenceDate": "2026-12-14",
        "AssignmentFeedback__TimeoutSeconds": "8",
        "ASSIGNMENT_PASSWORD": migration_password,
        "REHEARSAL_DB_ROOT_PASSWORD": secrets.token_hex(24),
        "MSSQL_SA_PASSWORD": "A9!" + secrets.token_hex(24),
        "ACCEPT_EULA": "Y",
        "REHEARSAL_HTTPS_PORT": args.https_port,
        "REHEARSAL_NETWORK": network,
        "REHEARSAL_FILES": directory.as_posix(),
        "EMULATOR_AMQP_PORT": args.broker_port,
        "EMULATOR_HTTP_PORT": args.broker_health_port,
        "ConnectionStrings__DefaultConnection": connection + f"User ID=assignment_runtime;Password={runtime_password};",
        "ConnectionStrings__MigrationConnection": connection + f"User ID=assignment_migrator;Password={migration_password};",
        "SERVICE_BUS_CONNECTION_STRING": "Endpoint=sb://servicebus;SharedAccessKeyName=RootManageSharedAccessKey;"
                                         "SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;",
    }
    write_private(directory / "rehearsal.env", "".join(f"{key}='{value}'\n" for key, value in settings.items()))
    print(f"Prepared {args.project} at https://localhost:{args.https_port}/")
    print(f"Compose settings: {directory / 'rehearsal.env'}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--project", required=True)
    parser.add_argument("--https-port", type=port_number, required=True)
    parser.add_argument("--broker-port", type=port_number, required=True)
    parser.add_argument("--broker-health-port", type=port_number, required=True)
    parser.add_argument("--network", required=True)
    parser.add_argument("--accept-emulator-eula", action="store_true", required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", args.project):
        parser.error("--project must be a valid Compose project name.")
    if len({args.https_port, args.broker_port, args.broker_health_port}) != 3:
        parser.error("Choose distinct ports for HTTPS, AMQP and emulator health.")
    try:
        prepare(args)
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        sys.exit(f"Rehearsal preparation failed. {error}")


if __name__ == "__main__":
    main()
