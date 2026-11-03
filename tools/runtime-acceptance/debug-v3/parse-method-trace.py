#!/usr/bin/env python3
"""Read ART v2/v3 method-only trace records, without retaining trace or parameters.

Format reference: AOSP art/runtime/trace.cc (kTraceMagicValue, dual-clock v3,
14-byte records). Sampling entries count observed stack transitions, not calls.
"""
import collections
import hashlib
import json
from pathlib import Path
import struct
import sys


def parse_trace(path):
    raw = Path(path).read_bytes()
    marker = raw.find(b"*end\n")
    if marker < 0:
        raise ValueError("ART text header missing")
    end = marker + len(b"*end\n")
    text = raw[:end].decode("utf-8")
    methods, threads, section, options = {}, {}, None, {}
    for line in text.splitlines():
        if line.startswith("*"):
            section = line
        elif section == "*methods" and line:
            fields = line.split("\t")
            if len(fields) < 4:
                raise ValueError("ART method table shape")
            methods[int(fields[0], 16)] = fields[1] + "." + fields[2] + fields[3]
        elif section == "*threads" and line:
            key, name = line.split("\t", 1)
            threads[int(key)] = name
        elif "=" in line:
            key, value = line.split("=", 1)
            options[key] = value
    magic, version, offset = struct.unpack_from("<IHH", raw, end)
    if magic != 0x574F4C53 or version not in (2, 3):
        raise ValueError("Unsupported ART format")
    dual = options.get("clock") == "dual"
    if not dual or version != 3:
        raise ValueError("Expected explicitly requested dual-clock v3")
    size = struct.unpack_from("<H", raw, end + 16)[0]
    if size != 14 or offset < 18 or (len(raw) - end - offset) % size:
        raise ValueError("ART record alignment")
    statistics = collections.defaultdict(
        lambda: {
            "selfCpuUs": 0,
            "inclusiveCpuUs": 0,
            "selfWallUs": 0,
            "inclusiveWallUs": 0,
            "sampledEntries": 0,
        }
    )
    stacks, previous = {}, {}
    mismatches, records = 0, 0
    spans = {}
    for pos in range(end + offset, len(raw), size):
        tid, encoded, cpu, wall = struct.unpack_from("<HIII", raw, pos)
        method, action = encoded & ~3, encoded & 3
        if method not in methods or action > 2:
            raise ValueError("Unknown ART method/action")
        stack = stacks.setdefault(tid, [])
        if tid in previous:
            delta_cpu = cpu - previous[tid][0]
            delta_wall = wall - previous[tid][1]
            if delta_cpu < 0 or delta_wall < 0:
                raise ValueError("Non-monotonic ART clock")
            if stack:
                statistics[stack[-1]]["selfCpuUs"] += delta_cpu
                statistics[stack[-1]]["selfWallUs"] += delta_wall
                for active in stack:
                    statistics[active]["inclusiveCpuUs"] += delta_cpu
                    statistics[active]["inclusiveWallUs"] += delta_wall
        previous[tid] = (cpu, wall)
        span = spans.setdefault(tid, [cpu, wall, cpu, wall])
        span[2:] = [cpu, wall]
        if action == 0:
            stack.append(method)
            statistics[method]["sampledEntries"] += 1
        elif stack and stack[-1] == method:
            stack.pop()
        elif method in stack:
            mismatches += 1
            del stack[len(stack) - 1 - stack[::-1].index(method) :]
        else:
            mismatches += 1
        records += 1
    ordered = sorted(
        statistics.items(), key=lambda entry: entry[1]["selfCpuUs"], reverse=True
    )
    rows = [{"method": methods[key], **values} for key, values in ordered]
    return {
        "formatVersion": 1,
        "traceFormat": "ART dual-clock sampled v3",
        "formatSource": "https://android.googlesource.com/platform/art/+/android13-release/runtime/trace.cc",
        "rawTraceSHA256": hashlib.sha256(raw).hexdigest(),
        "rawTraceBytes": len(raw),
        "records": records,
        "overflow": options.get("data-file-overflow"),
        "sampledEntriesMeaning": "Observed stack entries; not exact invocation counts",
        "stackMismatches": mismatches,
        "sumAttributedThreadCpuUs": sum(row["selfCpuUs"] for row in rows),
        "methods": rows[:200],
        "foundationMethods": [
            row for row in rows if "org/foundation/" in row["method"]
        ][:200],
        "threads": [
            {
                "id": tid,
                "name": threads.get(tid, "unknown"),
                "cpuSpanUs": values[2] - values[0],
                "wallSpanUs": values[3] - values[1],
            }
            for tid, values in spans.items()
        ],
        "argumentsOrHeapCaptured": False,
    }


if __name__ == "__main__":
    if len(sys.argv) != 3 or Path(sys.argv[2]).exists():
        raise SystemExit("Required: input.trace NEW-output.json")
    Path(sys.argv[2]).write_text(json.dumps(parse_trace(sys.argv[1]), indent=2) + "\n")
