import argparse
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import deploy


MANAGED_ID = "11111111-2222-3333-4444-555555555555"
EMULATOR = ("Endpoint=sb://servicebus;SharedAccessKeyName=RootManageSharedAccessKey;"
            "SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;")


def target(external=False):
    images = {name: {"reference": f"registry.example.invalid/{name}@sha256:{'a' * 64}",
                     "image_id": "sha256:" + "b" * 64}
              for name in deploy.DOCKERFILES}
    args = argparse.Namespace(command="deploy", registry_release=external,
                              project="poc49-check", profile="poc49-check", ca_file=None,
                              url="https://validation.example.invalid")
    broker = ({"ServiceBus__FullyQualifiedNamespace": "sandbox.servicebus.windows.net",
               "ServiceBus__ManagedIdentityClientId": MANAGED_ID} if external else
              {"SERVICE_BUS_CONNECTION_STRING": EMULATOR})
    api = {
        "ASPNETCORE_URLS": "http://+:8080", "ASPNETCORE_ENVIRONMENT": "Staging",
        "Database__RequireTls": "true" if external else "false",
        "Sources__Student__BaseAddress": "http://student-publisher:8080/",
        "Sources__Assessor__BaseAddress": "http://assessor-publisher:8080/",
        "Sources__Student__TimeoutSeconds": "10", "Sources__Assessor__TimeoutSeconds": "10",
        "AssignmentFeedback__TimeoutSeconds": "8", "Demo__ReferenceDate": "2026-12-14",
        "ReverseProxy__KnownProxies__0": "172.30.49.10",
    }
    host = "mariadb.example.invalid" if external else "mariadb"
    ssl_mode = "VerifyFull" if external else "Disabled"

    def database(user):
        return f"Server={host};Database=assignments;User ID={user};Password=test-only;SslMode={ssl_mode}"

    api["ConnectionStrings__DefaultConnection"] = database("assignment_runtime")
    ref = "reference" if external else "image_id"
    services = {name: {"image": item[ref], "environment": dict(broker)}
                for name, item in images.items()}
    services["api"]["environment"].update(api)
    services["migrate"] = {
        "image": images["api"][ref], "command": ["migrate"], "environment": {
            "ASPNETCORE_ENVIRONMENT": "Staging", "Database__RequireTls": api["Database__RequireTls"],
            "ConnectionStrings__MigrationConnection": database("assignment_migrator"),
        },
    }
    return args, {"images": images}, {"services": services}


