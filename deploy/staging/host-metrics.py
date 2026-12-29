#!/usr/bin/env python3
"""Write project-scoped node_exporter textfiles without exposing the Docker socket."""
import argparse
import datetime
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time

EVENTS = ("backup", "verified_restore")
SERVICES = {"api", "edge", "postgres", "prometheus", "grafana", "node-exporter",
            "postgres-exporter", "mailpit"}


def publish(path, lines, initial=False):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as out:
        out.write("\n".join(lines) + "\n")
    temp = Path(out.name)
    try:
        temp.chmod(0o644)
        if initial:
            # Concurrent initialization must never replace a successful event.
            try:
                os.link(temp, path)
            except FileExistsError:
                pass
        else:
            temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def containers(project):
    ids = subprocess.check_output([
        "docker", "ps", "-aq", "--filter", f"label=com.docker.compose.project={project}",
        "--filter", "label=com.docker.compose.oneoff=False",
    ], text=True).split()
    if not ids:
        raise SystemExit("No Compose containers found")
    fmt = '{{index .Config.Labels "com.docker.compose.service"}} {{.RestartCount}} {{.State.StartedAt}}'
    rows = subprocess.check_output(["docker", "inspect", "--format", fmt, *ids], text=True)
    lines = []
    for row in rows.splitlines():
        service, count, started = row.split()
        if service not in SERVICES or started.startswith("0001-"):
            continue
        label = f'{{container_service="{service}"}}'
        start = datetime.datetime.strptime(started[:19], "%Y-%m-%dT%H:%M:%S")
        epoch = int(start.replace(tzinfo=datetime.timezone.utc).timestamp())
        lines.append(f"studify_container_restarts{label} {int(count)}")
        lines.append(f"studify_container_started_timestamp_seconds{label} {epoch}")
    if not lines:
        raise SystemExit("No monitored containers found")
    lines.append(f"studify_container_snapshot_timestamp_seconds {int(time.time())}")
    return lines


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project")
    parser.add_argument("action", choices=("init", "snapshot", *EVENTS), default="snapshot", nargs="?")
    args = parser.parse_args()
    if not re.fullmatch("[a-z0-9][a-z0-9_-]*", args.project):
        parser.error("invalid Compose project")
    directory = Path(__file__).resolve().parent / ".metrics" / args.project
    directory.mkdir(parents=True, exist_ok=True)
    directory.chmod(0o755)
    for event in EVENTS:
        recorded = args.action == event
        name = f"studify_last_{event}"
        lines = [f"{name}_available {int(recorded)}"]
        if recorded:
            lines.append(f"{name}_timestamp_seconds {int(time.time())}")
        publish(directory / f"{event}.prom", lines, initial=not recorded)
    if args.action == "snapshot":
        publish(directory / "containers.prom", containers(args.project))


if __name__ == "__main__":
    main()
