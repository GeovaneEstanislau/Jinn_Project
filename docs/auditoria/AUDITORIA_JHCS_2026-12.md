# Auditoria Técnica do JHCS (`jhcs-rs` e integração Jinn OS) — Dezembro 2026

**Branch:** `wip/audit-jhcs`  
**Escopo:** Auditoria somente leitura de `D:\Projetos\jhcs-rs`, `apps/jhcs-daemon`, `docs/`, `web/` e `README*`. Nenhum código de produção ou benchmark foi alterado ou executado nesta etapa.

---

## 1. Síntese dos Documentos Anteriores: Decisões Tomadas e Evolução

Os documentos estratégicos e técnicos do projeto já consolidaram decisões importantes que não devem ser tratadas como novidades:

| Documento | Decisões Consolidadas | O que mudou desde então |
| :--- | :--- | :--- |
| `docs/JINN_JHCS_FOUNDATIONS_AUDIT.md` | JHCS definido como serviço Ring 3 sobre KDM (syscalls 60–68), JDA (12–14, 26–29), PCI `0x03` e cotas JAHA 1.0 (`L11-L16`, `L95-L103`). Exigia Etapa B (preservação FPU/SIMD no scheduler) (`L109-L111`). | Etapa B (`FXSAVE64`/`FXRSTOR64` + `MXCSR`) foi validada em QEMU (`JINN_PROJECT_EXECUTIVE_REPORT.md:27,73`); `XSAVE`/AVX2 (`IMP-06`) segue como P3. |
| `docs/JINN_HETEROGENEOUS_COMPUTE_SERVICE.md` | Princípio *Heterogeneous Computing by Design* (CPU + FPU/SIMD + GPU sem tornar GPU obrigatória) e roadmap de 8 fases (`L12-L25`, `L196-L209`). | Foco de GPU em Ring 3 (`VirtIO-GPU 1AF4:1050` / `Bochs BGA`, `L49,204`) foi complementado no host por `jhcs-backend-wgpu` (`wgpu = "23"`). |
| `docs/JINN_TECHNOLOGY_OPPORTUNITIES.md` | Posiciona o JHCS como middleware `#![no_std]` multiplataforma (Windows, Linux, Jinn OS) (`L7`, `L90-L96`). | O backend GPU via WebGPU (`jhcs-backend-wgpu`) deixou de ser apenas requisito (`L96`) e foi implementado no `jhcs-rs`. |
| `docs/STRATEGY_IP_AND_LICENSING.md` | Separação do `jhcs-rs` como repositório independente (`L3`, `L18`). Subcrates em `MIT OR Apache-2.0` para permitir linkagem estática no `apps/jhcs-daemon` (`GPL-2.0-only`) (`L33-L34`). | `jhcs-rs/LICENSE` raiz ainda declara `Apache-2.0` (`L18`), criando assimetria com a disjunção `MIT OR Apache-2.0` das subcrates. |
| `docs/NLNET_GRANT_APPLICATION_PROPOSAL.md` | Repositório canônico `GeovaneEstanislau/jhcs-rs` sob `Apache-2.0` (`L9, L11`), broker portátil Linux/Windows/Jinn Ring 3 (`L39`). | Descreve `wgpu` e modelos empíricos de breakeven como presentes; precisa alinhar-se com a limitação bare-metal (`wgpu` só roda no host `std`). |
| `docs/JINN_PROJECT_EXECUTIVE_REPORT.md` | Decisão formal de manter `jhcs-rs` como repositório multiplataforma independente (`L184`). `IMP-06` (`XSAVE`/AVX2) e `IMP-07` (GPU/WebGPU) listados como **P3** (`L168, L175-L176`). | No código atual do `jhcs-rs`, `jhcs-backend-wgpu` já existe e possui medição em GPU real no host (`docs/benchmarks/jhcs_host_breakeven.md`), embora o relatório executivo ainda o liste como trabalho futuro (2027–2028). |
| `docs/outreach/JINN_GLOBAL_INITIATIVE_ESTRATEGIA.md` | `jhcs-rs` como ativo modular transferível (`L19, L54`), licença citada como `MIT OR Apache-2.0` (`L7`). | Divergência de licença citada (`MIT OR Apache-2.0` vs `Apache-2.0` na raiz do `jhcs-rs`). |
| `docs/outreach/JINN_GLOBAL_OPPORTUNITY_RADAR.md` | Mapeia argumentos técnicos por parceiro (AMD, Intel, NVIDIA, Arm, Qualcomm) (`L49-L53`). | — |