class ApplicationPreflightTests(unittest.TestCase):
    def assert_rejected_before_target_changes(self, component, key, value, message, *, external=True):
        args, manifest, config = target(external)
        settings = config["services"][component]["environment"]
        if value is None:
            settings.pop(key)
        else:
            settings[key] = value
        args.release = Path("unused.json")

        calls = []
        real_command = deploy.command

        def preflight_commands(command, step, **kwargs):
            calls.append(step)
            if step == "Compose configuration":
                self.assertEqual(["config", "--format", "json"], command[-3:])
                return json.dumps(config)
            if step == "Application configuration":
                return real_command(command, step, **kwargs)
            self.fail(f"Invalid preflight reached {step}")

        with (patch.object(deploy, "release_manifest", return_value=manifest),
              patch.object(deploy, "compose", return_value=(["docker", "compose"], {})),
              patch.object(deploy, "command", side_effect=preflight_commands),
              patch.object(deploy, "deployment_lock") as lock):
            with self.assertRaisesRegex(deploy.DeploymentError, message) as error:
                deploy.deploy_or_validate(args)
            lock.assert_not_called()
        self.assertEqual(["Compose configuration", "Application configuration"], calls)
        self.assertNotIn("sensitive-example", str(error.exception))

    def test_existing_rehearsal_configuration(self):
        args, manifest, config = target()
        deploy.validate_application_settings(args, deploy.validate_target(args, manifest, config))

    def test_external_configuration_with_valid_managed_id(self):
        args, manifest, config = target(external=True)
        deploy.validate_application_settings(args, deploy.validate_target(args, manifest, config))

    def test_empty_managed_identity_on_each_component(self):
        for component in deploy.DOCKERFILES:
            with self.subTest(component=component):
                self.assert_rejected_before_target_changes(
                    component, "ServiceBus__ManagedIdentityClientId", "00000000-0000-0000-0000-000000000000",
                    "ManagedIdentityClientId")

    def test_malformed_managed_identity(self):
        self.assert_rejected_before_target_changes(
            "assessment-consumer", "ServiceBus__ManagedIdentityClientId", "sensitive-example", "ManagedIdentityClientId")

    def test_missing_database_setting(self):
        self.assert_rejected_before_target_changes(
            "api", "ConnectionStrings__DefaultConnection", None, "DefaultConnection is required")

    def test_conflicting_broker_authentication(self):
        self.assert_rejected_before_target_changes(
            "student-publisher", "SERVICE_BUS_CONNECTION_STRING", EMULATOR, "cannot be combined")

    def test_unknown_database_option(self):
        self.assert_rejected_before_target_changes(
            "api", "ConnectionStrings__DefaultConnection",
            "Server=db;Database=assignments;User ID=runtime;Password=test-only;Unexpected=sensitive-example",
            "not a valid MariaDB connection string")

    def test_weak_migration_tls_mode(self):
        self.assert_rejected_before_target_changes(
            "migrate", "ConnectionStrings__MigrationConnection",
            "Server=mariadb.example.invalid;Database=assignments;User ID=migrator;Password=test-only;SslMode=Required",
            "SslMode=VerifyFull")

    def test_invalid_source_url(self):
        self.assert_rejected_before_target_changes(
            "api", "Sources__Assessor__BaseAddress", "http://user:sensitive-example@host/", "Sources:Assessor:BaseAddress")

    def test_invalid_source_timeout(self):
        self.assert_rejected_before_target_changes("api", "Sources__Student__TimeoutSeconds", "301", "Sources:Student:TimeoutSeconds")

    def test_incompatible_broker_entity_path(self):
        self.assert_rejected_before_target_changes(
            "assessment-consumer", "SERVICE_BUS_CONNECTION_STRING", EMULATOR + "EntityPath=student-events;",
            "EntityPath incompatible", external=False)

    def test_example_only_flag_cannot_start_a_full_deployment(self):
        self.assert_rejected_before_target_changes("api", "Demo__ExampleOnly", "true", "Demo:ExampleOnly")

    def test_unrestricted_forwarding_is_rejected(self):
        self.assert_rejected_before_target_changes(
            "api", "ASPNETCORE_FORWARDEDHEADERS_ENABLED", "true", "ReverseProxy:KnownProxies")


class ComposeEnvironmentTests(unittest.TestCase):
    def test_development_exports_are_removed_only_from_child_environment(self):
        args, manifest, _ = target()
        args.overlay = []
        with tempfile.TemporaryDirectory() as directory:
            args.env_file = Path(directory) / "target.env"
            args.env_file.touch()
            contaminated = {"ConnectionStrings__DefaultConnection": "development-database",
                            "assignment_password": "development-password",
                            "ASSIGNMENT_TEST_PASSWORD": "development-test-password",
                            "SERVICE_BUS_CONNECTION_STRING": "development-broker",
                            "API_PORT": "18047"}
            with patch.dict(os.environ, contaminated):
                command, child = deploy.compose(args, manifest)
                self.assertIn(str(args.env_file.resolve()), command)
                self.assertEqual("18047", child["API_PORT"])
                self.assertEqual(manifest["images"]["api"]["image_id"], child["API_IMAGE"])
                self.assertTrue(deploy.DEVELOPMENT_EXPORTS.isdisjoint(key.upper() for key in child))
                for key, value in contaminated.items():
                    self.assertEqual(value, os.environ[key])


if __name__ == "__main__":
    unittest.main()
