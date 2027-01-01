#!/usr/bin/env python3
"""Linux x64 isolated A/B test of immutable native text views.

Run after npm run build: python3 benchmarks/native-cli-text-v2-views.py
No compiler or runtime source files are modified in the checkout. The control
is a temporary copy of the exact native package, rebuilt with the same C17
flags. Only partial slice and adjacent-concat ownership differ. Every run
uses the same arguments, guest allocation limit and independent stdout oracle.
"""
import hashlib
import json
from pathlib import Path
import platform
import re
import os
import shutil
import statistics
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent
ENV = {key: value for key, value in os.environ.items()
       if not key.startswith(("MELLOKU_", "VIBE_"))}
NODE = shutil.which("node")
if not NODE or sys.platform != "linux" or platform.machine() != "x86_64":
    raise SystemExit("Requires Node and Linux x64 (wait4 ru_maxrss units KiB).")

SOURCE = r'''
// Repeated lossless splitting of structured Unicode log fields, as for
// validating a record processor. Do not copy data out of C for each field.
fn main():int {
  let rounds=parse_int(io::arg(0));
  let accepted=0;
  let total=0;
  let round=0;
  while(round<rounds){
    let i=1;
    while(i<io::arg_count()){
      let record=io::arg(i);
      let split=text::find(record,"|")+1;
      let n=string_length(record);
      let label=string_slice(record,0,split);
      let message=string_slice(record,split,n);
      let reconstructed=label+message;
      if(reconstructed==record){accepted=accepted+1;total=total+string_length(reconstructed);}
      i=i+1;
    }
    round=round+1;
  }
  print(accepted);print(total);return 0;
}
'''

HELPER = r'''
#define _DEFAULT_SOURCE
#include <errno.h>
#include <stdio.h>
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
    double ms = 1000. * (end.tv_sec - begin.tv_sec) +
                0.000001 * (end.tv_nsec - begin.tv_nsec);
    fprintf(stderr,"melloku_benchmark:%.6f:%ld\n",ms,usage.ru_maxrss);
    return 0;
}
'''


def checked_replace(s, before, after):
    if s.count(before) != 1:
        raise RuntimeError("Unexpected text runtime version; refuse partial control patch")
    return s.replace(before, after)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def units(s):
    return len(s.encode("utf-16-le")) // 2


def cost(s):
    return 16 + 2 * units(s)


def fixture():
    records = [f"source={i:02d};section=Камера🎬|" +
               ("кадр-🎬;status=ok;trace=Á/東京/עברית;" * (i % 5 + 15))
               for i in range(32)]
    # 300 repeated validations per record; narrow synthetic workload which
    # deliberately exercises adjacent slice reconstruction, not arbitrary text.
    args = ["300", *records]
    assert sum(len(s.encode()) for s in args) <= 65536
    rounds = int(args[0])
    expected = f"{rounds * len(records)}\n{rounds * sum(map(len, records))}\n".encode()
    budget = cost(args[0])
    for r in records:
        split = r.index("|") + 1
        # io::arg + left slice + right slice + concat; both controls charge full
        # logical allocations even when underlying immutable bytes are shared.
        budget += rounds * (2 * cost(r) + cost(r[:split]) + cost(r[split:]))
    return args, expected, budget


def run(helper, cmd):
    p = subprocess.run([helper, *map(str, cmd)], env=ENV, check=True,
                       capture_output=True, timeout=30)
    observed = re.search(rb"melloku_benchmark:([0-9.]+):([0-9]+)\n$", p.stderr)
    if not observed:
        raise RuntimeError(f"Missing measurement: {p.stderr!r}")
    return {"wall_ms": float(observed[1]), "peak_rss_kib": int(observed[2])}, p.stdout


