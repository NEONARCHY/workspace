"""Package the frozen recipient-groups robot update using only local build inputs."""

import argparse
import difflib
import hashlib
import io
import json
import os
import stat
import tempfile
import zipfile
from pathlib import Path

RELEASE = "20261201-recipient-groups"
SPEC = "YuksalishAIReferent.spec"
EXECUTABLE = "YuksalishAIReferent.exe"
ARCHIVE = "YuksalishAIReferent-recipient-groups-20261201.zip"
CHECKSUMS = "SHA256SUMS.txt"
RELEASE_DIR = Path(__file__).resolve().parents[1] / "releases" / RELEASE


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def file_sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def is_link(path: Path) -> bool:
    attributes = getattr(path.lstat(), "st_file_attributes", 0)
    return path.is_symlink() or bool(attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def read_source(root: Path) -> dict[str, bytes]:
    spec = root / SPEC
    if is_link(spec) or not spec.is_file():
        raise ValueError(f"Expected a regular {SPEC} in {root}")
    files = {SPEC: spec.read_bytes()}
    for name in ("src", "tests"):
        start = root / name
        if is_link(start) or not start.is_dir():
            raise ValueError(f"Expected a regular {name}/ in {root}")
        for folder, directories, filenames in os.walk(start):
            parent = Path(folder)
            directories[:] = [item for item in directories if not is_link(parent / item)]
            for filename in filenames:
                path = parent / filename
                if path.suffix != ".py":
                    continue
                if is_link(path) or not path.is_file():
                    raise ValueError(f"Expected a regular source file: {path}")
                files[path.relative_to(root).as_posix()] = path.read_bytes()
    return files


def verify_baseline(root: Path, sources: dict[str, bytes]) -> None:
    manifest = json.loads((root / "source-manifest.json").read_text(encoding="utf-8-sig"))
    if not isinstance(manifest, list):
        raise ValueError("Expected a list in the baseline source-manifest.json")
    submitted = {entry["path"]: entry["sha256"] for entry in manifest}
    expected = {name for name in sources if name != SPEC or name in submitted}
    if len(submitted) != len(manifest) or submitted.keys() != expected:
        raise ValueError("The baseline manifest does not match the source snapshot paths")
    for name, digest in submitted.items():
        if not isinstance(digest, str) or sha256(sources[name]) != digest.lower():
            raise ValueError(f"Baseline hash mismatch: {name}")


def patch_path(prefix: bytes, name: str) -> bytes:
    path = prefix + name.encode("utf-8")
    if all(33 <= byte < 127 and byte not in b'"\\' for byte in path):
        return path
    encoded = bytearray(b'"')
    for byte in path:
        if byte in b'"\\':
            encoded.extend(b"\\" + bytes([byte]))
        elif byte < 32 or byte >= 127:
            encoded.extend(f"\\{byte:03o}".encode("ascii"))
        else:
            encoded.append(byte)
    return bytes(encoded) + b'"'


def git_blob(data: bytes | None) -> bytes:
    if data is None:
        return b"0" * 40
    blob = f"blob {len(data)}\0".encode("ascii") + data
    return hashlib.sha1(blob, usedforsecurity=False).hexdigest().encode("ascii")


def source_patch(before: dict[str, bytes], after: dict[str, bytes]) -> bytes:
    result = io.BytesIO()
    for name in sorted(before.keys() | after.keys()):
        old, new = before.get(name), after.get(name)
        if old == new:
            continue
        a, b = patch_path(b"a/", name), patch_path(b"b/", name)
        result.write(b"diff --git " + a + b" " + b + b"\n")
        if old is None:
            result.write(b"new file mode 100644\n")
        if new is None:
            result.write(b"deleted file mode 100644\n")
        mode = b" 100644" if old is not None and new is not None else b""
        result.write(b"index " + git_blob(old) + b".." + git_blob(new) + mode + b"\n")
        lines = difflib.diff_bytes(
            difflib.unified_diff,
            io.BytesIO(old or b"").readlines(), io.BytesIO(new or b"").readlines(),
            a if old is not None else b"/dev/null",
            b if new is not None else b"/dev/null",
        )
        for line in lines:
            result.write(line)
            if not line.endswith(b"\n"):
                result.write(b"\n\\ No newline at end of file\n")
    return result.getvalue()


def checksum_list(digests: dict[str, str]) -> bytes:
    lines = (f"{digest}  {name}\n" for name, digest in sorted(digests.items()))
    return "".join(lines).encode("utf-8")


def write_update(
    destination: Path, exe: Path, payloads: dict[str, bytes],
) -> None:
    hashes = {name: sha256(data) for name, data in payloads.items()}
    hashes[EXECUTABLE] = file_sha256(exe)
    payloads = {**payloads, CHECKSUMS: checksum_list(hashes)}
    hashes[CHECKSUMS] = sha256(payloads[CHECKSUMS])
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.write(exe, EXECUTABLE)
        for name, data in sorted(payloads.items()):
            archive.writestr(name, data)
    with zipfile.ZipFile(destination) as archive:
        if sorted(archive.namelist()) != sorted(hashes):
            raise ValueError("Invalid ZIP member list")
        for name, expected in hashes.items():
            with archive.open(name) as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                    raise ValueError(f"ZIP member hash mismatch: {name}")


def write_atomic(destination: Path, data: bytes) -> None:
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as handle:
        temporary = Path(handle.name)
    try:
        temporary.write_bytes(data)
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)


def package(robot_root: Path, baseline_root: Path, exe: Path, output_dir: Path) -> Path:
    before = read_source(baseline_root)
    verify_baseline(baseline_root, before)
    after = read_source(robot_root)
    if is_link(exe) or not exe.is_file() or exe.suffix.lower() != ".exe":
        raise ValueError(f"Expected the built Windows executable: {exe}")
    with exe.open("rb") as stream:
        if stream.read(2) != b"MZ":
            raise ValueError(f"Missing Windows executable signature: {exe}")
    patch = source_patch(before, after)
    manifest = {
        "release": RELEASE,
        "patchSha256": sha256(patch),
        "files": {
            name: {
                "before": sha256(before[name]) if name in before else None,
                "after": sha256(after[name]) if name in after else None,
            }
            for name in sorted(before.keys() | after.keys())
        },
    }
    payloads = {f"source-overlay/{name}": data for name, data in after.items()}
    payloads["README.md"] = (RELEASE_DIR / "README.md").read_bytes()
    output_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output_dir) as temporary:
        staged = Path(temporary) / ARCHIVE
        write_update(staged, exe, payloads)
        external_checksums = checksum_list({ARCHIVE: file_sha256(staged)})
        staged.replace(output_dir / ARCHIVE)
    write_atomic(output_dir / CHECKSUMS, external_checksums)
    write_atomic(RELEASE_DIR / "source.patch", patch)
    write_atomic(
        RELEASE_DIR / "source-sha256.json",
        (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8"),
    )
    return output_dir / ARCHIVE


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("robot-root", "baseline-root", "exe", "output-dir"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    try:
        print(package(args.robot_root, args.baseline_root, args.exe, args.output_dir))
    except (OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile) as error:
        parser.exit(1, f"{parser.prog}: {error}\n")


if __name__ == "__main__":
    main()
