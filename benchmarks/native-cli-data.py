#!/usr/bin/env python3
"""Linux x64 cold-process benchmark, preserving each process' peak RSS.

Run after npm run build: python3 benchmarks/native-cli-data.py
Uses identical file bytes, source, argv, default limits and independent oracle for AST and prebuilt packages. Direct JS control does not have Melloku metering.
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
SOURCE = ASSET / "examples" / "typed-frame-report" / "main.mku"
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
    labels = ["Камера🎬", "עברית", "街角", "café", "Á-2", "archive"]
    records = []
    for i in range(32768):
        label = f"/project/2026/episode_{i//4096:03d}/scenes/{labels[i % len(labels)]}/camera_{i%9:03d}/track_{i%37:03d}/take_{i%71:03d}/frame_{i:08d}"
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
    data = b"".join(s.encode("utf-8")+(b"\r\n" if i%7==0 else b"\n") for i,s in enumerate(records[:-1]))+records[-1].encode("utf-8")
    return records, data


def oracle(records):
    accepted, skipped, missing, nonnumeric, outofrange = 0, 0, 0, 0, 0
    slow, total, peak, points, utilization_sum = 0, 0, 0, 0, 0
    for line in records:
        label, sep, raw = line.partition("=")
        if not label or not sep or not raw:
            missing += 1
        elif raw == "skip":
            skipped += 1
            points += len(label)
        elif not re.fullmatch(r"-?[0-9]+", raw) or abs(int(raw)) > 9007199254740991:
            nonnumeric += 1
        elif not 0 <= int(raw) <= 600000:
            outofrange += 1
        else:
            duration = int(raw)
            accepted += 1
            total += duration
            slow += duration > 16
            peak = max(peak, duration)
            points += len(label)
            utilization_sum += duration*1000//16
    return (f"typed frame audit\naccepted={accepted};slow={slow};skipped={skipped}\n"
            f"missing={missing};nonnumeric={nonnumeric};outofrange={outofrange}\n"
            f"mean_ms={total // accepted if accepted else 0};peak_ms={peak};"
            f"mean_utilization_permille={utilization_sum // accepted if accepted else 0};label_points={points}\n").encode()


def main():
    cli = [NODE, ROOT / "dist/src/cli.js"]
    records, data = fixture()
    expected = oracle(records)
    with tempfile.TemporaryDirectory(prefix="melloku-data-bench-") as temporary:
        temp = Path(temporary)
        input_file = temp / "frames.log"
        input_file.write_bytes(data)
        helper = temp / "measure"
        helper_source = temp / "measure.c"
        helper_source.write_text(HELPER)
        subprocess.run(["cc", "-std=c17", "-O2", helper_source, "-o", helper], check=True, timeout=30)
        wasm, native = temp / "wasm", temp / "native"
        build = {
            "portable": run(helper, [*cli, "build-wasm", SOURCE, wasm])[0],
            "native": run(helper, [*cli, "build-native", SOURCE, "main", native], {"MELLOKU_NATIVE_ABI": "cli-data-v1"})[0],
        }
        commands = {"ast": [*cli, "run", SOURCE, "--input", input_file, "--"],
                    "portable": [NODE, wasm / "run.cjs", "--input", input_file, "--"],
                    "native": [native / "program", "run", "--input", input_file, "--"],
                    "direct_js": [NODE, ASSET / "benchmarks/native-cli-data.js", input_file]}
        rows = []
        keys=list(commands)
        for i in range(11):
            row = {}
            for key in keys[i%len(keys):]+keys[:i%len(keys)]:
                sample, stdout = run(helper, commands[key])
                assert stdout == expected, f"{key} stdout mismatch: {stdout!r}"
                row[key] = sample
            if i>=2:
                rows.append(row)
        medians = {backend: {metric: statistics.median(row[backend][metric] for row in rows)
                            for metric in ("wall_ms", "peak_rss_kib", "first_stdout_ms")}
                   for backend in commands}
        cpu = next((line.partition(":")[2].strip() for line in Path("/proc/cpuinfo").read_text().splitlines() if line.startswith("model name")), platform.processor())
        print(json.dumps({"version":1,"melloku":json.loads((ROOT/"package.json").read_text())["version"],
                          "platform": platform.system()+"-"+platform.machine(),"cpu":cpu,
                          "node":subprocess.check_output([NODE,"--version"],text=True).strip(),
                          "compiler":json.loads((native/"target.json").read_text())["compiler"]["version"],
                          "source":str(SOURCE.relative_to(ASSET)),"records":len(records),
                          "input_utf8_bytes":len(data),"input_sha256":sha(data),"stdout_sha256":sha(expected),"stdout_bytes":len(expected),"report":expected.decode(),
                          "measurement":"wall from spawn through exit incl stdout; warm filesystem; 2 warm-ups and 9 rotating process-order series. Fresh C wait4 parent for peak RSS KiB; first_stdout_ms is latency to first readable stdout bytes incl startup and header print (-1 if no stdout). AST includes source compilation; WASM/native prebuilt; build times separately. Direct JS control uses strict UTF8 decode, 32 KiB read buffer, identical field and output semantics on fixture, but lacks guest fuel/alloc/deadline metering; no equivalent runtime protection claim. No Rust comparator installed.",
                          "build":build,"series":rows,"medians":medians}, indent=2))


if __name__ == "__main__":
    main()