---

## 2. Matriz de Afirmações vs. Código

Classificação utilizada:
- **IMPLEMENTADO+TESTADO**: existe no código e possui teste automatizado ou evidência de execução registrada.
- **IMPLEMENTADO sem teste**: existe no código, mas sem cobertura de teste automatizado.
- **PARCIAL**: implementado em parte (ex.: funciona no host `std`, mas não no bare-metal `no_std`/Jinn).
- **SÓ DOCUMENTADO**: descrito em docs/propostas, sem implementação correspondente.
- **CONTRADIZ O CÓDIGO**: o documento afirma algo que diverge do estado real do código/benchmarks.

| Tema / Afirmação | Fonte (`arquivo:linha`) | Evidência no Código (`arquivo:linha`) | Classificação |
| :--- | :--- | :--- | :--- |
| **(a) Backend `wgpu` existe, compila e executa em GPU real** | `docs/NLNET_GRANT_APPLICATION_PROPOSAL.md:39`; `README.en.md:37` | `D:\Projetos\jhcs-rs\crates\jhcs-backend-wgpu\src\lib.rs:48-120` (`wgpu::Instance`, `shader_matmul.wgsl:1-35`), teste `test_wgpu_vs_cpu_numerical_equivalence` (`lib.rs:361-401`), benchmark real em `NVIDIA GeForce GTX 1650` (`docs/benchmarks/jhcs_host_breakeven.md:1-39`, `jhcs_host_breakeven.json:1-24`). | **IMPLEMENTADO+TESTADO** (no host `std`; pula graciosamente sem GPU) |
| **(a) Backend `wgpu` no Jinn OS bare-metal / trabalho futuro P3** | `docs/JINN_PROJECT_EXECUTIVE_REPORT.md:168,176` (lista GPU/WebGPU como P3 2027–2028) vs `docs/ENGINEERING_STATUS_AND_LIMITATIONS.md:30` (`wgpu` só no host `std`) | `jhcs-backend-wgpu` já existe no host `std`, mas não roda no Jinn OS Ring 3 (`apps/jhcs-daemon/Cargo.toml:1-20` não inclui `jhcs-backend-wgpu`). | **CONTRADIZ O CÓDIGO** (no Relatório Executivo, pois no host já existe; no Jinn OS é **PARCIAL / SÓ HOST**) |
| **(b) SIMD `AVX2`/`FMA` no host vs `SSE2` no daemon Ring 3** | `docs/NLNET_GRANT_APPLICATION_PROPOSAL.md:39` (`AVX2`/`FMA`); `docs/JINN_PROJECT_EXECUTIVE_REPORT.md:17,73,168` (`SSE/AVX`, `XSAVE` P3) | `D:\Projetos\jhcs-rs\crates\jhcs-backend-simd\src\ops.rs:12-34` (`detect_avx2_fma()` via `is_x86_feature_detected!` em `std` e CPUID em `no_std`), kernels AVX2/FMA e fallback SSE2 em `matmul.rs:42-113,252-284` e `ops.rs:172-204,330-331,412-413,529-563`. No Jinn OS Ring 3, `apps/jhcs-daemon` usa `jhcs-backend-simd` (`default-features = false`), limitado a SSE2 até `XSAVE` (`IMP-06`) no kernel. | **IMPLEMENTADO+TESTADO** (host AVX2/FMA + SSE2) / **PARCIAL** (Ring 3 limitado a SSE2) |
| **(c) Modelos empíricos de custo / breakeven (`empirical breakeven cost models`)** | `docs/NLNET_GRANT_APPLICATION_PROPOSAL.md:39`; `docs/JINN_HETEROGENEOUS_COMPUTE_SERVICE.md:101-106` | Política `Balanced` / `DeterministicRuleBased` e `CostOptimized` em `D:\Projetos\jhcs-rs\crates\jhcs-broker\src\policy.rs:47-58,133-186`. Dados empíricos medidos em `docs/benchmarks/jhcs_host_breakeven.md:1-39` e `jhcs_host_breakeven.json:1-24` (breakeven MatMul: CPU `8x8`, SIMD `16x16..256x256`, GPU `512x512+`). | **IMPLEMENTADO+TESTADO** |
| **(d) Paridade numérica CPU escalar x SIMD** | `docs/JINN_PROJECT_EXECUTIVE_REPORT.md:76`; `docs/benchmarks/JHCS_CONTENTION_AND_SIMD_BENCHMARK.md:23` | 8 testes unitários em `D:\Projetos\jhcs-rs\crates\jhcs-backend-simd\src\lib.rs:232-402` comparando SIMD vs `CpuBackend` (ex.: `layer_norm_f32` com `atol=2e-5, rtol=2e-5`; `rgba_blend_over_u8` igualdade exata de bytes). | **IMPLEMENTADO+TESTADO** |
| **(e) Fallback determinístico para CPU escalar** | `docs/JINN_HETEROGENEOUS_COMPUTE_SERVICE.md:19,122-125,192`; `docs/JINN_PROJECT_EXECUTIVE_REPORT.md:86,158` | `D:\Projetos\jhcs-rs\crates\jhcs-broker\src\dispatcher.rs:105-166,262,323-344` faz fallback para `CpuBackend` quando `task.requirements.allow_fallback` é verdadeiro. | **IMPLEMENTADO+TESTADO** |
| **GPU VirtIO-GPU (`1AF4:1050`) / Bochs BGA no Ring 3 via KDM** | `docs/JINN_HETEROGENEOUS_COMPUTE_SERVICE.md:49,131,204-205` | `apps/jhcs-daemon/src/main.rs:1-547` despacha `OP_MATMUL`, `OP_REDUCE_SUM`, `OP_VECTOR_ADD` e ops SIMD RGBA/box-blur em CPU/SIMD, sem backend GPU Ring 3. | **SÓ DOCUMENTADO** |

