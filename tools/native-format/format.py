#!/usr/bin/env python3
"""Format registered long native sources, checking real language structure before writes.

No dependency installation is implicit. See README.md for the pinned formatter.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
KTFMT_SHA = "5b3d5286fd2defcc7dc8e28c21ddf156cc6b2d8682bdcd929ce4333e7a6201f2"
STYLE = "{BasedOnStyle: LLVM, ColumnLimit: 100, IndentWidth: 2, SortIncludes: Never, SortUsingDeclarations: Never, ReflowComments: false, BreakStringLiterals: false, FixNamespaceComments: false, AllowShortFunctionsOnASingleLine: None, AllowShortIfStatementsOnASingleLine: Never, AllowShortLoopsOnASingleLine: false}"
SUFFIXES = {".kt", ".h", ".mm", ".m", ".c", ".cpp", ".hpp", ".ets"}
TOOL_FIXTURES = ROOT / "tests/consumers/native-consumer/session-runtime-fixture"
EXCLUDED = {
    "node_modules",
    "build",
    "dist",
    "tests",
    "test",
    "test-tools",
    "oh_modules",
    ".hvigor",
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def run(argv, **kwargs):
    result = subprocess.run(list(map(str, argv)), capture_output=True, **kwargs)
    if result.returncode:
        raise RuntimeError(
            f'{argv[0]} failed: {result.stderr.decode(errors="replace")}'
        )
    return result


def clang_tokens(clang, data):
    result = run(
        [clang, "-cc1", "-x", "objective-c++", "-dump-raw-tokens", "-"], input=data
    )
    raw = result.stderr.decode()
    records = re.findall(
        r"^([a-zA-Z_0-9]+) '(.*?)'\t.*?Loc=<<stdin>:\d+:\d+>\n", raw, re.M | re.S
    )
    tokens = []
    for kind, value in records:
        if kind == "comment" or (kind == "unknown" and not value.strip()):
            continue
        tokens.append((kind, value))
    if not tokens:
        raise RuntimeError("Clang raw-token scanner returned no tokens")
    return tokens


def scope_relative_parts(file, root=ROOT, tool_fixtures=TOOL_FIXTURES):
    resolved = file.resolve()
    for scope_root in (root / "packages", tool_fixtures):
        resolved_root = scope_root.resolve()
        if resolved.is_relative_to(resolved_root):
            return resolved.relative_to(resolved_root).parts
    return None


def collect_long_files(root=ROOT, tool_fixtures=TOOL_FIXTURES):
    return [
        str(p.relative_to(root))
        for scan_root in (root / "packages", tool_fixtures)
        for p in scan_root.rglob("*")
        if p.is_file()
        and p.suffix in SUFFIXES
        and not EXCLUDED.intersection(p.relative_to(scan_root).parts)
        and max(map(len, p.read_text().splitlines()), default=0) > 400
    ]


def validate_files(files, root=ROOT, tool_fixtures=TOOL_FIXTURES):
    for file in files:
        relative_parts = scope_relative_parts(
            file, root=root, tool_fixtures=tool_fixtures
        )
        if not file.is_file() or file.is_symlink() or relative_parts is None:
            raise ValueError(
                f"Only real package production/native test-fixture source files allowed: {file}"
            )
        if file.suffix not in SUFFIXES or EXCLUDED.intersection(relative_parts):
            raise ValueError(f"Unsupported source scope: {file}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--write", action="store_true")
    parser.add_argument("--report", type=Path)
    parser.add_argument("files", nargs="*")
    args = parser.parse_args()
    if args.files:
        files = [ROOT / file for file in args.files]
    else:
        registered = json.loads((HERE / "files.json").read_text())
        long = collect_long_files()
        files = [ROOT / file for file in sorted(set(registered + long))]
    validate_files(files)
    xcode = Path(
        os.environ.get(
            "NATIVE_FORMAT_XCODE_BIN",
            "/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin",
        )
    )
    jar = Path(
        os.environ.get(
            "KTFMT_JAR", Path.home() / ".cache/foundation-native-format/ktfmt-0.64.jar"
        )
    )
    java_home = Path(
        os.environ.get(
            "JAVA_HOME",
            "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
        )
    )
    sdk_ts = Path(
        os.environ.get(
            "ARKTS_TYPESCRIPT",
            "/Applications/DevEco-Studio.app/Contents/plugins/openharmony/ace-server/node_modules/typescript/lib/typescript.js",
        )
    )
    node = shutil.which("node")
    prettier = ROOT / "node_modules/prettier/index.mjs"
    if any(p.suffix == ".kt" for p in files) and (
        not jar.is_file() or sha(jar.read_bytes()) != KTFMT_SHA
    ):
        raise ValueError(
            "ktfmt0.64 missing or SHA256 mismatch; see tools/native-format/README.md"
        )
    report = {"mode": "write" if args.write else "check", "files": [], "tools": {}}
    with tempfile.TemporaryDirectory(prefix="foundation-native-format-") as tmp_name:
        tmp = Path(tmp_name)
        if any(p.suffix == ".kt" for p in files):
            run(
                [
                    java_home / "bin/javac",
                    "-cp",
                    jar,
                    "-d",
                    tmp,
                    HERE / "KotlinFormat.java",
                ]
            )
            report["tools"]["ktfmt"] = {
                "version": "0.64",
                "path": str(jar),
                "sha256": KTFMT_SHA,
            }
        if any(p.suffix in {".h", ".mm", ".m", ".c", ".cpp", ".hpp"} for p in files):
            report["tools"]["clangFormat"] = (
                run([xcode / "clang-format", "--version"]).stdout.decode().strip()
            )
        for index, file in enumerate(files):
            before = file.read_bytes()
            output = tmp / ("formatted-" + str(index) + file.suffix)
            if file.suffix == ".kt":
                result = run(
                    [
                        java_home / "bin/java",
                        "-cp",
                        str(jar) + os.pathsep + str(tmp),
                        "KotlinFormat",
                        file,
                        output,
                    ]
                )
                after = output.read_bytes()
                proof = {
                    "method": "Actual Kotlin PSI tree equality excluding trivia/semicolons and original import block preserved; formatter keeps unused imports and trailing comma policy NONE",
                    "semanticSHA256": result.stdout.decode().strip(),
                }
            elif file.suffix == ".ets":
                result = run(
                    [node, HERE / "ets-format.mjs", file, output, sdk_ts, prettier]
                )
                after = output.read_bytes()
                proof = {
                    "method": "Actual DevEco ArkTS parser AST equality; only redundant parenthesized expressions normalized",
                    **json.loads(result.stdout),
                }
                report["tools"]["ets"] = {
                    "sdkTypescript": str(sdk_ts),
                    "prettier": str(prettier),
                }
            else:
                after = run(
                    [
                        xcode / "clang-format",
                        "-style=" + STYLE,
                        "--assume-filename=" + str(file),
                    ],
                    input=before,
                ).stdout
                old_tokens = clang_tokens(xcode / "clang", before)
                new_tokens = clang_tokens(xcode / "clang", after)
                if old_tokens != new_tokens:
                    raise RuntimeError(f"Clang raw tokens changed: {file}")
                # None of the selected files may use location-sensitive macros.
                if re.search(
                    rb"\b(__LINE__|__FILE__)\b|^\s*#\s*define\b", before, re.M
                ):
                    raise RuntimeError(
                        f"Location/macro-sensitive file requires separate proof: {file}"
                    )
                if (
                    after
                    != run(
                        [
                            xcode / "clang-format",
                            "-style=" + STYLE,
                            "--assume-filename=" + str(file),
                        ],
                        input=after,
                    ).stdout
                ):
                    raise RuntimeError(f"Clang formatting is not idempotent: {file}")
                proof = {
                    "method": "Actual clang raw token kind+spelling equality excluding whitespace/comments; no include sorting/string rewriting or location-sensitive macros",
                    "semanticSHA256": sha(json.dumps(old_tokens).encode()),
                }
            changed = before != after
            if args.write and changed:
                file.write_bytes(after)
            report["files"].append(
                {
                    "path": str(file.relative_to(ROOT)),
                    "changed": changed,
                    "beforeSHA256": sha(before),
                    "afterSHA256": sha(after),
                    "beforeMaxLine": max(
                        map(len, before.decode().splitlines()), default=0
                    ),
                    "afterMaxLine": max(
                        map(len, after.decode().splitlines()), default=0
                    ),
                    **proof,
                }
            )
    report["changedCount"] = sum(row["changed"] for row in report["files"])
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        if args.report.exists():
            raise ValueError("Report already exists; use a new attempt path")
        args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(
        json.dumps(
            {
                "files": len(files),
                "changedCount": report["changedCount"],
                "mode": report["mode"],
            }
        )
    )
    if args.check and report["changedCount"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
