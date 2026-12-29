#!/usr/bin/env python3
"""Build, validate, and deploy a versioned set of four assessor application images."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import ssl
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPSHandler, ProxyHandler
from zipfile import ZipFile

from deployment_smoke import DEFAULT_CLEANUP_TIMEOUT, DEFAULT_TIMEOUT


ROOT = Path(__file__).resolve().parents[1]
INFRA = ROOT / "infrastructure"
VALIDATOR = ROOT / "tools" / "DeploymentConfiguration" / "DeploymentConfiguration.csproj"
DEVELOPMENT_EXPORTS = {
    "CONNECTIONSTRINGS__DEFAULTCONNECTION",
    "ASSIGNMENT_PASSWORD", "ASSIGNMENT_PORT", "ASSIGNMENT_TEST_PASSWORD", "ASSIGNMENT_TEST_PORT",
    "SERVICE_BUS_CONNECTION_STRING", "MSSQL_SA_PASSWORD", "ACCEPT_EULA",
}
DOCKERFILES = {
    "api": ("API_IMAGE", "src/AssessorAssignment.Api/Dockerfile"),
    "student-publisher": ("STUDENT_IMAGE", "mocks/StudentPublisher/Dockerfile"),
    "assessor-publisher": ("ASSESSOR_IMAGE", "mocks/AssessorPublisher/Dockerfile"),
    "assessment-consumer": ("CONSUMER_IMAGE", "mocks/AssessmentConsumer/Dockerfile"),
}
SHA = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
PROJECT = re.compile(r"[a-z0-9][a-z0-9_-]{1,39}")
REPOSITORY = re.compile(r"[a-z0-9]+(?:[._:/-][a-z0-9]+)*")


class DeploymentError(Exception):
    """A redacted, actionable deployment failure."""


def command(args, step, *, timeout=60, env=None, capture=True, input_text=None):
    try:
        return subprocess.run(
            args, cwd=ROOT, env=env, check=True, timeout=timeout, text=True, input=input_text,
            encoding="utf-8", errors="replace", stdout=subprocess.PIPE if capture else None,
            stderr=subprocess.PIPE if capture else None,
        ).stdout
    except FileNotFoundError as error:
        raise DeploymentError(f"{step} requires the {args[0]} executable.") from error
    except subprocess.TimeoutExpired as error:
        raise DeploymentError(f"{step} exceeded its {timeout}-second timeout.") from error
    except subprocess.CalledProcessError as error:
        required = re.search(r"required variable ([A-Za-z0-9_.]+)", error.stderr or "")
        hint = f" Configure {required[1]}." if required and step == "Compose configuration" else ""
        if step == "Application configuration":
            details = [line for line in (error.stderr or "").splitlines()
                       if line.startswith("Deployment configuration error: ")]
            hint = " " + details[0] if details else f" Restore the validator with dotnet restore {VALIDATOR.relative_to(ROOT)}."
        elif step == "Deployment smoke test" and error.stderr:
            hint = "\n" + error.stderr.strip()
        raise DeploymentError(f"{step} failed with exit code {error.returncode}.{hint}") from error


def read_json(path, setting):
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        raise DeploymentError(f"{setting} must be a readable JSON file.") from None


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as file:
        temp = Path(file.name)
        json.dump(value, file, indent=2)
        file.write("\n")
    try:
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def inspect_image(tag, step):
    return json.loads(command(["docker", "image", "inspect", tag], step))[0]


def revision(image):
    return (image.get("Config", {}).get("Labels") or {}).get("org.opencontainers.image.revision")


def inspect_config_digest(reference, image, digest):
    descriptor = image.get("Descriptor") or {}
    config_digest = (descriptor.get("annotations") or {}).get("config.digest", "")
    if DIGEST.fullmatch(config_digest):
        return config_digest
    if image["Id"] != digest and not image.get("Descriptor"):
        # The classic Docker image store exposes the config digest as the image ID.
        return image["Id"]
    # Containerd stores may expose the manifest digest instead. Read the actual config blob.
    scratch = ROOT / ".artifacts" / "deployment"
    scratch.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="image-inspect-", dir=scratch) as temporary:
        output = Path(temporary) / "image.tar"
        command(["docker", "image", "save", "--output", str(output), reference],
                "Inspect image config digest", timeout=120)
        with tarfile.open(output, mode="r:") as archive:
            manifest = archive.extractfile("manifest.json")
            images = json.load(manifest)
            if len(images) != 1:
                raise DeploymentError("The inspected image must have exactly one loaded platform.")
            with archive.extractfile(images[0]["Config"]) as config:
                return "sha256:" + hashlib.sha256(config.read()).hexdigest()


def build_image(service, dockerfile, args, commit, checkout, metadata_dir):
    tag = f"{args.image_prefix}/{service}:{commit}"
    metadata_file = metadata_dir / f"{service}.json"
    command([
        "docker", "buildx", "build", "--load", "--provenance=false", "--sbom=false",
        "--platform", args.platform, "--metadata-file", str(metadata_file),
        "--build-arg", f"VCS_REF={commit}", "--tag", tag,
        "--file", str(checkout / dockerfile), str(checkout),
    ], f"Build {service}", timeout=900, capture=False)
    result = read_json(metadata_file, f"{service} Buildx metadata")
    image = inspect_image(tag, f"Inspect built {service}")
    digest = result.get("containerimage.digest", "")
    config_digest = result.get("containerimage.config.digest") or inspect_config_digest(tag, image, digest)
    if not DIGEST.fullmatch(digest) or not DIGEST.fullmatch(config_digest) or revision(image) != commit:
        raise DeploymentError(f"Build metadata for {service} must contain both digests and the exact Git revision.")
    return {"tag": tag, "digest": digest, "config_digest": config_digest,
            "image_id": image["Id"], "reference": tag}


def build(args):
    if not REPOSITORY.fullmatch(args.image_prefix):
        raise DeploymentError("--image-prefix must be a lowercase OCI repository prefix.")
    if args.platform not in ("linux/amd64", "linux/arm64"):
        raise DeploymentError("--platform must select linux/amd64 or linux/arm64.")
    commit = command(["git", "rev-parse", "--verify", "--end-of-options", f"{args.commit}^{{commit}}"],
                     "Resolve --commit").strip()
    if not SHA.fullmatch(commit):
        raise DeploymentError("--commit must resolve to a full Git commit.")
    scratch = ROOT / ".artifacts" / "deployment"
    scratch.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="image-build-", dir=scratch) as temporary:
        directory = Path(temporary)
        source = directory / "source"
        archive = directory / "checkout.zip"
        command(["git", "archive", "--format=zip", "-o", str(archive), commit], "Read committed build inputs")
        with ZipFile(archive) as zip_file:
            zip_file.extractall(source)
        with ThreadPoolExecutor(max_workers=2) as workers:
            pending = {
                service: workers.submit(build_image, service, dockerfile, args, commit, source, directory)
                for service, (_, dockerfile) in DOCKERFILES.items()
            }
            images = {service: future.result() for service, future in pending.items()}
    write_json(args.release, {"format": 1, "commit": commit, "platform": args.platform, "images": images})
    print(f"Built four images for {commit}. Release manifest written.")


def release_manifest(path, registry):
    manifest = read_json(path, "--release")
    if not isinstance(manifest, dict) or manifest.get("format") != 1:
        raise DeploymentError("--release must be a version 1 release manifest.")
    commit = manifest.get("commit")
    names = manifest.get("images")
    platform = manifest.get("platform")
    if not isinstance(commit, str) or not SHA.fullmatch(commit):
        raise DeploymentError("--release requires a full commit SHA.")
    if platform not in ("linux/amd64", "linux/arm64"):
        raise DeploymentError("--release requires a supported platform.")
    if not isinstance(names, dict) or set(names) != DOCKERFILES.keys():
        raise DeploymentError("--release must identify all four components.")
    for service, item in names.items():
        if not isinstance(item, dict):
            raise DeploymentError(f"--release has invalid metadata for {service}.")
        for field in ("digest", "config_digest"):
            if not isinstance(item.get(field), str) or not DIGEST.fullmatch(item[field]):
                raise DeploymentError(f"--release requires {field} for {service}.")
        reference = item.get("reference")
        tag = item.get("tag")
        repository, separator, label = tag.rpartition(":") if isinstance(tag, str) else ("", "", "")
        if not separator or not REPOSITORY.fullmatch(repository) or not re.fullmatch(r"[a-zA-Z0-9_.-]{1,128}", label):
            raise DeploymentError(f"--release requires an image tag for {service}.")
        if registry:
            host = repository.split("/", 1)[0]
            if "/" not in repository or not ("." in host or ":" in host):
                raise DeploymentError(f"--release requires an explicit registry for {service}.")
            if reference != f"{repository}@{item['digest']}":
                raise DeploymentError(f"--release requires a digest-pinned registry reference for {service}.")
        else:
            if reference != tag:
                raise DeploymentError(f"--release requires the built local tag for {service}.")
            if not isinstance(item.get("image_id"), str) or not DIGEST.fullmatch(item["image_id"]):
                raise DeploymentError(f"--release requires the local image ID for {service}.")
    return manifest


def compose(args, manifest):
    files = [INFRA / "compose.app.yml", INFRA / "compose.migration.yml", *args.overlay]
    if not args.env_file.is_file():
        raise DeploymentError("--env-file must identify a readable environment file.")
    if any(not path.is_file() for path in files):
        raise DeploymentError("Every --overlay must identify a readable Compose file.")
    base = ["docker", "compose", "--project-name", args.project, "--env-file", str(args.env_file.resolve())]
    for path in files:
        base.extend(["--file", str(path.resolve())])
    base.extend(["--profile", "integration", "--profile", "migration"])
    # Compose gives shell exports precedence over --env-file. Select these settings in the profile.
    env = {key: value for key, value in os.environ.items() if key.upper() not in DEVELOPMENT_EXPORTS}
    for service, (variable, _) in DOCKERFILES.items():
        item = manifest["images"][service]
        env[variable] = item["reference"] if args.registry_release else item["image_id"]
    return base, env


def secure_url(value, setting):
    try:
        url = urlsplit(value)
        if (url.scheme != "https" or not url.hostname or url.username or url.password
                or url.path not in ("", "/") or url.query or url.fragment):
            raise ValueError()
        if url.port is not None and not 1 <= url.port <= 65535:
            raise ValueError()
    except ValueError:
        raise DeploymentError(f"{setting} must be an HTTPS origin without credentials, path, query, or fragment.") from None


def validate_application_settings(args, services):
    environment = {name: services[name].get("environment", {}) for name in (*DOCKERFILES, "migrate")}
    validator = ["dotnet", "run", "--project", str(VALIDATOR), "--configuration", "Release",
                 "--no-launch-profile", "--no-restore", "--"]
    if args.registry_release:
        validator.append("--registry-release")
    command(validator, "Application configuration", timeout=120, input_text=json.dumps(environment))


def validate_target(args, manifest, config):
    services = config.get("services", {})
    if not {*DOCKERFILES, "migrate"} <= services.keys():
        raise DeploymentError("Compose must define all four application services and migrate.")
    proxy = services.get("proxy", {})
    if proxy.get("labels", {}).get("org.assessor-assignment.rehearsal") == "true":
        url = urlsplit(args.url)
        bindings = [port for port in proxy.get("ports", [])
                    if str(port.get("target")) == "8443" and port.get("host_ip") == "127.0.0.1"]
        if (url.hostname not in ("localhost", "127.0.0.1") or len(bindings) != 1
                or str(bindings[0].get("published")) != str(url.port or 443)):
            raise DeploymentError("--url must match the selected rehearsal project's loopback HTTPS port.")
    for service in [*DOCKERFILES, "migrate"]:
        item = manifest["images"]["api" if service == "migrate" else service]
        image = item["reference"] if args.registry_release else item["image_id"]
        if services[service].get("image") != image or services[service].get("build"):
            raise DeploymentError(f"Compose must use the immutable release image for {service}.")
        replicas = services[service].get("deploy", {}).get("replicas", 1)
        if replicas != 1 or services[service].get("scale", 1) != 1:
            raise DeploymentError(f"Configure one instance of {service}.")
    if services["migrate"].get("command") != ["migrate"] or services["migrate"].get("entrypoint"):
        raise DeploymentError("Compose must run the image's version-bound migrate command.")
    if args.registry_release and ("mariadb" in services or "servicebus" in services):
        raise DeploymentError("Registry deployments require separately provisioned database and broker infrastructure.")
    return services


def verified_images(args, manifest, *, pull=False):
    ids = {}
    for service, item in manifest["images"].items():
        reference = item["reference"]
        if pull:
            command(["docker", "pull", "--platform", manifest["platform"], reference], f"Pull {service}", timeout=600)
        image = inspect_image(reference, f"Inspect release image {service}")
        if revision(image) != manifest["commit"]:
            raise DeploymentError(f"Image revision mismatch for {service}.")
        if f"{image.get('Os')}/{image.get('Architecture')}" != manifest["platform"]:
            raise DeploymentError(f"Image platform mismatch for {service}.")
        descriptor = image.get("Descriptor") or {}
        visible_manifests = {value.rsplit("@", 1)[-1] for value in (image.get("RepoDigests") or [])}
        if descriptor.get("digest"):
            visible_manifests.add(descriptor["digest"])
        if args.registry_release:
            if reference not in (image.get("RepoDigests") or []):
                raise DeploymentError(f"Registry digest mismatch for {service}.")
        elif image["Id"] != item["image_id"]:
            raise DeploymentError(f"The local image tag for {service} changed after validation.")
        if visible_manifests and item["digest"] not in visible_manifests:
            raise DeploymentError(f"Image manifest digest mismatch for {service}.")
        if inspect_config_digest(reference, image, item["digest"]) != item["config_digest"]:
            raise DeploymentError(f"Image config digest mismatch for {service}.")
        ids[service] = (image["Id"], item["digest"] in visible_manifests)
    return ids


def web_client(ca_file):
    try:
        context = ssl.create_default_context(cafile=str(ca_file) if ca_file else None)
    except (OSError, ssl.SSLError):
        raise DeploymentError("--ca-file must contain a readable certificate for the rehearsal HTTPS proxy.") from None
    return build_opener(ProxyHandler({}), HTTPSHandler(context=context))


def await_probe(client, url, step, timeout, accept=lambda response: response.status == 200):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with client.open(url, timeout=min(5, max(0.1, deadline - time.monotonic()))) as response:
                if accept(response):
                    print(f"{step} passed.")
                    return
        except (URLError, OSError, ValueError):
            pass
        time.sleep(2)
    raise DeploymentError(f"{step} did not become available within {timeout} seconds.")


@contextmanager
def deployment_lock(project):
    lock = Path(tempfile.gettempdir()) / f"assessor-deployment-{project}.lock"
    with lock.open("a+b") as handle:
        handle.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise DeploymentError("Another deployment is already running for this Compose project.") from None
        yield


def deploy_or_validate(args):
    if not PROJECT.fullmatch(args.project):
        raise DeploymentError("--project must be a lowercase Compose project name of 2–40 characters.")
    if not PROJECT.fullmatch(args.profile):
        raise DeploymentError("--profile must identify the configuration profile with a safe project-style name.")
    secure_url(args.url, "--url")
    client = web_client(args.ca_file)
    manifest = release_manifest(args.release, args.registry_release)
    base, env = compose(args, manifest)

    def compose_command(flags, step, timeout=60):
        return command([*base, *flags], step, timeout=timeout, env=env)

    config = json.loads(compose_command(["config", "--format", "json"], "Compose configuration"))
    services = validate_target(args, manifest, config)
    validate_application_settings(args, services)
    if not args.registry_release:
        ids = verified_images(args, manifest)
    if args.command == "validate":
        print(f"Configuration validated for {args.profile} ({args.project}).")
        return
    if args.registry_release and not args.allow_registry_deploy:
        raise DeploymentError("Registry deployment requires explicit --allow-registry-deploy.")
    if args.report and args.report.exists():
        raise DeploymentError("--report must identify a new path for this deployment attempt.")

    with deployment_lock(args.project):
        started = time.monotonic()
        if args.registry_release:
            ids = verified_images(args, manifest, pull=True)
        prerequisites = [name for name in ("mariadb", "servicebus") if name in services]
        proxy = ["proxy"] if "proxy" in services else []
        if prerequisites:
            compose_command(["up", "--detach", "--wait", "--wait-timeout", "300", *prerequisites],
                            "Infrastructure startup", timeout=330)
        if "servicebus" in services:
            port = next((p for p in services["servicebus"].get("ports", [])
                         if str(p.get("target")) == "5300" and p.get("host_ip") == "127.0.0.1"), None)
            if port and str(port.get("published", "")).isdecimal():
                await_probe(client, f"http://127.0.0.1:{port['published']}/health", "Emulator health", timeout=300,
                            accept=lambda response: json.load(response).get("status") == "healthy")
        if args.registry_release:
            flags = [*base, "run", "--rm", "--no-deps", "--pull", "never"]
            command([*flags, "migrate", "migration-status"], "Migration identity and schema preflight", timeout=210, env=env)
            runtime = services["api"]["environment"]["ConnectionStrings__DefaultConnection"]
            runtime_env = {**env, "ConnectionStrings__MigrationConnection": runtime}
            command([*flags, "migrate", "migration-status"], "Runtime database identity preflight", timeout=210, env=runtime_env)
        migration = compose_command(["run", "--rm", "--no-deps", "--pull", "never", "migrate"],
                                    "MariaDB migration", timeout=210)
        if not re.search(r"MariaDB migrations: \d+ applied, 0 pending\.", migration):
            raise DeploymentError("MariaDB migration returned without a current schema confirmation.")
        print("MariaDB migration passed.")
        helpers = [name for name in ("proxy", "student-fixture") if name in services]
        if helpers:
            compose_command(["pull", "--policy", "missing", *helpers], "Pull rehearsal helper images", timeout=600)
        compose_command(["up", "--detach", "--no-build", "--pull", "never", "--wait",
                         "--wait-timeout", "120", *DOCKERFILES, *proxy], "Application startup", timeout=150)
        for service, (expected, _) in ids.items():
            containers = compose_command(["ps", "--status", "running", "--quiet", service], f"Find running {service}").splitlines()
            if len(containers) != 1:
                raise DeploymentError(f"Expected exactly one running container for {service}.")
            actual = command(["docker", "inspect", "--format", "{{.Image}}", containers[0]], f"Inspect running {service}").strip()
            if actual != expected:
                raise DeploymentError(f"Running image mismatch for {service}.")
        scope = args.url.rstrip("/")
        await_probe(client, scope + "/health/live", "API liveness", timeout=90)
        await_probe(client, scope + "/health/ready", "API dependency readiness", timeout=90)
        smoke = [sys.executable, str(ROOT / "tools" / "deployment_smoke.py"), "--url", scope]
        if args.ca_file:
            smoke.extend(["--ca", str(args.ca_file.resolve())])
        output = command(smoke, "Deployment smoke test", timeout=DEFAULT_TIMEOUT + DEFAULT_CLEANUP_TIMEOUT + 60)
        print("Deployment smoke test passed.")
        if output:
            print(output.rstrip())
        report = {"format": 1, "commit": manifest["commit"], "project": args.project, "profile": args.profile,
                  "images": {name: {**manifest["images"][name], "running_image_id": image_id,
                                    "manifest_digest_verified": digest_verified}
                             for name, (image_id, digest_verified) in ids.items()},
                  "migration": "current", "liveness": "passed", "readiness": "passed", "smoke": "passed",
                  "elapsed_seconds": round(time.monotonic() - started, 2),
                  "verified_at": datetime.now(timezone.utc).isoformat()}
        if args.report:
            write_json(args.report, report)
        print(f"Deployment verified for {manifest['commit']} ({args.project}).")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="command", required=True)
    builder = actions.add_parser("build", help="build four local images from a committed Git tree")
    builder.add_argument("--commit", required=True)
    builder.add_argument("--release", required=True, type=Path)
    builder.add_argument("--image-prefix", default="assessor-release")
    builder.add_argument("--platform", default="linux/amd64")
    for mode in ("validate", "deploy"):
        target = actions.add_parser(mode, help=f"{mode} an isolated or explicitly authorized Compose target")
        target.add_argument("--project", required=True)
        target.add_argument("--profile", default="rehearsal")
        target.add_argument("--env-file", required=True, type=Path)
        target.add_argument("--overlay", action="append", default=[], type=Path)
        target.add_argument("--release", required=True, type=Path)
        target.add_argument("--url", required=True)
        target.add_argument("--ca-file", type=Path)
        target.add_argument("--registry-release", action="store_true")
        if mode == "deploy":
            target.add_argument("--allow-registry-deploy", action="store_true")
            target.add_argument("--report", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "build":
            build(args)
        else:
            deploy_or_validate(args)
    except DeploymentError as error:
        print(f"Deployment failed. {error}", file=sys.stderr)
        return 1
    except (OSError, ValueError, KeyError):
        print("Deployment failed while processing local files or tool output.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
