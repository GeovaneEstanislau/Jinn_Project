# JINN-IMPLEMENTATION-001: Estratégia e Arquitetura de Desenvolvimento em Camadas

**Versão:** 2.0.0  
**Status:** Oficial / Vigente  
**Diretriz Central:** JINN-ENG-POLICY-001  

---

## 1. Visão Geral e Nova Prioridade Estratégica

O projeto Jinn OS adota formalmente uma estratégia de desenvolvimento e validação baseada em **camadas estritas**, priorizando a robustez fundamental do microkernel antes de avançar para camadas superiores ou distribuição pública:

1. **Jinn Kernel (Prioridade 1):** Construção e validação de gerenciamento de memória, escalonamento, interrupções, syscalls, drivers, VFS, segurança, IPC e persistência.
2. **JHCS (Prioridade 2):** Desenvolvimento e validação da camada de computação heterogênea.
3. **Aladdin Desktop (Prioridade 3):** Evolução do compositor, interface gráfica, janelas e eficiência de recursos.
4. **Auditoria Externa Independente (Marco de Validação):** Submissão a especialistas independentes antes da publicação.
5. **Distribuição e Publicação (Futuro):** Disponibilização pública de ISOs e documentação oficial.

---

## 2. Critérios de Aceitação por Camada

| Camada | Evidências Necessárias |
|---|---|
| **Kernel** | Compilação em `#![no_std]`, testes unitários, testes de integração, boot em QEMU e hardware real, testes de runtime. |
| **Memória** | Alocação buddy/PML4, liberação, isolamento estrito de espaço de endereçamento e testes de estresse. |
| **Drivers** | Comunicação real com dispositivos (ex: PS/2, virtio-net, e1000) e tratamento robusto de falhas. |
| **VFS** | Operações transacionais FAT32/Ext2, recuperação automática `.TMP` $\to$ `.BAK` e persistência após boot. |
| **Segurança** | Validação de permissões Ring 0/Ring 3, W^X e isolamento via `-EFAULT`. |
| **JHCS** | Testes funcionais, integração com o kernel e benchmarks reproduzíveis. |
| **Aladdin Desktop** | Testes de interface, compositor de janelas, estabilidade e governança de recursos. |

---

## 3. Metodologia de Trabalho (Ciclo Rigoroso)
- **1. Investigar**: Consulta seletiva ao Vault e código-fonte.
- **2. Implementar**: Modificações mínimas e focadas.
- **3. Testar**: Compilação, execução em QEMU, medição e reprodução.
- **4. Documentar**: Registro de resultados, limitações e evidências no Vault.
- **5. Consolidar**: Revisão e organização de commits por componente.
