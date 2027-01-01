#!/usr/bin/env python3
"""Linux x64 cold-process benchmark, preserving each process' peak RSS.

Run after npm run build: python3 benchmarks/native-cli-project-output.py
Compares equivalent explicit atomic output through manifest-built native and WASM packages, with unmanaged native stdout as a non-equivalent diagnostic control.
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

ASSET = Path(__file__).resolve().parent.parent
ROOT = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else ASSET
MANIFEST = ASSET / "examples" / "native-project-report" / "melloku.json"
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
    struct timespec begin, first, end;
    int channel[2];
    if (pipe(channel)) return 2;
    if (clock_gettime(CLOCK_MONOTONIC, &begin)) return 2;
    pid_t pid = fork();
    if (pid < 0) return 2;
    if (!pid) {
        close(channel[0]); if (dup2(channel[1], STDOUT_FILENO)<0) _exit(127);
        close(channel[1]); execvp(argv[1], argv + 1); _exit(127);
    }
    close(channel[1]);
    int seen=0; char buf[4096]; ssize_t got;
    for (;;) {
        got=read(channel[0],buf,sizeof buf);
        if(got<0 && errno==EINTR) continue;
        if(got<0) return 2;
        if(!got) break;
        if(!seen) { if(clock_gettime(CLOCK_MONOTONIC,&first)) return 2; seen=1; }
        for(ssize_t offset=0;offset<got;) {
            ssize_t n=write(STDOUT_FILENO,buf+offset,(size_t)(got-offset));
            if(n<0 && errno==EINTR) continue;
            if(n<=0) return 2;
            offset+=n;
        }
    }
    close(channel[0]);
    struct rusage usage;
    int status;
    pid_t result;
    do { result = wait4(pid, &status, 0, &usage); }
    while (result == -1 && errno == EINTR);
    if (result != pid || clock_gettime(CLOCK_MONOTONIC, &end)) return 2;
    if (!WIFEXITED(status) || WEXITSTATUS(status)) return 1;
    const double ms = 1000.0 * (end.tv_sec - begin.tv_sec) +
                      0.000001 * (end.tv_nsec - begin.tv_nsec);
    const double first_ms=seen?(1000.0*(first.tv_sec-begin.tv_sec)+0.000001*(first.tv_nsec-begin.tv_nsec)):-1;
    fprintf(stderr, "melloku_benchmark:%.6f:%ld:%.6f\n", ms, usage.ru_maxrss,first_ms);
    return 0;
}
"""


def run(helper, cmd, extra=None):
    child = subprocess.run([helper, *map(str, cmd)],
                           env={**ENV, **(extra or {})}, check=True,
                           capture_output=True, timeout=120)
    match = re.search(rb"melloku_benchmark:([0-9.]+):([0-9]+):(-?[0-9.]+)\n$", child.stderr)
    if not match:
        raise RuntimeError(f"Missing measurement: {child.stderr!r}")
    return {"wall_ms": float(match.group(1)), "peak_rss_kib": int(match.group(2)), "first_stdout_ms": float(match.group(3))}, child.stdout


def sha(data):
    return hashlib.sha256(data).hexdigest()


