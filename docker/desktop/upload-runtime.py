#!/usr/bin/env python3
"""Uploads one verified desktop runtime version to Hugging Face.

Owner-gated: only desktop-runtime.yml's publish job runs it, after the
publish-images approval and the release-key signature. It uploads the manifest,
its signature and the artifacts the manifest lists, nothing else, in one
commit on top of the revision it checked, and refuses to touch a version that
already exists (bump the revision instead).

Usage: upload-runtime.py <dir named after its runtime version>
       upload-runtime.py --check-only <dir>   validate the upload set, no network
"""
import hashlib
import json
import os
import sys
from pathlib import Path

SIGNED = ["runtime-manifest.json", "runtime-manifest.json.sig"]


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def upload_set(directory):
    rv = directory.name
    for name in SIGNED:
        if not (directory / name).is_file():
            sys.exit(f"missing {name}")
    manifest = json.loads((directory / "runtime-manifest.json").read_bytes())
    if manifest.get("runtime_version") != rv:
        sys.exit(f"the manifest is for {manifest.get('runtime_version')}, not {rv}")
    files = list(SIGNED)
    for artifact in manifest["artifacts"]:
        name = artifact["file"]
        if "/" in name or "\\" in name or name.startswith("."):
            sys.exit(f"bad artifact name {name!r}")
        path = directory / name
        if not path.is_file():
            sys.exit(f"missing {name}")
        if path.stat().st_size != artifact["size"] or sha256(path) != artifact["sha256"]:
            sys.exit(f"{name} does not match the manifest")
        files.append(name)
    return rv, files


def main():
    args = sys.argv[1:]
    check_only = args[:1] == ["--check-only"]
    if check_only:
        args = args[1:]
    if len(args) != 1:
        sys.exit(__doc__)
    directory = Path(args[0]).resolve()
    rv, files = upload_set(directory)
    print(f"upload set ok: {rv}, {len(files)} files")
    for name in files:
        print(f"  {name}")
    if check_only:
        return
    from huggingface_hub import CommitOperationAdd, HfApi

    hosting = json.loads((Path(__file__).resolve().parent / "runtime-hosting.json").read_text())
    repo, repo_type, branch = hosting["repo"], hosting["repoType"], hosting["revision"]
    api = HfApi(token=os.environ["HF_TOKEN"])
    head = api.repo_info(repo, repo_type=repo_type, revision=branch).sha
    if not isinstance(head, str) or len(head) != 40:
        sys.exit("the Hugging Face repo did not resolve to an immutable revision")
    existing = api.list_repo_files(repo, repo_type=repo_type, revision=head)
    if any(path.startswith(f"{rv}/") for path in existing):
        sys.exit(f"{rv} already exists on {repo}; bump the revision instead")
    operations = [
        CommitOperationAdd(path_in_repo=f"{rv}/{name}", path_or_fileobj=str(directory / name))
        for name in files
    ]
    # parent_commit makes the commit fail if anything landed after the
    # existence check, so two runs can't both add the same version.
    info = api.create_commit(
        repo,
        repo_type=repo_type,
        revision=branch,
        operations=operations,
        commit_message=f"Desktop runtime {rv}",
        parent_commit=head,
    )
    print(f"uploaded {rv} to {repo}: {info.oid}")


if __name__ == "__main__":
    main()
