#!/usr/bin/env python3
"""Artifact push and pull helper (stdlib only).

The server owns every limit. This script only measures files and moves bytes, so its output
is never trusted on its own: S3 signed headers bind size and sha256, and the server verifies
uploaded objects afterwards.

Usage:
  artifact_transfer_v1.py metadata <path>
      -> {"success", "exit_code", "error", "base_path", "files": [{relative_path, size_bytes, sha256_b64}]}
      (a file, or every regular file under a dir; symlinks and special files are skipped;
       a path with a symlinked component is rejected;
       relative_path is relative to base_path: the dir itself, or the file's parent dir)
  artifact_transfer_v1.py upload <file_name>
      request: {"base_path", "files": [{relative_path, url, headers}], "created_at"}
      -> {"success", "exit_code", "files": [{path, status, error}]}   (never URLs)
  artifact_transfer_v1.py download <file_name> <env_var>
      request: {"base_path", "staging_path", "files": [{relative_path, env_var_index}]}
      env: <env_var> = {"<env_var_index>": url}
      -> {"success", "exit_code", "base_path", "files": [{path, status, error}]}   (never URLs)

The upload request holds presigned URLs, so it is deleted as soon as it is read. Request files
in the same folder whose `created_at` is older than the URL lifetime are deleted on every upload.

A download writes into staging_path and, once every file succeeded, replaces base_path with it.
Entries in staging_path's parent left by killed downloads are deleted on every download.

Exit codes: 0 success, 1 reading the dir or a transfer failed, 2 malformed input (stderr only).
"""

import base64
import hashlib
import http.client
import json
import mimetypes
import os
import shutil
import stat
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import datetime

try:
    import fcntl
except ImportError:  # Windows: swaps of one artifact are not serialized.
    fcntl = None

# Slightly above the 5 minute presigned URL lifetime, so older request files are useless.
STALE_REQUEST_SECONDS = 320
READ_CHUNK = 1024 * 1024
REQUEST_TIMEOUT_SECONDS = 120
UPLOAD_TIMEOUT_SECONDS = 240
DOWNLOAD_TIMEOUT_SECONDS = 240
CONCURRENCY = 8


def _created_at(path: str) -> float | None:
    try:
        with open(path, encoding="utf-8") as fh:
            created_at = json.load(fh)["created_at"]
        return datetime.fromisoformat(created_at.replace("Z", "+00:00")).timestamp()
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        # Missing or half-written (upload in flight): leave it alone.
        return None


def _remove_stale_request_files(requests_dir: str) -> None:
    """Delete request files a failed cleanup left behind once their URLs have expired."""
    now = time.time()
    try:
        entries = list(os.scandir(requests_dir))
    except OSError:
        return
    for entry in entries:
        if not entry.name.endswith(".json") or not entry.is_file(follow_symlinks=False):
            continue
        created_at = _created_at(entry.path)
        if created_at is not None and now - created_at > STALE_REQUEST_SECONDS:
            try:
                os.remove(entry.path)
            except OSError:
                pass


def _remove_stale_staging_dirs(staging_root: str) -> None:
    """Delete staging and replaced dirs that killed downloads left behind."""
    # Also above the download exec timeout, so no live download still writes into an older dir.
    cutoff = time.time() - STALE_REQUEST_SECONDS
    try:
        entries = list(os.scandir(staging_root))
    except OSError:
        return
    for entry in entries:
        try:
            if entry.stat(follow_symlinks=False).st_mtime < cutoff:
                shutil.rmtree(entry.path, ignore_errors=True)
        except OSError:
            pass


def _replace_dir(staging_path: str, base_path: str) -> None:
    old_path = f"{staging_path}.old"
    lock_path = os.path.join(os.path.dirname(base_path), f".{os.path.basename(base_path)}.lock")
    with open(lock_path, "a") as lock:
        # Only the swap is locked, so parallel pulls of one artifact download concurrently and the last one wins.
        if fcntl is not None:
            fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            os.rename(base_path, old_path)
        except FileNotFoundError:
            pass
        os.rename(staging_path, base_path)
    shutil.rmtree(old_path, ignore_errors=True)


def _open_nofollow(path: str) -> int:
    # O_NOFOLLOW fails on a final-component symlink, so the fd we read is the file we checked.
    # Windows has no O_NOFOLLOW (the lstat check is the guard) and needs O_BINARY to skip CRLF translation.
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)
    return os.open(path, flags)


def _is_link(path: str) -> bool:
    # Windows directory junctions are not S_ISLNK, and os.walk enters them even with followlinks=False.
    try:
        st = os.lstat(path)
    except OSError:
        return False
    junction = getattr(st, "st_reparse_tag", 0) == getattr(stat, "IO_REPARSE_TAG_MOUNT_POINT", -1)
    return stat.S_ISLNK(st.st_mode) or junction


