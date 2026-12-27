# Fresh Melloku 0.2.0 RC matched measurements (27 December 2026)

Actual strict run of the built release-candidate source on a Mac M1 Pro, macOS 27.3, arm64, existing Node v20.11.1 (historical comparison runtime, not a supported recommendation), Apple clang 21, Rust 1.101.0, -C opt-level=3 -C overflow-checks=yes. The native output is built via the actual experimental CLI. This is a workload-specific performance comparison, not a claim about entire languages.

Identical arithmetic kernel work1 (300,000 rounds), same seeds/reference checksums and signed safe-integer range, same checked operations and 50m source-step fuel; no output, active deadline/cancel absent in quiet series. 30 paired randomized process series per mode, 3 warm-ups then 7 samples each (210 samples per mode). Independent mathematical boundary oracle validates 23 cases. p50=median; p95=nearest-rank sorted ceil(0.95*n), no interpolation; no discarded outliers. Separate 3 polled series × 7 per mode (21/mode) use live clock/deadline=60s and flags checked each step; not a cancellation latency experiment. Cold-start/RSS broad sweep in historical evidence only, not rerun here.

| Mode | p50 ms | p95 ms | n |
|---|---:|---:|---:|
| AOT stock | 2.5965 | 2.7240 | 210 |
| AOT S1 opt-in | 1.4060 | 1.5050 | 210 |
| Checked JS | 1.9970 | 2.0898 | 210 |
| Checked Rust | 1.4978 | 1.5824 | 210 |

Paired median S1/Rust 0.943613, bootstrap interval [0.926709,0.954966], S1 lower in 29/30 series. S1/stock 0.544682, S1/JS 0.705732; all checksums match. Restrict conclusions to this one algorithm, compiler versions and machine.

| Mode with active polling | p50 ms | p95 ms | n |
|---|---:|---:|---:|
| AOT stock | 34.312 | 35.122 | 21 |
| AOT S1 | 34.341 | 34.781 | 21 |
| Checked JS | 45.332 | 48.340 | 21 |
| Checked Rust | 21.831 | 22.166 | 21 |

Rust remains substantially faster under active polling. Native package build metadata measured two builds, not a cold-start distribution. These measurements do not prove speed on Intel Mac, Windows, Linux or other workloads.

To check raw values and historical data (relative paths, no installs):
~~~sh
python3 -B benchmarks/matched/verify.py
python3 -B benchmarks/matched/verify.py --results benchmarks/rc-validation
~~~

To reproduce after source build of Melloku, use an existing matching native rustc; see [matched/README.md](../matched/README.md). Run-info, all 840 quiet/84 polled rows, 23 boundary results, build metadata, independent verification and exact hashes are included; no generated binaries, toolchain, private paths or caches.