**Resumo da Matriz (7 itens consolidados):**
- **Critério de cobertura:** A matriz consolida tematicamente os 5 focos obrigatórios da auditoria mais as 2 discrepâncias principais identificadas nos documentos (`NLNET_GRANT_APPLICATION_PROPOSAL.md`, `JINN_PROJECT_EXECUTIVE_REPORT.md`, `JINN_HETEROGENEOUS_COMPUTE_SERVICE.md`, `ENGINEERING_STATUS_AND_LIMITATIONS.md`, `README.md`/`README.en.md`, `jhcs_host_breakeven.md`, `JHCS_CONTENTION_AND_SIMD_BENCHMARK.md`).
- `IMPLEMENTADO+TESTADO`: 4 (3 integrais no host + 1 misto host/Ring 3)
- `PARCIAL`: 1 (Ring 3 limitado a SSE2; `wgpu` restrito ao host `std`)
- `SÓ DOCUMENTADO`: 1 (GPU VirtIO-GPU/Bochs BGA no Ring 3)
- `CONTRADIZ O CÓDIGO`: 1 (`JINN_PROJECT_EXECUTIVE_REPORT.md` ainda trata WebGPU no `jhcs-rs` como trabalho futuro P3 de 2027–2028)

> **Nota sobre o hardware e metodologia do benchmark (`docs/benchmarks/jhcs_host_breakeven.md`):** O arquivo (commit `5f4adaf`) registra `NVIDIA GeForce GTX 1650` na linha 4 (e não GTX 1060), indicando que foi medido em outra máquina ou há inconsistência de metadado. O relatório separa `Upload / Dispatch / Down (ns)` e `E2E (ns)`, mas não documenta número de iterações de aquecimento (*warmup*), número de repetições nem percentis (P50/P95/P99).

---

## 3. Inventário do `jhcs-rs` (`D:\Projetos\jhcs-rs`)