def fixture():
    # 2,048 interleaved recurring clips. Labels have long common prefixes;
    # include both astral and BMP private-use scalars, combining marks, NUL-free
    # Hebrew/Cyrillic and mixed line terminators. Names are exact strings.
    labels = ["Камера🎬", "עברית", "街角", "café", "Á-2", "\ue000", "\U00010000", "\uffff"]
    records = []
    for i in range(32768):
        clip = (i * 73 + (i // 2048) * 109) % 2048
        label = f"/project/2026/episode_{clip//128:03d}/scenes/shared-long-prefix-for-indexed-frame-report/{labels[clip%len(labels)]}/camera_{clip:04d}"
        if i % 23 == 0:
            record = label + "-missing-tab"
        elif i % 19 == 0:
            record = label + "\tskip"
        elif i % 17 == 0:
            record = label + "\t-7"
        elif i % 13 == 0:
            record = label + "\tbroken"
        elif i % 7 == 0:
            record = label + "\t0000"
        else:
            record = f"{label}\t{(i*23+1)%47}"
        records.append(record)
    data = b"".join(s.encode("utf-8")+(b"\r\n" if i%7==0 else b"\n") for i,s in enumerate(records[:-1]))+records[-1].encode("utf-8")
    return records, data


def oracle(records):
    groups = {}
    rejected = 0
    for line in records:
        label, sep, raw = line.partition("\t")
        if not label or not sep or not re.fullmatch(r"-?[0-9]+", raw) or not 0 <= int(raw) <= 600000:
            rejected += 1
            continue
        duration = int(raw)
        g = groups.setdefault(label, [0, 0, 0, 0])
        g[0] += 1
        g[1] += duration > 16
        g[2] += duration
        g[3] = max(g[3], duration)
    lines = ["collection frame audit"] + [
        name + "\t" + "\t".join(map(str, counts)) for name, counts in groups.items()
    ]
    lines.append(f"groups={len(groups)};rejected={rejected}")
    return ("\n".join(lines)+"\n").encode()


def main():
    cli = [NODE, ROOT / "dist/src/cli.js"]
    records, data = fixture()
    expected = oracle(records)
    limits = {"MELLOKU_MAX_OUTPUT_BYTES": str(len(expected)), "MELLOKU_MAX_STEPS": "5000000",
              "MELLOKU_MAX_ALLOCATION_BYTES": str(64 * 1024 * 1024)}
    with tempfile.TemporaryDirectory(prefix="melloku-project-output-bench-") as temporary:
        temp = Path(temporary)
        input_file = temp / "frames.log"
        input_file.write_bytes(data)
        helper = temp / "measure"
        helper_source = temp / "measure.c"
        helper_source.write_text(HELPER)
        subprocess.run(["cc", "-std=c17", "-O2", helper_source, "-o", helper], check=True, timeout=30)
        portable, native = temp / "portable", temp / "native"
        build = {"portable": run(helper, [*cli, "project", "build", MANIFEST, portable])[0],
                 "native": run(helper, [*cli, "project", "build-native", MANIFEST, native])[0]}
        native_base = [native / "program", "run", "--input", input_file, "--output", str(len(expected)),
                       "--fuel", "5000000", "--allocation", str(64 * 1024 * 1024)]
        portable_base = [NODE, portable / "run.cjs", "--input", input_file]
        keys = ["portable_atomic", "native_atomic", "native_stdout_unmanaged"]
        rows = []
        for i in range(11):
            row = {}
            for key in keys[i % len(keys):] + keys[:i % len(keys)]:
                dest = temp / f"{key}-{i}.txt"
                before = set(temp.iterdir())
                if key == "native_atomic":
                    cmd, env = [*native_base, "--output-file", dest, "--"], {}
                elif key == "portable_atomic":
                    cmd, env = [*portable_base, "--output", dest, "--"], limits
                else:
                    cmd, env = [*native_base, "--"], {}
                sample, stdout = run(helper, cmd, env)
                if key.endswith("_atomic"):
                    assert stdout == b"", "Atomic output unexpectedly leaked stdout"
                    assert dest.read_bytes() == expected, "Atomic output mismatch"
                    assert set(temp.iterdir()) == before | {dest}, "Staging leftovers"
                    dest.unlink()
                else:
                    assert stdout == expected, "Unmanaged stdout mismatch"
                    assert set(temp.iterdir()) == before
                row[key] = sample
            if i >= 2:
                rows.append(row)
        medians = {backend: {metric: statistics.median(row[backend][metric] for row in rows)
                            for metric in ("wall_ms", "peak_rss_kib", "first_stdout_ms")}
                   for backend in keys}
        cpu = next((line.partition(":")[2].strip() for line in Path("/proc/cpuinfo").read_text().splitlines() if line.startswith("model name")), platform.processor())
        print(json.dumps({"version":1,"melloku":json.loads((ROOT/"package.json").read_text())["version"],
                          "platform": platform.system()+"-"+platform.machine(),"cpu":cpu,
                          "node":subprocess.check_output([NODE,"--version"],text=True).strip(),
                          "compiler":json.loads((native/"target.json").read_text())["compiler"]["version"],
                          "manifest":str(MANIFEST.relative_to(ASSET)),"records":len(records),
                          "input_utf8_bytes":len(data),"input_sha256":sha(data),"output_sha256":sha(expected),"output_bytes":len(expected),"report_summary":expected.decode().splitlines()[-1],
                          "limits":{"fuel":5000000,"allocation_bytes":64*1024*1024,"output_bytes":len(expected)},
                          "measurement":"Manifest build times separately; warm filesystem, prebuilt executables, 2 warm-ups and 9 rotating process-order series. Wall time from spawn through exit includes staged write, fsync, atomic link and cleanup for both atomic modes. Independent Python oracle verifies new output files byte-for-byte, empty stdout and no staging leftovers; assertions and unlink are outside timing. Fresh C wait4 parent for peak RSS KiB. Native unmanaged stdout is a diagnostic control only: captured stdout pipe, no file publication, fsync or equivalent durability. first_stdout_ms=-1 means no stdout, not time-to-commit. No extrapolation to warm throughput or other languages.",
                          "build":build,"series":rows,"medians":medians}, indent=2))


if __name__ == "__main__":
    main()
