#!/usr/bin/env python3
"""Linux x64 cold-process benchmark, preserving each process' peak RSS.

Run after npm run build: python3 benchmarks/native-cli-text-v2.py
Uses identical Melloku source, argv, default limits and stdout oracle for
both prebuilt packages. Not a pure string kernel or a Rust/Blood comparison.
"""
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import statistics
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "examples" / "argv-log-summary.mku"
ENV = {key: value for key, value in os.environ.items()
       if not key.startswith(("MELLOKU_", "VIBE_"))}
NODE = shutil.which("node")
if not NODE or sys.platform != "linux":
    raise SystemExit("Requires Node and Linux (wait4 ru_maxrss units are KiB).")

# A small C helper forks and waits for exactly one child. Unlike a Python
# fork+wait measurement, this avoids a large pre-exec Python RSS floor on
# short-lived native processes. No helper build/startup time is measured.
HELPER = r"""
#define _DEFAULT_SOURCE
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/resource.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

int main(int argc, char **argv) {
    if (argc < 2) return 2;
    struct timespec begin, end;
    if (clock_gettime(CLOCK_MONOTONIC, &begin)) return 2;
    pid_t pid = fork();
    if (pid < 0) return 2;
    if (!pid) { execvp(argv[1], argv + 1); _exit(127); }
    struct rusage usage;
    int status;
    pid_t result;
    do { result = wait4(pid, &status, 0, &usage); }
    while (result == -1 && errno == EINTR);
    if (result != pid || clock_gettime(CLOCK_MONOTONIC, &end)) return 2;
    if (!WIFEXITED(status) || WEXITSTATUS(status)) return 1;
    const double ms = 1000.0 * (end.tv_sec - begin.tv_sec) +
                      0.000001 * (end.tv_nsec - begin.tv_nsec);
    fprintf(stderr, "melloku_benchmark:%.6f:%ld\n", ms, usage.ru_maxrss);
    return 0;
}
"""


def run(helper, cmd, extra=None):
    child = subprocess.run([helper, *map(str, cmd)],
                           env={**ENV, **(extra or {})}, check=True,
                           capture_output=True, timeout=40)
    match = re.search(rb"melloku_benchmark:([0-9.]+):([0-9]+)\n$", child.stderr)
    if not match:
        raise RuntimeError(f"Missing measurement: {child.stderr!r}")
    return {"wall_ms": float(match.group(1)), "peak_rss_kib": int(match.group(2))}, child.stdout


def sha(data):
    return hashlib.sha256(data).hexdigest()


def fixture():
    records = []
    labels = ["Камера🎬", "עברית", "街角", "café", "Á-2", "archive"]
    for i in range(127):
        # Include realistic batch mistakes and ignored frames.
        label = f"{labels[i % len(labels)]}/{i:03d}"
        if i % 23 == 0:
            record = label + "-missing-delimiter"
        elif i % 19 == 0:
            record = label + "=skip"
        elif i % 17 == 0:
            record = label + "=-7"
        elif i % 13 == 0:
            record = label + "=broken"
        elif i % 7 == 0:
            record = label + "=0000"
        else:
            record = f"{label}={(i*23+1)%47}"
        records.append(record)
    return ["16", *records]


def oracle(args):
    threshold = int(args[0])
    accepted, skipped, rejected, slow, total = 0, 0, 0, 0, 0
    lines = []
    for arg in args[1:]:
        label, sep, raw = arg.partition("=")
        if not label or not sep or not raw:
            rejected += 1
        elif raw == "skip":
            skipped += 1
        elif not re.fullmatch(r"-?[0-9]+", raw) or not 0 <= int(raw) <= 600000:
            rejected += 1
        else:
            duration = int(raw)
            accepted += 1
            total += duration
            late = duration > threshold
            slow += late
            lines.append(f"{label}={duration}ms;slow={str(late).lower()}")
    lines.extend([f"accepted={accepted};slow={slow};skipped={skipped};rejected={rejected}",
                  f"mean_ms={total // accepted if accepted else 0}"])
    return ("\n".join(lines) + "\n").encode("utf-8")


def main():
    cli = [NODE, ROOT / "dist/src/cli.js"]
    args = fixture()
    expected = oracle(args)
    with tempfile.TemporaryDirectory(prefix="melloku-text-v2-bench-") as temporary:
        temp = Path(temporary)
        helper = temp / "measure"
        helper_source = temp / "measure.c"
        helper_source.write_text(HELPER)
        cc = shutil.which("cc")
        if not cc:
            raise SystemExit("The C compiler cc is required for the measurement helper.")
        subprocess.run([cc, "-std=c17", "-O2", helper_source, "-o", helper], check=True, timeout=30)
        assert run(helper, [*cli, "run", SOURCE, "--", *args])[1] == expected, "AST stdout mismatch"
        wasm, native = temp / "wasm", temp / "native"
        build = {
            "portable": run(helper, [*cli, "build-wasm", SOURCE, wasm])[0],
            "native": run(helper, [*cli, "build-native", SOURCE, "main", native],
                          {"MELLOKU_NATIVE_ABI": "cli-text-v2"})[0],
        }
        commands = {"portable": [NODE, wasm / "run.cjs", "--", *args],
                    "native": [native / "program", "run", "--", *args]}
        rows = []
        for i in range(15):
            row = {}
            for key in (commands if i % 2 == 0 else reversed(commands)):
                sample, stdout = run(helper, commands[key])
                assert stdout == expected, f"{key} stdout mismatch"
                row[key] = sample
            if i >= 2:
                rows.append(row)
        medians = {backend: {metric: statistics.median(row[backend][metric] for row in rows)
                             for metric in ("wall_ms", "peak_rss_kib")}
                   for backend in commands}
        cpu = next((line.partition(":")[2].strip()
                    for line in Path("/proc/cpuinfo").read_text().splitlines()
                    if line.startswith("model name")), platform.processor())
        print(json.dumps({
            "version": 1,
            "melloku": json.loads((ROOT / "package.json").read_text())["version"],
            "platform": platform.system() + "-" + platform.machine(), "cpu": cpu,
            "node": subprocess.check_output([NODE, "--version"], text=True).strip(),
            "compiler": json.loads((native / "target.json").read_text())["compiler"]["version"],
            "source": str(SOURCE.relative_to(ROOT)), "arguments": len(args),
            "input_utf8_bytes": sum(len(s.encode("utf-8")) for s in args),
            "input_sha256": sha(json.dumps(args, ensure_ascii=False).encode()),
            "stdout_sha256": sha(expected), "stdout_bytes": len(expected),
            "summary": expected.decode().splitlines()[-2:],
            "measurement": "wall: spawn + runtime startup + guest parse/report + output + exit; warm filesystem; 2 paired warmups, 13 alternating pairs; peak RSS via wait4 in a fresh small C parent (KiB, includes runtime overhead and kernel accounting floor); all samples checked against independent Python oracle and AST",
            "build": build, "series": rows, "medians": medians,
            "paired_native_wins": sum(r["native"]["wall_ms"] < r["portable"]["wall_ms"] for r in rows),
        }, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