- **Workspace** (`Cargo.toml:1-22`): 10 membros (8 crates em `crates/`, 2 exemplos em `examples/`). Não há diretórios `tests/` ou `benches/` na raiz do workspace.
- **Licença raiz** (`LICENSE:1-17`): `Apache-2.0` (Copyright 2026 Jinn OS Core Team & Contributors).
- **Crates:**
  1. `jhcs-core` (`no_std` + `alloc`, `default = ["std"]`, `MIT OR Apache-2.0`, sem dependências).
  2. `jhcs-broker` (`no_std` + `alloc`, `default = ["std"]`, `MIT OR Apache-2.0`, deps: `jhcs-core`, `jhcs-backend-cpu`, `jhcs-backend-simd` com `default-features = false`).
  3. `jhcs-backend-cpu` (`no_std` + `alloc`, `default = ["std"]`, `MIT OR Apache-2.0`, dep: `jhcs-core`).
  4. `jhcs-backend-simd` (`no_std` + `alloc`, `default = ["std"]`, `MIT OR Apache-2.0`, dep: `jhcs-core`; dev-dep: `jhcs-backend-cpu`).
  5. `jhcs-backend-wgpu` (`#![cfg_attr(not(feature = "std"), no_std)]`, `default = ["std"]`, `Apache-2.0 OR MIT`; deps opcionais: `wgpu = "23"`, `pollster = "0.4"`, `bytemuck = "1.16"`; execução real exige `std`).
  6. `jhcs-platform` (`no_std` + `alloc`, `default = ["std"]`, `MIT OR Apache-2.0`, dep: `jhcs-core`).
  7. `jhcs-platform-host` (`std` apenas, `MIT OR Apache-2.0`, deps: `jhcs-core`, `jhcs-platform`).
  8. `jhcs-platform-jinn` (`#![no_std]`, `default = []`, `MIT OR Apache-2.0`, deps: `jhcs-core`, `jhcs-platform`).
- **Integração Jinn OS (`apps/jhcs-daemon`)**: `#![no_std]` / `#![no_main]`, usa `jhcs-core`, `jhcs-broker`, `jhcs-backend-cpu`, `jhcs-backend-simd`, `jhcs-platform-jinn` com `default-features = false`, heap estático `.bss` de 4 MiB alinhado a 64 bytes (`src/main.rs:34-100`).
- **Portabilidade Linux / Windows**: As 7 crates sem GPU (`core`, `broker`, `backend-cpu`, `backend-simd`, `platform`, `platform-host`, `platform-jinn`) compilam e rodam testes em Linux e Windows. `jhcs-backend-wgpu` compila em ambos, mas o teste de GPU (`test_wgpu_vs_cpu_numerical_equivalence`) exige adaptador gráfico real (ou software adapter como Lavapipe/WARP) para executar o shader.

---

## 4. Comparação com Alternativas