def _has_symlink(path: str) -> bool:
    # A symlinked parent dir would point a path that looks like an output file at a file elsewhere.
    # lstat each component rather than comparing to realpath, which on Windows also rewrites case, 8.3 names
    # and mapped drives. Components are not collapsed, so `link/..` is still caught.
    drive, rest = os.path.splitdrive(path)
    if os.altsep:
        rest = rest.replace(os.altsep, os.sep)
    current = drive + os.sep if rest.startswith(os.sep) else drive
    for part in rest.split(os.sep):
        if part in ("", os.curdir):
            continue
        current = os.path.join(current, part)
        if _is_link(current):
            return True
    return False


def _relative(path: str, root: str) -> str:
    # Object keys and server checks use '/' separators on every platform.
    return os.path.relpath(path, root).replace(os.sep, "/")


def _measure(root: str, path: str) -> tuple[dict | None, str | None]:
    """Returns (file, None), (None, error), or (None, None) for entries that are skipped."""
    relative_path = _relative(path, root)
    try:
        if not stat.S_ISREG(os.lstat(path).st_mode):
            # Symlinks and special files are not pushed.
            return None, None
        fd = _open_nofollow(path)
    except OSError as e:
        return None, f"cannot read {relative_path}: {e.strerror}"
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            return None, None
        digest = hashlib.sha256()
        read = 0
        while chunk := os.read(fd, READ_CHUNK):
            digest.update(chunk)
            read += len(chunk)
        if read != st.st_size:
            return None, f"changed while reading: {relative_path}"
        sha256_b64 = base64.b64encode(digest.digest()).decode()
        return {"relative_path": relative_path, "size_bytes": st.st_size, "sha256_b64": sha256_b64}, None
    finally:
        os.close(fd)


def _gather_metadata(path: str) -> tuple[dict, bool]:
    if not os.path.isabs(path):
        raise ValueError("path must be an absolute path")
    is_dir = os.path.isdir(path)
    base_path = path if is_dir else os.path.dirname(path)
    if _has_symlink(path):
        return {"base_path": base_path, "error": f"path must not contain symlinks: {path}", "files": []}, False
    if is_dir:
        result, ok = _gather_dir(path)
        return {"base_path": base_path, **result}, ok
    file, error = _measure(base_path, path)
    if file is None:
        return {"base_path": base_path, "error": error or f"not a file or directory: {path}", "files": []}, False
    return {"base_path": base_path, "error": None, "files": [file]}, True


def _gather_dir(directory: str) -> tuple[dict, bool]:
    files = []
    walk_errors: list[OSError] = []
    # followlinks=False: symlinked dirs are listed in dirnames but never entered.
    for parent, dirnames, filenames in os.walk(directory, onerror=walk_errors.append, followlinks=False):
        dirnames[:] = [d for d in dirnames if not _is_link(os.path.join(parent, d))]
        for name in filenames:
            file, error = _measure(directory, os.path.join(parent, name))
            if error is not None:
                return {"error": error, "files": []}, False
            if file is not None:
                files.append(file)
    if walk_errors:
        e = walk_errors[0]
        return {"error": f"cannot read {_relative(e.filename, directory)}: {e.strerror}", "files": []}, False
    files.sort(key=lambda f: f["relative_path"])
    return {"error": None, "files": files}, True


def _s3_error_code(e: urllib.error.HTTPError) -> str:
    try:
        body = e.read(4096).decode("utf-8", "replace")
    except OSError:
        return "http_error"
    start, end = body.find("<Code>"), body.find("</Code>")
    return body[start + 6 : end] if start != -1 and end > start else "http_error"


