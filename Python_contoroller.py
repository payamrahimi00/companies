#!/usr/bin/env python3
"""List Chabokan services, inspect service status, or deploy a Node.js project."""

from __future__ import annotations

import argparse
import json
import os
import sys
import tarfile
import tempfile
import time
from pathlib import Path
from typing import BinaryIO, TypeAlias, Union, cast
from urllib.parse import quote

import requests

JSONValue: TypeAlias = Union[
    None, bool, int, float, str, list["JSONValue"], dict[str, "JSONValue"]
]
Service: TypeAlias = dict[str, JSONValue]
Upload: TypeAlias = tuple[str, BinaryIO, str]

API_BASE = os.getenv(
    "CHABOKAN_API_BASE", "https://hub.chabokan.net/api/v1"
).rstrip("/")
REQUEST_TIMEOUT = (10, 120)
DEPLOY_LOG_TIMEOUT = int(os.getenv("CHABOKAN_DEPLOY_LOG_TIMEOUT", "180"))
DEPLOY_LOG_INTERVAL = int(os.getenv("CHABOKAN_DEPLOY_LOG_INTERVAL", "5"))

EXCLUDED_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__"}
EXCLUDED_FILES = {".env", ".ds_store", "keyapi.env"}
SUCCESS_STATES = {"success", "successful", "succeeded", "complete", "completed", "done"}
FAILURE_STATES = {"failure", "failed", "error", "cancelled", "canceled"}
PENDING_STATES = {
    "pending",
    "queued",
    "created",
    "starting",
    "building",
    "running",
    "deploying",
}


class APIError(RuntimeError):
    """An API request failed or returned an unsuccessful operation result."""


def response_detail(response: requests.Response) -> str:
    try:
        body = cast(JSONValue, response.json())
    except ValueError:
        body = response.text[:1200]

    if isinstance(body, (dict, list)):
        return json.dumps(body, ensure_ascii=False)[:1200]
    return str(body)[:1200]


class ChabokanClient:
    def __init__(self, token: str) -> None:
        token = token.strip()
        if not token:
            raise APIError("CHABOKAN_API_TOKEN is empty.")

        self.session = requests.Session()
        self.session.headers.update(
            {
                "Authorization": f"Token {token}",
                "Accept": "application/json",
            }
        )

    def request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, str] | None = None,
        files: dict[str, Upload] | None = None,
    ) -> JSONValue:
        url = f"{API_BASE}/{path.lstrip('/')}"
        try:
            response = self.session.request(
                method,
                url,
                timeout=REQUEST_TIMEOUT,
                params=params,
                files=files,
            )
        except requests.RequestException as exc:
            raise APIError(f"Could not reach Chabokan API: {exc}") from exc

        if response.status_code == 401:
            detail = response_detail(response)
            raise APIError(
                "401 Unauthorized. Chabokan requires the hub management token "
                "(not an AI API key). Verify the token and Authorization: Token "
                f"header. API response: {detail}"
            )
        if response.status_code == 403:
            raise APIError(
                "403 Forbidden. Check account access, service membership/role, "
                f"or API limits. API response: {response_detail(response)}"
            )
        if response.status_code == 404:
            raise APIError(
                f"404 Not Found for {path!r}. Check the endpoint, the service "
                f"main_name, and account membership. API response: {response_detail(response)}"
            )
        if not response.ok:
            raise APIError(
                f"HTTP {response.status_code} for {path!r}: "
                f"{response_detail(response)}"
            )

        if not response.content:
            return {}
        try:
            return cast(JSONValue, response.json())
        except ValueError as exc:
            raise APIError(
                f"Expected JSON from {path!r}; received: {response.text[:500]}"
            ) from exc


def services_from_response(data: JSONValue) -> list[Service]:
    if isinstance(data, dict) and data.get("success") is False:
        raise APIError(str(data.get("message") or data.get("error") or data))

    services = data.get("services") if isinstance(data, dict) else None
    if not isinstance(services, list):
        raise APIError("The /services/ response did not contain a services array.")

    if not all(isinstance(service, dict) for service in services):
        raise APIError("The /services/ response contains an invalid service entry.")
    return cast(list[Service], services)


def list_services(
    client: ChabokanClient,
    filters: dict[str, str] | None = None,
) -> list[Service]:
    return services_from_response(
        client.request("GET", "services/", params=filters or None)
    )


