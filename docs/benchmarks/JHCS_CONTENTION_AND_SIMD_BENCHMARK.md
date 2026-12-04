# JHCS contention measurement evidence

Canonical source: [jhcs-rs benchmark report](https://github.com/GeovaneEstanislau/jhcs-rs/blob/9c4de11/docs/benchmarks/JHCS_CONTENTION_AND_SIMD_BENCHMARK.md), commit `9c4de11`.
Machine-readable source: [benchmark JSON](https://github.com/GeovaneEstanislau/jhcs-rs/blob/9c4de11/docs/benchmarks/JHCS_CONTENTION_AND_SIMD_BENCHMARK.json).

## Run conditions

- Host: Windows x86_64; CPU and GPU model not recorded.
- Clock: Rust `std::time::Instant`; values reported in nanoseconds.
- Interactive foreground workload: vector addition, 16,384 `f32` elements, 1,000 samples in each state.
- Background workload: vector addition, 1,048,576 `f32` elements, one worker, maximum chunk of 16,384 elements, cooperative `yield_now()` between chunks.
- Three background batches completed during the concurrent measurement.
- Percentiles use the nearest-rank method. This is one synthetic host run, not a cross-run or cross-machine aggregate.
- No power/energy measurement was made; the contention run did not execute a GPU kernel.

## Results

| State | p50 (ns) | p95 (ns) | p99 (ns) |
| :--- | ---: | ---: | ---: |
| Interactive alone | 2,300 | 2,300 | 8,800 |
| Interactive with background worker | 2,800 | 2,900 | 9,400 |

`layer_norm_f32` parity test tolerance: `atol=2e-5`, `rtol=2e-5`. `rgba_blend_over_u8` is checked for exact byte equality against its scalar reference. These are correctness checks, not kernel speed measurements.