| Alternativa | Domínio Principal | Modelo de Escalonamento / Custo | Diferencial Real do JHCS vs. Onde Não Há Lacuna |
| :--- | :--- | :--- | :--- |
| **SYCL / Intel oneAPI** ([khronos.org/sycl](https://www.khronos.org/sycl/), [intel.com/oneapi](https://www.intel.com/content/www/us/en/developer/tools/oneapi/overview.html)) | C++ single-source para CPU, GPU, FPGA | Seleção explícita pelo desenvolvedor (`cpu_selector_v`, `gpu_selector_v`); sem modelo de custo universal entre dispositivos. | **Diferença:** JHCS oferece política de breakeven explicável em runtime ($T_{\text{prep}} + T_{\text{transfer}} + T_{\text{exec}} + T_{\text{sync}}$) em Rust `#![no_std]`. **Sem lacuna:** SYCL é muito mais maduro para kernels C++ complexos e FPGAs. |
| **OpenCL** ([khronos.org/opencl](https://www.khronos.org/opencl/)) | API C/C++ de baixo nível para dispositivos paralelos | Filas de comando (`cl_command_queue`) e eventos manuais; sem modelo analítico de custo embutido. | **Diferença:** JHCS abstrai o despacho via DAG + política de custo com fallback automático para CPU/SIMD. |
| **wgpu** ([wgpu.rs](https://wgpu.rs/), [github.com/gfx-rs/wgpu](https://github.com/gfx-rs/wgpu)) | API Rust segura para gráficos e compute GPU (Vulkan/Metal/D3D12) | Submissão direta de command encoders para GPU; sem fallback CPU/SIMD. | **Sem lacuna na camada GPU:** O JHCS *usa* `wgpu` como backend GPU no host e adiciona orquestração DAG + fallback CPU/SIMD acima dele. |
| **ONNX Runtime** ([onnxruntime.ai](https://onnxruntime.ai/), [Execution Providers](https://onnxruntime.ai/docs/execution-providers/)) | Inferência de modelos ML (ONNX) | Particionamento guloso por prioridade de Execution Provider (`GetCapability()`); não modela custo de transferência PCIe vs execução CPU. | **Diferença:** JHCS foca em DAGs de computação geral com decisão baseada em custo/breakeven, não apenas grafos ONNX. |
| **Kokkos** ([kokkos.org](https://kokkos.org/), [github.com/kokkos/kokkos](https://github.com/kokkos/kokkos)) | Portabilidade de performance C++ para HPC | *Execution Spaces* definidos em tempo de compilação (`Kokkos::Cuda`, `OpenMP`). | **Diferença:** Kokkos não faz despacho dinâmico por breakeven entre CPU escalar, SIMD e GPU em runtime. |
| **StarPU** ([starpu.gitlab.io](https://starpu.gitlab.io/)) | Runtime C para escalonamento heterogêneo em HPC | Modelos de performance explícitos (`starpu_perfmodel`, calibrados e persistidos) + escalonadores HEFT (`dmda`). | **Menor lacuna conceitual:** StarPU já resolve escalonamento baseado em custo de forma madura em C/HPC. O diferencial do JHCS é ser leve, em Rust, com suporte `#![no_std]` para integração direta em Ring 3 de SO. |

---

## 5. O que o CI Valida vs. GPU Local + Metodologia Proposta

- **Runners padrão do GitHub Actions (`ubuntu-latest`, `windows-latest`, sem GPU):**
  - Validam compilação de todas as 8 crates (`--no-default-features` e `--all-features`).
  - Validam testes unitários de `jhcs-core`, `jhcs-broker`, `jhcs-backend-cpu`, `jhcs-backend-simd` (paridade escalar vs AVX2/FMA/SSE2) e `jhcs-platform-host`.
  - **Não validam** desempenho real de `jhcs-backend-wgpu` (no máximo correção funcional se configurado um adaptador por software como Mesa Lavapipe no Linux ou Microsoft WARP no Windows).
- **Máquina local com GPU (ex.: GTX 1060 / GTX 1650):**
  - Única forma de validar `jhcs-backend-wgpu` em hardware real e calibrar os limiares de breakeven ($T_{\text{transfer}}$ PCIe vs $T_{\text{exec}}$).
- **Metodologia de Benchmark Proposta (para execução futura):**
  - Registrar explicitamente: CPU, GPU, driver/backend (`Vulkan`/`DX12`), versão do `rustc`, flags de compilação (`--release`, `target-cpu`).
  - Aquecimento (*warmup*): mínimo 5 iterações descartadas antes da medição.
  - Amostragem: mínimo 100–1.000 amostras por tamanho de problema (`8x8` até `1024x1024`), reportando **P50, P95 e P99** em nanossegundos/milissegundos, separando tempo de upload, dispatch, download e E2E.

---

## 6. Lista de Correções de Documentação Necessárias (Sem Editar Agora)

1. `docs/JINN_PROJECT_EXECUTIVE_REPORT.md:168,176`: Atualizar o status do backend `wgpu` no `jhcs-rs` — ele já está implementado e benchmarkado no host (`std`), restando apenas a integração GPU em bare-metal/Jinn OS como trabalho futuro (P3).
2. `docs/NLNET_GRANT_APPLICATION_PROPOSAL.md:39`: Deixar explícito que o backend `wgpu` opera no host (`std` Linux/Windows), enquanto no Jinn OS Ring 3 (`#![no_std]`) o JHCS opera com CPU escalar + SIMD (`SSE2` atualmente, `AVX2` dependente de `XSAVE` no kernel).
3. `docs/outreach/JINN_GLOBAL_INITIATIVE_ESTRATEGIA.md:7` e `docs/STRATEGY_IP_AND_LICENSING.md:18`: Alinhar a referência de licença do `jhcs-rs` (`Apache-2.0` na raiz vs `MIT OR Apache-2.0` nas subcrates).

---

## 7. Pendências de Higiene

1. **Licença do `jhcs-rs`:** Decidir se `D:\Projetos\jhcs-rs\LICENSE` deve ser atualizado para dupla licença `MIT OR Apache-2.0` (alinhando-se às subcrates e facilitando a linkagem com o `apps/jhcs-daemon` `GPL-2.0-only`) ou se `Apache-2.0` será mantido na raiz com aviso explícito.
2. **Dependências opcionais de GPU:** Manter `wgpu`, `pollster` e `bytemuck` estritamente atrás da feature `std` em `jhcs-backend-wgpu` para não quebrar builds `#![no_std]`.
3. **Pedido NLnet:** Revisar `docs/NLNET_GRANT_APPLICATION_PROPOSAL.md:39` antes de qualquer envio para distinguir claramente o que já roda no host (`wgpu` + `AVX2/FMA`) do que roda no Jinn OS Ring 3 (`SSE2` + fallback escalar).
