# Especificação Arquitetural e Plano de Implementação — Jinn for Education

**Documento:** JFE-ARCH-SPEC-001  
**Projeto:** Jinn OS / Jinn for Education  
**Status:** PROPOSED — Especificação Técnica Refinada  
**Versão:** 0.2.0  
**Referência Fundadora:** JFE-FOUNDATION-001  
**Meta de Memória:** 128 MB de RAM  

---

## 1. Introdução e Escopo

Este documento detalha a implementação técnica e os critérios de engenharia para o **Jinn for Education**, estabelecendo rigor científico e contábil na gestão de recursos para operação fluida em hardware com restrição de memória (meta de **128 MB de RAM**).

---

## 2. Frente 1: Arquitetura e Instrumentação

Para atingir a meta de 128 MB com evidências verificáveis, o Jinn OS incorpora um subsistema nativo de telemetria e contabilidade de memória.

### 2.1. Modelo de Contabilidade de Memória
A contabilidade no kernel separa explicitamente:
1. **Memória Virtual Reservada (*Virtual Address Space*):** Endereços alocados no espaço lógico do processo.
2. **Memória Física Residente Privada (RSS Privada):** Quadros de RAM físicos exclusivos do processo/serviço.
3. **Memória Compartilhada (*Shared Memory*):** Quadros mapeados entre múltiplos processos (ex: framebuffer e bibliotecas comuns), contabilizados de forma isolada para evitar dupla contagem no total do sistema.
4. **Picos de Utilização (*Peak Resident Set*):** O maior consumo de RSS registrado durante o ciclo de vida do processo.

### 2.2. Ferramentas de Diagnóstico (`jinn_telemetry`)
- Exposição de métricas via pseudo-sistema de arquivos (`/sys/kernel/memory`).
- Utilitário de diagnóstico em tempo de execução (`jinn-memdump`) para relatar RSS, heap do kernel e estado das tabelas de páginas.

---

## 3. Frente 2: Especificações Técnicas de Módulos e Orçamento de RAM

### 3.1. Paginação sob Demanda vs. Suspensão de Serviços
- **Paginação sob Demanda (*Lazy Allocation*):** O kernel aloca apenas endereços virtuais, postergando a atribuição de quadros físicos até que ocorra um acesso (*page fault*).
- **Gerenciamento de Daemons Ociosos:** Em vez de uma política genérica e destrutiva de *eviction* de processos, o sistema adota:
  - Descarte de páginas limpas reconstruíveis (ex: caches de arquivos).
  - Suspensão controlada (*checkpoint/freeze*) de daemons ociosos que podem ser restaurados ou reiniciados rapidamente sem perda de estado crítico.

### 3.2. Catálogo e Orçamento de Serviços Modulares

| Componente Modular | Orçamento Proposto (RSS) | Natureza / Comportamento |
|---|---|---|
| `jinn-core-services` | 12 – 16 MB | Kernel, agendador, gerenciador de memória, drivers base |
| `aladdin-graph-svc` | 8 – 12 MB | Servidor gráfico leve, IPC de vídeo |
| `jinn-edu-runtime` | 16 – 32 MB | Interpretadores e ambiente de execução leve |
| `freireai-client` | 8 – 16 MB | Interface, comunicação segura e lógica cliente |
| **Total Estimado** | **44 – 76 MB** | Deixando margem operacional de 52 – 84 MB em 128 MB |

*(Nota: O orçamento acima exclui a execução local de modelos pesados de IA, que pertencem ao perfil estendido).*

---

## 4. Frente 3: Integração do Ecossistema (Jinn OS, Aladdin e FreireAI)

### 4.1. Jinn OS + Aladdin (Interface Econômica)
- **Zero-Copy Framebuffer:** O Aladdin interage diretamente com o framebuffer do kernel via memória compartilhada mapeada, eliminando buffers intermediários redundantes.
- **Sincronização e Eventos:** A renderização é estritamente orientada a eventos e redraws solicitados. Interrupções de hardware sinalizam eventos para filas assíncronas tratadas em espaço de usuário, sem executar processamento gráfico pesado em rotinas de interrupção (*ISR*).

### 4.2. Separação de Orçamentos do FreireAI
O assistente educacional é dividido em dois domínios distintos:
1. **`freireai-client` (8–16 MB):** Responsável pela interface, gerenciamento de contexto leve e conectividade.
2. **`freireai-inference` (Variável / Excluído do Perfil 128MB):** Execução de modelos locais pesados. Em hardware restrito de 128 MB, opera exclusivamente em **Modo Offline/Local Compacto** (regras heurísticas, tutoriais e dicionários locais) ou via **Modo Remoto / Gateway** (TLS 1.3) com servidores educacionais locais.

---

## 5. Estratégia de Validação: Três Perfis de Utilização

Para garantir flexibilidade sem comprometer o rigor, o Jinn adota três perfis operacionais:

- **Perfil A — Jinn Minimal (Meta: 128 MB):** Kernel, serviços essenciais, gerenciamento básico de hardware e modo texto/linha de comando segura.
- **Perfil B — Jinn Education (Meta: 128 MB):** Ambiente completo com Aladdin, ferramentas leves de programação e materiais educacionais offline. Requer validação contínua de responsividade e estabilidade sob carga.
- **Perfil C — Jinn Extended (Hardware Variável):** Para máquinas com 256 MB, 512 MB ou mais, habilitando serviços avançados, redes e runtimes de IA adicionais.

---

## 6. Regras de Integridade do Orçamento de Memória

1. **Metodologia Obrigatória:** Nenhum componente pode declarar consumo sem especificar o método de medição (RSS privada vs. compartilhada).
2. **Proibição de Dupla Contagem:** Memória compartilhada (ex: framebuffer) não pode ser somada individualmente como RSS exclusiva de cada processo.
3. **Registro de Picos:** Relatórios de desempenho devem obrigatoriamente registrar picos de uso (*peak resident set*), e não apenas médias estáticas.
4. **Testes sob Pressão:** Validações devem incluir cenários de execução prolongada (mínimo de 4 horas) e testes de estresse para assegurar a ausência de vazamentos (*memory leaks*).
5. **Diferenciação de Hardware:** Resultados obtidos em QEMU devem ser rigorosamente distinguidos de benchmarks executados em hardware físico real.
