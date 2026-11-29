#!/usr/bin/env python3
"""Encrypted, account-scoped offsite backup for the active DOMINA Mirror VPS.

Run as root on the Hostinger VPS. Never log the service-role key or archive data.
"""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from urllib.error import HTTPError
from urllib.request import Request, urlopen


ROOT = Path("/opt/domina-mirror")
STATE = Path("/var/lib/domina-mirror-backup")
CERT = STATE / "mirror-backup-cert.pem"
ENV = ROOT / "secrets/worker.env"
SUPABASE = "https://vjzoxwufoaubofcdkauh.supabase.co"
BUCKET = "domina-mirror-backups"
NAME = re.compile(r"^mirror-\d{8}T\d{6}Z\.p7m$")
MAX_BYTES = 49_000_000  # Safely below Supabase Free's 50 MB object limit.
KEEP = 14


def run(*args: str, **kwargs: object) -> None:
    subprocess.run(args, check=True, **kwargs)


def service_key() -> str:
    # This file is private to the VPS and already used by the live worker.
    for line in ENV.read_text(encoding="utf-8").splitlines():
        if line.startswith("SUPABASE_SERVICE_ROLE_KEY="):
            value = line.split("=", 1)[1].strip().strip("\"'")
            if value:
                return value
    raise RuntimeError("SUPABASE_SERVICE_ROLE_KEY absent from worker.env")


def request(method: str, path: str, key: str, body: bytes | None = None,
            content_type: str | None = None) -> bytes:
    headers = {"apikey": key, "Authorization": f"Bearer {key}"}
    if content_type:
        headers["Content-Type"] = content_type
    req = Request(SUPABASE + path, data=body, headers=headers, method=method)
    try:
        with urlopen(req, timeout=120) as response:
            return response.read()
    except HTTPError as exc:
        # Supabase error payloads could contain sensitive request context.
        raise RuntimeError(f"Storage API {method} failed (HTTP {exc.code})") from None


def snapshot(destination: Path) -> None:
    destination.mkdir(mode=0o700)
    for source_name in ("sessions", "current", "secrets"):
        source = ROOT / source_name
        if not source.is_dir():
            raise RuntimeError(f"Missing source directory: {source_name}")
        target = destination / source_name
        target.mkdir(mode=0o700)
        run("rsync", "-a", "--", str(source) + "/", str(target) + "/")
    shutil.copy2(ROOT / "compose.yaml", destination / "compose.yaml")
    if not (destination / "secrets/worker.env").is_file():
        raise RuntimeError("worker.env absent from snapshot")
    json_files = list((destination / "sessions").rglob("*.json"))
    if not json_files:
        raise RuntimeError("No WhatsApp session JSON in snapshot")
    for item in json_files:
        with item.open("rb") as file:
            json.load(file)
    print(f"snapshot_valid: session_json={len(json_files)}", flush=True)


def encrypt(snapshot_dir: Path, encrypted: Path) -> None:
    tar = subprocess.Popen(
        ["tar", "-C", str(snapshot_dir), "-czf", "-", "."],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
    )
    assert tar.stdout is not None
    try:
        with encrypted.open("wb") as output:
            crypt = subprocess.run(
                ["openssl", "cms", "-encrypt", "-binary", "-aes256", "-stream",
                 "-outform", "DER", "-recip", str(CERT)],
                stdin=tar.stdout, stdout=output, stderr=subprocess.DEVNULL,
                check=False,
            )
    finally:
        tar.stdout.close()
    if tar.wait() or crypt.returncode:
        raise RuntimeError("Archive or encryption failed")
    if encrypted.stat().st_size <= 0 or encrypted.stat().st_size >= MAX_BYTES:
        raise RuntimeError("Encrypted archive is empty or exceeds safe object size")


def uploaded_names(key: str) -> list[str]:
    raw = request("POST", f"/storage/v1/object/list/{BUCKET}", key,
                  json.dumps({"prefix": "", "limit": 1000, "offset": 0}).encode(),
                  "application/json")
    rows = json.loads(raw)
    if not isinstance(rows, list):
        raise RuntimeError("Storage listing was not a list")
    return sorted(row["name"] for row in rows if isinstance(row, dict)
                  and isinstance(row.get("name"), str) and NAME.fullmatch(row["name"]))


def main() -> None:
    os.umask(0o077)
    if os.geteuid() != 0:
        raise RuntimeError("Run as root to preserve session and secret permissions")
    STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not CERT.is_file():
        raise RuntimeError("Backup public certificate is missing")
    with (STATE / "backup.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        key = service_key()
        name = datetime.now(timezone.utc).strftime("mirror-%Y%m%dT%H%M%SZ.p7m")
        with tempfile.TemporaryDirectory(prefix="capture-", dir=STATE) as temp:
            tempdir = Path(temp)
            stage = tempdir / "snapshot"
            snapshot(stage)
            encrypted = tempdir / name
            encrypt(stage, encrypted)
            payload = encrypted.read_bytes()
            digest = hashlib.sha256(payload).digest()
            request("POST", f"/storage/v1/object/{BUCKET}/{name}", key, payload,
                    "application/pkcs7-mime")
            downloaded = request("GET", f"/storage/v1/object/{BUCKET}/{name}", key)
            if hashlib.sha256(downloaded).digest() != digest:
                raise RuntimeError("Uploaded backup failed authenticated readback")
            print(f"verified: {name} bytes={len(payload)} sha256={digest.hex()}", flush=True)
            # Retention runs only after a verified new copy. This bucket is dedicated to
            # DOMINA Mirror and only exact backup filenames are eligible for deletion.
            old = uploaded_names(key)[:-KEEP]
            if old:
                request("DELETE", f"/storage/v1/object/{BUCKET}", key,
                        json.dumps({"prefixes": old}).encode(), "application/json")
                print(f"retention_removed: {len(old)}", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Keep exception type/details out of logs if they could include secrets.
        print(f"backup_failed: {type(error).__name__}: {error}", file=sys.stderr)
        sys.exit(1)