def get_service(
    client: ChabokanClient,
    main_name: str,
    filters: dict[str, str] | None = None,
) -> Service:
    services = list_services(client, filters)
    for service in services:
        if service.get("main_name") == main_name:
            return service

    available = [
        str(service.get("main_name"))
        for service in services
        if service.get("main_name")
    ]
    names = ", ".join(available) if available else "(none returned)"
    raise APIError(
        f"No service with main_name {main_name!r} is visible to this account. "
        f"Available main_name values: {names}. Check service membership too."
    )


def print_json(label: str, data: JSONValue) -> None:
    print(label)
    print(json.dumps(data, ensure_ascii=False, indent=2))


def should_skip(relative_path: Path) -> bool:
    parts = {part.lower() for part in relative_path.parts}
    name = relative_path.name.lower()

    if parts & EXCLUDED_DIRS or name in EXCLUDED_FILES:
        return True
    if name.startswith(".env."):
        return True
    if name.endswith((".db", ".db-wal", ".db-shm", ".sqlite", ".sqlite3")):
        return True
    return False


def create_project_archive(project_dir: Path, archive_path: Path) -> int:
    root = project_dir.expanduser().resolve()
    if not root.is_dir():
        raise ValueError(f"Project directory does not exist: {root}")
    if not (root / "package.json").is_file():
        raise ValueError(f"No package.json found in the project directory: {root}")

    added = 0
    with tarfile.open(archive_path, "w:gz") as archive:
        for current, dirnames, filenames in os.walk(root, topdown=True):
            current_path = Path(current)
            dirnames[:] = [
                name
                for name in dirnames
                if name.lower() not in EXCLUDED_DIRS
                and not (current_path / name).is_symlink()
            ]

            for filename in filenames:
                file_path = current_path / filename
                relative_path = file_path.relative_to(root)
                if file_path.is_symlink() or should_skip(relative_path):
                    continue
                archive.add(
                    file_path,
                    arcname=relative_path.as_posix(),
                    recursive=False,
                )
                added += 1

    if added == 0:
        raise ValueError("No project files were found to include in the archive.")
    return added


def get_nested_value(data: JSONValue, keys: set[str]) -> JSONValue | None:
    if isinstance(data, dict):
        for key, value in data.items():
            if key.lower() in keys and value is not None:
                return value
        for value in data.values():
            result = get_nested_value(value, keys)
            if result is not None:
                return result
    elif isinstance(data, list):
        for item in data:
            result = get_nested_value(item, keys)
            if result is not None:
                return result
    return None


def deploy_logs(
    client: ChabokanClient,
    main_name: str,
    deploy_name: str | None,
) -> JSONValue:
    path = f"services/{quote(main_name, safe='')}/deploy-logs/"
    params = {"deploy": deploy_name} if deploy_name else None
    return client.request("GET", path, params=params)


def check_deployment(
    client: ChabokanClient,
    main_name: str,
    deploy_name: str | None,
) -> bool:
    deadline = time.monotonic() + DEPLOY_LOG_TIMEOUT

    while True:
        result = deploy_logs(client, main_name, deploy_name)
        if isinstance(result, dict) and result.get("success") is False:
            detail = result.get("message") or result.get("error") or result
            raise APIError(f"Chabokan could not retrieve deployment logs: {detail}")

        print_json("Deployment status and logs:", result)
        failure = get_nested_value(result, {"failure_message", "failure_reason"})
        if failure:
            print(f"Deployment failed: {failure}", file=sys.stderr)
            return False

        status = get_nested_value(result, {"status"})
        normalized = str(status).strip().lower() if status is not None else ""
        if normalized in FAILURE_STATES:
            print(f"Deployment failed (status: {status}).", file=sys.stderr)
            return False
        if normalized in SUCCESS_STATES:
            print(f"Deployment succeeded (status: {status}).")
            return True
        if normalized not in PENDING_STATES:
            print(
                "The API returned no recognized final deployment status. "
                "Review the status and logs above or check Chabokan's panel."
            )
            return False
        if time.monotonic() >= deadline:
            print(
                f"Deployment is still {status!r} after waiting "
                f"{DEPLOY_LOG_TIMEOUT} seconds. Check Chabokan's panel."
            )
            return False
        time.sleep(DEPLOY_LOG_INTERVAL)