def _upload_one(base_path: str, f: dict) -> dict:
    rel = f["relative_path"]
    result = {"path": rel, "status": None, "error": None}
    path = os.path.join(base_path, rel)
    # The signed content-length is the measured size; without it the read below is unbounded.
    size = next((v for k, v in f["headers"].items() if k.lower() == "content-length"), None)
    if not isinstance(size, str) or not (size.isascii() and size.isdigit()):
        result["error"] = "invalid_request: missing or invalid content-length header"
        return result
    size = int(size)
    if _has_symlink(path):
        result["error"] = "read_failed: path contains a symlink"
        return result
    try:
        with os.fdopen(_open_nofollow(path), "rb") as fh:
            if not stat.S_ISREG(os.fstat(fh.fileno()).st_mode):
                result["error"] = "read_failed: not a regular file"
                return result
            # Bounded so a file grown since metadata cannot exhaust memory.
            body = fh.read(size + 1)
    except OSError as e:
        result["error"] = f"read_failed: {e.strerror}"
        return result
    if len(body) != size:
        result["error"] = "read_failed: file changed since metadata"
        return result
    # urllib would otherwise send application/x-www-form-urlencoded, which S3 stores on the object.
    content_type = mimetypes.guess_type(rel)[0] or "application/octet-stream"
    headers = {"Content-Type": content_type, **f["headers"]}
    request = urllib.request.Request(f["url"], data=body, method="PUT", headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as resp:
            result["status"] = resp.status
    except urllib.error.HTTPError as e:
        result["status"] = e.code
        result["error"] = _s3_error_code(e)
    except (urllib.error.URLError, http.client.HTTPException, TimeoutError, OSError) as e:
        result["error"] = f"network: {getattr(e, 'reason', e)}"
    return result


def _download_one(base_path: str, url: str, f: dict) -> dict:
    rel = f["relative_path"]
    result = {"path": rel, "status": None, "error": None}
    target = os.path.normpath(os.path.join(base_path, rel))
    # Keys come from the server, but never write outside the destination.
    escapes = os.path.relpath(target, base_path).split(os.sep)[0] == os.pardir
    if os.path.isabs(rel) or escapes:
        result["error"] = "invalid_path"
        return result
    try:
        os.makedirs(os.path.dirname(target), exist_ok=True)
        # The destination is a staging dir that the caller removes when any download fails, so write in place.
        with urllib.request.urlopen(url, timeout=REQUEST_TIMEOUT_SECONDS) as resp, open(target, "wb") as fh:
            result["status"] = resp.status
            while chunk := resp.read(READ_CHUNK):
                fh.write(chunk)
    except urllib.error.HTTPError as e:
        result["status"] = e.code
        result["error"] = _s3_error_code(e)
    except (urllib.error.URLError, http.client.HTTPException, TimeoutError) as e:
        result["error"] = f"network: {getattr(e, 'reason', e)}"
    except OSError as e:
        result["error"] = f"write_failed: {e.strerror}"
    return result


def _read_request(request_path: str) -> dict:
    try:
        with open(request_path, encoding="utf-8") as fh:
            req = json.load(fh)
    finally:
        try:
            os.remove(request_path)
        except OSError:
            pass
    if not isinstance(req["files"], list) or not req["files"]:
        raise ValueError("files must be a non-empty list")
    return req


def _transfer_all(req: dict, transfer_one, timeout_seconds: int) -> tuple[list, bool]:
    files = req["files"]
    pool = ThreadPoolExecutor(max_workers=CONCURRENCY)
    futures = [pool.submit(transfer_one, f) for f in files]
    done, _ = wait(futures, timeout=timeout_seconds)
    pool.shutdown(wait=False, cancel_futures=True)
    results = [
        future.result() if future in done else {"path": f["relative_path"], "status": None, "error": "timeout"}
        for future, f in zip(futures, files)
    ]
    ok = all(r["error"] is None and r["status"] is not None and 200 <= r["status"] < 300 for r in results)
    return results, ok


def _upload(request_path: str) -> tuple[dict, bool]:
    _remove_stale_request_files(os.path.dirname(os.path.abspath(request_path)))
    req = _read_request(request_path)
    base_path = req["base_path"]
    results, ok = _transfer_all(req, lambda f: _upload_one(base_path, f), UPLOAD_TIMEOUT_SECONDS)
    return {"files": results}, ok


def _download(request_path: str, env_var: str) -> tuple[dict, bool]:
    req = _read_request(request_path)
    base_path, staging_path = req["base_path"], req["staging_path"]
    _remove_stale_staging_dirs(os.path.dirname(os.path.abspath(staging_path)))
    urls = json.loads(os.environ[env_var])
    results, ok = _transfer_all(
        req, lambda f: _download_one(staging_path, urls[str(f["env_var_index"])], f), DOWNLOAD_TIMEOUT_SECONDS
    )
    if ok:
        _replace_dir(staging_path, base_path)
    return {"base_path": base_path, "files": results}, ok


# mode -> (handler, number of args)
MODES = {"metadata": (_gather_metadata, 1), "upload": (_upload, 1), "download": (_download, 2)}


def main() -> int:
    mode = sys.argv[1] if len(sys.argv) > 1 else None
    if mode not in MODES or len(sys.argv) != 2 + MODES[mode][1]:
        print(
            "usage: artifact_transfer_v1.py metadata <path> | upload <file_name> | download <file_name> <env_var>",
            file=sys.stderr,
        )
        return 2
    try:
        result, ok = MODES[mode][0](*sys.argv[2:])
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f"malformed request: {e}", file=sys.stderr)
        return 2
    exit_code = 0 if ok else 1
    print(json.dumps({"success": ok, "exit_code": exit_code, **result}), flush=True)
    return exit_code


if __name__ == "__main__":
    # os._exit: timed-out transfer threads must not keep the process alive.
    os._exit(main())
