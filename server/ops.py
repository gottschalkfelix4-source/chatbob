"""Read-only, tenant-wide maintenance indicators. Archives stay outside the web container."""

import shutil

from fastapi import APIRouter

from .auth import User
from .db import db, folder, now
from .policy import current

router = APIRouter(prefix="/api/admin")


def database_size():
    total = 0
    for suffix in ("", "-wal", "-shm"):
        try:
            total += (folder() / ("chatbob.sqlite" + suffix)).stat().st_size
        except FileNotFoundError:
            # WAL and SHM disappear when the final connection closes.
            continue
    return total


def storage_metrics():
    """Keep the other measurements available if the filesystem declines one probe."""
    try:
        disk = shutil.disk_usage(folder())
    except OSError:
        disk = None
    try:
        size = database_size()
    except OSError:
        size = None
    return disk, size


@router.get("/backups")
def backup_status(p: User):
    with db() as c:
        current(c, p.session).require_admin()
        cleanup = c.setting("ops.cleanup")
        if cleanup:
            cleanup["recent"] = 0 <= now() - cleanup["at"] <= 180_000
        disk, size = storage_metrics()
        return {
            "schema": c.one("PRAGMA user_version")["user_version"],
            "free": disk.free if disk else None,
            "size": size,
            "cleanup": cleanup,
            "last": {
                name: c.setting("ops." + name)
                for name in ("backup", "verify", "policy", "policy_verify", "restore", "drill")
            },
            "events": c.all(
                "SELECT at, action, result FROM audit WHERE action IN ('ops.backup', 'ops.verify', "
                "'ops.policy', 'ops.policy_verify', 'ops.restore', 'ops.key', 'ops.drill') ORDER BY n DESC LIMIT 25"
            ),
        }
