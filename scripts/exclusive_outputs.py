"""Exclusive creation of a release archive and its SHA-512 sidecar, with cleanup aimed at what one run created.

write_new_files() creates each output with exclusive creation, so it never opens for writing or replaces a file that
already exists at an output path. If creating or writing an output fails, every handle is closed before cleanup starts.
The run then tries to remove each output it created, and only if a check made just before the removal finds that the
path still names that file: the device and inode recorded through the handle that created it. Each removal, and each
file left behind with its reason, is reported on standard error as far as standard error can be written; a report that
cannot be written stops neither the cleanup nor the original error, which is raised again.

Limits. This is not a transaction: the outputs are created one after the other and never appear together atomically.
The identity check narrows, but cannot close, the window in which another process changing the output folder can race
the removal: a file moved into place between the check and the removal could be removed, and this run's file could be
left behind. If the packager is ended abruptly (killed, crashed, or the machine stops), no cleanup runs, and a partial
archive, or a missing or partial sidecar, can remain. Verify every archive against its sidecar, and delete the outputs
of an interrupted run by hand.
"""
import os
import stat
import sys


def write_new_files(outputs):
    """Create each (path, bytes) of `outputs` in order; on any failure remove only this run's files and re-raise."""
    created = []
    try:
        for path, data in outputs:
            with path.open("xb") as handle:
                try:
                    identity = _identity(os.fstat(handle.fileno()))
                except OSError:
                    created.append((path, None))
                    raise
                created.append((path, identity))
                handle.write(data)
    except BaseException:
        _remove_created(created)
        raise


def _identity(info):
    return info.st_dev, info.st_ino


def _remove_created(created):
    for path, identity in reversed(created):
        if identity is None:
            _report(f"{path.name} was left in place: this run created it but could not record which file it is.")
            continue
        try:
            info = os.lstat(path)
        except FileNotFoundError:
            _report(f"{path.name} was created by this run and is already gone.")
            continue
        except OSError as error:
            _report(f"{path.name} was left in place: it could not be examined ({error.strerror}).")
            continue
        if not stat.S_ISREG(info.st_mode) or _identity(info) != identity:
            _report(f"{path.name} was left in place: the path no longer names the file this run created.")
            continue
        try:
            path.unlink()
        except OSError as error:
            _report(f"{path.name} was created by this run but could not be removed ({error.strerror}); delete it by hand.")
        else:
            _report(f"Removed {path.name}, created by this run.")


def _report(message):
    # Best effort: a report that cannot be written must not stop the cleanup or replace the original error.
    try:
        print(message, file=sys.stderr)
    except Exception:
        pass
