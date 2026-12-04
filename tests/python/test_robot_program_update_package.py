import hashlib
import importlib.util
import json
import subprocess
import zipfile
from pathlib import Path

import pytest

MODULE = (
    Path(__file__).resolve().parents[2]
    / "integrations/exat/tools/package_multirecipient_update.py"
)
SPEC = importlib.util.spec_from_file_location("robot_program_packager", MODULE)
assert SPEC and SPEC.loader
packager = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(packager)


def write_baseline(root: Path, files: dict[str, bytes]) -> None:
    for name, data in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    (root / "source-manifest.json").write_text(
        json.dumps([
            {"path": name, "sha256": hashlib.sha256(data).hexdigest()}
            for name, data in files.items()
        ]), encoding="utf-8",
    )


def test_named_release_keeps_previous_release_and_round_trips_source(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    before, after = tmp_path / "before", tmp_path / "after"
    original = {
        packager.SPEC: b"# reviewed spec\n",
        "src/main.py": b"VALUE = 1\n",
        "tests/old_test.py": b"# old\n",
    }
    updated = {
        packager.SPEC: original[packager.SPEC],
        "src/main.py": b"VALUE = 2\n",
        "tests/new_test.py": b"# new\n",
    }
    write_baseline(before, original)
    write_baseline(after, updated)
    release = tmp_path / "new-release"
    previous = tmp_path / "previous-release"
    previous.mkdir()
    (previous / "README.md").write_text("Previous release.", encoding="utf-8")
    (previous / "source.patch").write_bytes(b"preserve previous patch")
    monkeypatch.setattr(packager, "RELEASE_DIR", previous)
    release.mkdir()
    (release / "README.md").write_text("Program-only update.", encoding="utf-8")
    exe = tmp_path / "robot.exe"
    exe.write_bytes(b"MZ-synthetic-unit-fixture")
    archive = packager.package(
        after, before, exe, tmp_path / "out",
        release="new-release", release_dir=release, archive_name="robot-new.zip",
    )
    assert archive.name == "robot-new.zip"
    metadata = json.loads((release / "source-sha256.json").read_text(encoding="utf-8"))
    assert metadata["release"] == "new-release"
    patch = release / "source.patch"
    assert hashlib.sha256(patch.read_bytes()).hexdigest() == metadata["patchSha256"]
    assert metadata["files"]["tests/old_test.py"]["after"] is None
    assert metadata["files"]["tests/new_test.py"]["before"] is None
    subprocess.run(
        ["git", "-c", "core.autocrlf=false", "apply", str(patch)],
        cwd=before, check=True, capture_output=True,
    )
    assert packager.read_source(before) == updated
    with zipfile.ZipFile(archive) as zipped:
        members = set(zipped.namelist())
        assert packager.EXECUTABLE in members
        assert "source-overlay/src/main.py" in members
        assert not any("config/" in name or name.endswith(".sqlite") for name in members)
        assert zipped.testzip() is None
        for line in zipped.read("SHA256SUMS.txt").decode().splitlines():
            digest, name = line.split("  ", 1)
            assert hashlib.sha256(zipped.read(name)).hexdigest() == digest
    assert not (tmp_path / "out" / packager.ARCHIVE).exists()
    assert (previous / "source.patch").read_bytes() == b"preserve previous patch"


def test_packager_rejects_archive_path_escape(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match=r"local \.zip filename"):
        packager.package(
            tmp_path, tmp_path, tmp_path / "none.exe", tmp_path, archive_name="../out.zip",
        )


def test_sender_release_patch_retains_recorded_bytes_after_git_checkout() -> None:
    release = MODULE.parents[1] / "releases/20261204-sender-organization"
    manifest = json.loads((release / "source-sha256.json").read_text(encoding="utf-8"))
    assert hashlib.sha256((release / "source.patch").read_bytes()).hexdigest() == (
        manifest["patchSha256"]
    )