def main():
    args, expected, budget = fixture()
    with tempfile.TemporaryDirectory(prefix="melloku-views-") as temporary:
        temp = Path(temporary)
        source = temp / "source.mku"
        source.write_text(SOURCE, encoding="utf-8")
        helper = temp / "measure"
        helper_src = temp / "measure.c"
        helper_src.write_text(HELPER)
        subprocess.run(["cc", "-std=c17", "-O2", helper_src, "-o", helper], check=True, timeout=30)
        view = temp / "view"
        copy = temp / "copy"
        subprocess.run([NODE, ROOT / "dist/src/cli.js", "build-native", source, "main", view],
                       env={**ENV, "MELLOKU_NATIVE_ABI": "cli-text-v2"}, check=True, capture_output=True, timeout=30)
        shutil.copytree(view, copy)
        meta = json.loads((view / "target.json").read_text())
        hdr = copy / "text-v2-ops.h"
        original = hdr.read_text()
        control = checked_replace(original,
            "if (x.root==y.root && y.off>=x.off && y.off-x.off==x.text.n)\n        return v2_append(c,r,false,l);",
            "/* Adjacent concatenation copies in the experimental control. */")
        control = checked_replace(control,
            "return v2_append(c,x,false,l);",
            "const vi result=v2_append(c,x,true,l);\n"
            "    V2Context *ctx=(V2Context *)c;\n"
            "    v2_copy(c,ctx->slots[ctx->used-1u].owned,x.text.bytes,x.text.n,l);\n"
            "    v_check(c,l);return result;")
        hdr.write_text(control)
        compiler = meta["compiler"]
        launch = compiler["launcher"]
        cmd = [launch["path"], *launch["prefix"], *compiler["argv"]]
        subprocess.run(cmd, cwd=copy, env={"PATH":"/usr/bin:/bin","LC_ALL":"C"}, check=True,
                       capture_output=True, timeout=30)
        commands = {"views": [view / "program"], "copy": [copy / "program"]}
        # Exact logical limit and one byte less must yield the same result and
        # trap diagnostic under both implementations; the cut must be real.
        fail = {}
        for key, c in commands.items():
            result = subprocess.run([*c, "run", "--allocation", str(budget-1), "--", *args],
                                    env=ENV, capture_output=True, timeout=30)
            assert result.returncode != 0 and b"Execution allocation limit exceeded" in result.stderr
            assert not result.stdout
            fail[key] = result.stderr
        assert fail["views"] == fail["copy"]
        rows = []
        for i in range(11):
            row = {}
            for k in (commands if i % 2 == 0 else reversed(commands)):
                sample, stdout = run(helper,[*commands[k],"run","--allocation",str(budget),"--",*args])
                assert stdout == expected, f"{k} stdout mismatch"
                row[k] = sample
            if i >= 2:
                rows.append(row)
        medians = {k: {metric: statistics.median(row[k][metric] for row in rows)
                       for metric in ("wall_ms", "peak_rss_kib")} for k in commands}
        print(json.dumps({
          "version": 1,
          "melloku": json.loads((ROOT / "package.json").read_text())["version"],
          "platform": "linux-x64", "compiler": compiler["version"], "flags": compiler["argv"],
          "cpu": next((line.partition(":")[2].strip() for line in Path("/proc/cpuinfo").read_text().splitlines() if line.startswith("model name")),None),
          "view_header_sha256": sha(original.encode()), "copy_header_sha256": sha(control.encode()),
          "c_source_sha256": sha((view / "program.c").read_bytes()),
          "input_sha256": sha(json.dumps(args,ensure_ascii=False).encode()), "input_utf8_bytes": sum(len(s.encode()) for s in args),
          "records": len(args)-1,"rounds":int(args[0]),"allocation_limit":budget,
          "stdout_sha256":sha(expected),"stdout":expected.decode(), "allocation_boundary_verified":True,
          "measurement":"cold process; warm filesystem; 2 paired warmups, 9 alternating pairs; wait4 peak RSS KiB; includes native runtime startup + guest parse/reconstruction/cleanup; exact stdout and allocation boundary; targeted synthetic microbenchmark, not a general application speed claim",
          "series":rows,"medians":medians,
          "paired_views_faster":sum(row["views"]["wall_ms"] < row["copy"]["wall_ms"] for row in rows),
        }, indent=2))


if __name__ == "__main__":
    main()