def deploy(client: ChabokanClient, main_name: str, project_dir: Path) -> bool:
    service = get_service(client, main_name, {"has_deploy": "true"})
    if service.get("has_deploy") is False:
        raise APIError(f"Service {main_name!r} does not report deployment support.")

    with tempfile.TemporaryDirectory(prefix="chabokan-deploy-") as temp_dir:
        archive_path = Path(temp_dir) / "release.tar.gz"
        count = create_project_archive(project_dir, archive_path)
        print(f"Prepared release.tar.gz with {count} files.")

        endpoint = f"services/{quote(main_name, safe='')}/deploy/"
        with archive_path.open("rb") as bundle:
            result = client.request(
                "POST",
                endpoint,
                files={"file": ("release.tar.gz", bundle, "application/gzip")},
            )

    print_json("Deployment request response:", result)
    if isinstance(result, dict) and result.get("success") is False:
        detail = result.get("message") or result.get("error") or result
        raise APIError(f"Chabokan rejected the deployment request: {detail}")

    deploy_name = get_nested_value(result, {"deploy"})
    if deploy_name is not None:
        deploy_name = str(deploy_name)
        print(f"Checking deployment {deploy_name!r}.")
    else:
        print("No deployment name returned; checking the latest deployment.")

    return check_deployment(client, main_name, deploy_name)


def show_services(
    client: ChabokanClient,
    filters: dict[str, str] | None = None,
) -> None:
    services = list_services(client, filters)
    if not services:
        print("No services are visible to this account.")
        return
    for service in services:
        print(
            f"{service.get('main_name', '(missing main_name)')}\t"
            f"status={service.get('status', '(unknown)')}\t"
            f"platform={service.get('platform', '(unknown)')}"
        )


def show_cloud_servers(client: ChabokanClient) -> None:
    result = client.request("GET", "cloudservers/")
    if isinstance(result, dict) and result.get("success") is False:
        detail = result.get("message") or result.get("error") or result
        raise APIError(f"Chabokan could not retrieve cloud servers: {detail}")

    servers = result.get("user_cloud_servers") if isinstance(result, dict) else None
    if not isinstance(servers, list):
        raise APIError(
            "The /cloudservers/ response did not contain user_cloud_servers."
        )
    print_json("Cloud servers:", servers)


def show_service_status(client: ChabokanClient, main_name: str) -> None:
    service = get_service(client, main_name)
    print_json("Service status:", service)


def get_api_token() -> str | None:
    token = os.getenv("CHABOKAN_API_TOKEN")
    if token and token.strip():
        return token

    token_file = Path("keyapi.env")
    if not token_file.is_file():
        return None
    for line in token_file.read_text(encoding="utf-8").splitlines():
        key, separator, value = line.partition("=")
        if separator and key.strip() == "CHABOKAN_API_TOKEN":
            return value.strip().strip("\"'")
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "action",
        choices=("services", "cloudservers", "status", "deploy"),
    )
    parser.add_argument(
        "--service-name",
        help="Exact main_name returned by GET /services/",
    )
    parser.add_argument("--project-path", type=Path)
    parser.add_argument("--status", help="Filter services by status, e.g. on")
    parser.add_argument("--not-status", help="Exclude services with this status")
    parser.add_argument(
        "--has-deploy",
        action="store_true",
        help="List only services that support deployment",
    )
    parser.add_argument(
        "--has-custom-plan",
        action="store_true",
        help="List only services with a custom plan",
    )
    args = parser.parse_args()

    try:
        token = get_api_token()
    except OSError as exc:
        print(f"Could not read keyapi.env: {exc}", file=sys.stderr)
        return 2
    if not token or not token.strip():
        print(
            "Set CHABOKAN_API_TOKEN in the environment or in keyapi.env to a "
            "Chabokan hub management token (not an AI API key).",
            file=sys.stderr,
        )
        return 2
    if args.action in {"status", "deploy"} and not args.service_name:
        parser.error("--service-name is required for status and deploy")
    if args.action == "deploy" and args.project_path is None:
        parser.error("--project-path is required for deploy")

    try:
        client = ChabokanClient(token)
        if args.action == "services":
            filters: dict[str, str] = {}
            if args.status:
                filters["status"] = args.status
            if args.not_status:
                filters["not_status"] = args.not_status
            if args.has_deploy:
                filters["has_deploy"] = "true"
            if args.has_custom_plan:
                filters["has_custom_plan"] = "true"
            show_services(client, filters)
            return 0
        if args.action == "cloudservers":
            show_cloud_servers(client)
            return 0
        if args.action == "status":
            assert args.service_name is not None
            show_service_status(client, args.service_name)
            return 0

        assert args.service_name is not None
        assert args.project_path is not None
        return 0 if deploy(client, args.service_name, args.project_path) else 1
    except (APIError, OSError, ValueError, tarfile.TarError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
