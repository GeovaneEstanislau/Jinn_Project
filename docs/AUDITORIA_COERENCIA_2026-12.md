# Auditoria de coerencia entre documentacao e codigo — 2026-12

## Escopo e criterio

Auditoria estatica dos claims relevantes para status do sistema, memoria, persistencia, rede e fronteiras Ring 0/Ring 3 em `README*.md`, `ROADMAP.md`, `docs/`, `web/` e nos pontos de implementacao correspondentes. A busca cobriu os README traduzidos, o roadmap, os 204 documentos Markdown em `docs/`, os artigos HTML em `web/artigos/` e codigo de `src/`, `apps/`, `browser/` e do checkout separado `D:/Projetos/Aladdin`.

Classificacoes:

- **IMPLEMENTADO+TESTADO**: codigo e teste/relato de execucao identificaveis no repositorio. Nao significa que o teste foi reexecutado nesta auditoria.
- **IMPLEMENTADO sem teste**: codigo presente, sem evidencia de teste correspondente localizada.
- **PARCIAL**: parte do claim existe, mas o escopo ou a camada descrita nao coincide integralmente.
- **SO DOCUMENTADO**: a afirmacao existe em documento, sem implementacao/evidencia correspondente localizada.
- **CONTRADIZ O CODIGO**: implementacao observada contradiz diretamente o texto.

Esta e uma matriz dos claims materiais para o escopo acima, nao uma revisao editorial de cada paragrafo dos 204 documentos. Nao foram executados build, teste, QEMU, captura de rede nem hardware durante esta auditoria.

## 1. Matriz de coerencia

| Claim e fonte | Evidencia no codigo / teste | Classificacao e observacao |
|---|---|---|
| O sistema e Alpha `v0.0.3` — `README.md:19-20` e os README traduzidos. | `Cargo.toml:3` declara `0.0.1`; `src/main.rs:6-7,48` e `src/shell.rs:222,3240` mantem `0.0.3-userspace` literal. | **PARCIAL** — o rotulo publicado e coerente entre READMEs, mas nao com a versao do pacote nem com os banners do kernel. `userspace` aparece como parte do literal do banner, nao como versao canonica derivada do Cargo. |
| O Browser Engine tem linha propria v0.2.1 — `ROADMAP.md:179,193`. | A versao do Browser e mantida separadamente do pacote-raiz do OS. | **IMPLEMENTADO sem teste** — nao deve ser usada como versao do OS. A auditoria nao propoe mudar rótulos do Browser. |
| Ring 0 e um microkernel minimo — `README.md:30,46-56`; `docs/JINN_ARCHITECTURE_CURRENT_STATE.md:10,36-45`. | `src/shell.rs:57-132` implementa shell em Ring 0 com comandos de processos, VFS, rede, diagnostico, JDA e controle do sistema; a mesma camada chama diretamente as APIs internas (cabecalho em `src/shell.rs:1-5`). | **CONTRADIZ O CODIGO** se “minimo” significar que os utilitarios de shell tambem estao fora do kernel. A descricao geral das fronteiras e verdadeira, mas o shell Ring 0 continua amplo. |
| O terminal grafico oferece `help`, `spawn`, `ps`, `uptime`, `clear`, `reboot`, `exit` — `ROADMAP.md:73-75`. | O `UserProcess` em `apps/aladdin-server/src/main.rs:1110-1402` trata `browser`, `spawn`, `uptime`, estatisticas e comandos de rede/armazenamento selecionados; `help` lista o subconjunto em torno de 1387-1394 e o fallback e emitido em 1402. `ps`, `ls`, `cat` e `exit` nao sao tratados ali. `clear` e tratado pela UI Terminal do Aladdin, nao pelo dispatcher `UserProcess`. | **PARCIAL** — a UI roda em Ring 3, mas a tabela de comandos anunciada nao corresponde ao dispatcher do host. Os comandos homonimos `ps`, `ls` e `cat` existem no shell Ring 0 (`src/shell.rs:75-103`), nao como comandos Ring 3 equivalentes. |
| O roadmap lista `ls [path]` e `cat <file>` como comandos do terminal — `ROADMAP.md:99-100`. | As implementacoes encontradas estao no dispatcher do kernel `src/shell.rs:101-102`; o dispatcher Ring 3 retorna a mensagem generica para comandos nao reconhecidos (`apps/aladdin-server/src/main.rs:1402`). | **PARCIAL** — funcionalidade existe, mas na camada diferente da prometida para o terminal grafico. |
| Ext2 e somente leitura — `docs/JINN_STORAGE_AUDIT_REPORT.md:96,112`. | `src/vfs/ext2.rs:899,960,998` implementa escrita, criacao e `mkdir`; `src/vfs/ext2.rs:1185,1211` declara `read_only: false`. A escrita de arquivo suporta somente blocos diretos 0..11; indices seguintes retornam `NotSupported` (`src/vfs/ext2.rs:899-949`). | **CONTRADIZ O CODIGO** — Ext2 nao e somente leitura, mas tambem nao oferece escrita geral: ha um limite funcional que o relatorio nao descreve. |
| FAT32 oferece escrita e persistencia apos cold reboot — `README.md:51`, `docs/JINN_STORAGE_AUDIT_REPORT.md:87,112`; artigos de persistencia/VFS em `web/artigos/`. | `src/vfs/fat32.rs:837,1026,1164,1262` implementa escrita, criacao e diretorios; existe `scripts/test_persistence.ps1` para a sequencia de disco/cold reboot e o relatorio registra o resultado. | **IMPLEMENTADO+TESTADO** segundo os artefatos e o relato no repositorio. A suite nao foi executada nesta auditoria e a disponibilidade do disco e necessaria para o teste real. |
| Aladdin grava configuracoes transacionalmente — `docs/RELATORIO_IMPLEMENTACAO_ALADDIN_RING3.md:24` e testes em `Aladdin/tests/aladdin_tests.rs`. | O checkout separado `Aladdin/src/desktop/session.rs:141,1431-1562` carrega e grava settings por `VfsHost`; `Aladdin/src/apps/settings.rs:28,187` implementa `.TMP/.BAK`, e `Aladdin/tests/aladdin_tests.rs:2629-2808` contem testes de round-trip e recuperacao. | **IMPLEMENTADO+TESTADO** no projeto Aladdin, nao no codigo-fonte do repositorio Jinn. Os testes nao foram executados nesta auditoria. |
| O Browser persiste historico, cookies, favoritos e cache — `apps/ola-mundo/src/browser.rs:9340-10000` e artigos do Browser em `web/artigos/`. | `transactional_write/read` usa syscalls VFS e arquivos sob `/disk/browser/`; historico persistente tem 16 entradas, e cookies/bookmarks usam tabelas fixas. O cache de imagens em RAM tem 8 slots (`apps/ola-mundo/src/browser.rs:7129,7243`); o cache de documentos grava arquivos, sem teto global/eviccao global encontrada. | **IMPLEMENTADO sem teste** para a persistencia vista no codigo. Os limites por tabela existem, mas nao equivalem a um limite agregado de bytes em disco. |
| Cache DNS e hot routes sao limitados — documentacao de rede e `README.md:34`. | `src/net/dns.rs:37` fixa cache DNS em 128 entradas; `src/net/hot_routes.rs:11` fixa 64 entradas; ambos persistem tabelas de tamanho limitado em VFS. | **IMPLEMENTADO+TESTADO** segundo autotestes documentados em `src/net/` e scripts E2E de DNS; nao reexecutados aqui. |
| O keystore Argon2id/AES-256-GCM e funcional em Ring 3 — `ROADMAP.md:213-214`, `docs/adr/ADR-005-ARGON2ID-AES256GCM-KEYSTORE.md`. | A carteira demonstrativa em `apps/ola-mundo/src/wallet.rs:52-71` inicializa endereco e saldos como literais. Nao foi localizado no runtime Jinn um keystore persistente integrado nem o daemon descrito. | **SO DOCUMENTADO** para o produto Jinn atual. As especificacoes e prototipos nao comprovam integracao de runtime; nao confundir com testes host em `tools/`. |
| Inicializacao e uso em 64 MiB foram validados — `docs/RELATORIO_AUDITORIA_MEMORIA_64MB.md:4-18,56`. | `scripts/test_browser_live.ps1:1-20` configura QEMU com `-m 64M`, ISO, disco, rede e terminal serial. O relatorio fornece um balanço e afirma boot do desktop/browser. O script e interativo e nao valida automaticamente todos os numeros do relatorio. | **IMPLEMENTADO+TESTADO**, com evidencia de QEMU documentada; nao e prova de hardware real nem de uma verificacao automatizada do orçamento. O script/boot nao foram executados nesta auditoria. |
| Orçamento de 256 MiB–4 GiB, margens e validacao fisica — `docs/benchmarks/JINN_MEMORY_BUDGET.md:1-55`. | O documento apresenta tabelas e estados, mas nao foi localizado ali um artefato automatizado que compare todas as linhas orcamentarias com uso medido. O alvo atual de ~126 MB permanece uma meta separada, ainda nao verificada. | **SO DOCUMENTADO** quanto aos valores e validacoes de hardware afirmados nesse documento; nao usar como medicao atual sem repetir os testes e vincular logs. |
| Rede do kernel e interoperabilidade estao validadas — `docs/JINN_NETWORK_INTEROPERABILITY_0.3.0.md:58-71,128`. | Existe codigo para DHCP, DNS, sockets, TCP/TLS e testes QEMU. `docs/JINN_EVIDENCE_AND_VALIDATION_REGISTER.md:151` delimita os testes do ciclo a QEMU/VirtualBox, sem evidencias de placa-mae fisica. | **PARCIAL** — a infraestrutura e os testes virtuais existem; isso nao demonstra interoperabilidade em hardware real. |
| “Operacao sem telemetria oculta” nos rodapes de artigos — por exemplo `web/artigos/resiliencia-vfs-multiparticao-fat32-ext2.html:311` e `web/artigos/persistencia-fat32-lfn-auto-recuperacao-microkernel.html:363`. | A busca estatica nao encontrou um cliente dedicado de telemetria do OS, mas encontrou DHCP/ARP/DNS, conexoes TCP/HTTP/TLS solicitadas por apps e um teste que envia conteudo de `/disk/README.TXT` a `10.0.2.2:9999`. Scripts e bibliotecas externas nao foram auditados exaustivamente. | **SO DOCUMENTADO / nao comprovado** — a busca nao sustenta uma afirmacao universal de ausencia de telemetria. O texto deve ser qualificado; trafego de rede funcional nao e, por si, telemetria. |
| Indicadores “Evidência empírica reproduzível via QEMU/PCAP” no indice — `web/artigos/index.html` (7 cards). | Ha scripts QEMU/PCAP para alguns cenarios, por exemplo `scripts/test_ciclo1_security_observability_e2e.py`, `scripts/test_dns_cache_e2e.py` e `scripts/test_dns_cross_pcap.py`; esses artefatos nao validam automaticamente todos os claims de cada artigo. O gerador `web/build_feed.py` foi alterado para exigir metadado de validacao antes de inserir a frase, mas o indice e os feeds locais ainda contem saidas antigas. | **PARCIAL** — indicador generico legado, nao evidencia individualizada. Os sete artigos que o exibem sao: VFS Resiliente; X.509/SAN e anti-downgrade; Arquitetura de Captura Tecnica; Protocol Fallback; Debugging TLS 1.3; Building TLS 1.3 Browser; Resolucao ARP/DNS. O script de DNS verifica DNS/ARP, nao valida por si a alegacao de PCAP/TLS de todos os demais artigos. |

## 2. Saida de dados e escopo da busca

Foram pesquisados pontos de inicializacao/transmissao na pilha `src/net/`, chamadas de socket/syscalls em `src/syscall.rs`, usos em `apps/ola-mundo/` e o runtime `apps/aladdin-server/`. Os caminhos identificados:

| Origem | Destino e protocolo | Finalidade / limites observados |
|---|---|---|
| `src/net/mod.rs:35-77` | DHCP Discover UDP 68→67 para broadcast `255.255.255.255`; ARP proativo para `10.0.2.2` | Configuracao de rede e resolucao do gateway, iniciadas pelo kernel no boot quando existe NIC. |
| `src/net/dns.rs:346-348,1556-1590` | UDP/53 para resolver configurado; padroes `1.1.1.1`, `8.8.8.8`, fallback `10.0.2.3` | Consultas DNS por nome solicitado pelo sistema/app. |
| `src/syscall.rs:547-557,2504-2550` | Socket TCP/UDP e `connect` para IP/porta fornecidos pelo processo | Superficie de rede Ring 3; o destino e determinado pelo chamador. |
| `src/syscall.rs:600-601,2868-2923` | Syscall 84: HTTP/1.1 TCP, porta 80 | GET remoto, com opcao de gravar o corpo no VFS. Esta syscall nao implementa HTTPS. |
| `apps/ola-mundo/src/main.rs:2229-2284,2399-2474` | DNS seguido de TCP; caminhos de TLS 1.3 e HTTP no navegador Ring 3 | Carregamento de URLs e subrecursos solicitados pelo usuario. |
| `apps/ola-mundo/src/main.rs:952-986,1149-1205` | TCP para `10.0.2.2:9999` | Teste de interoperabilidade; envia payload de teste e, no nivel E, pode ler ate 256 bytes de `/disk/README.TXT` e transmiti-los ao peer. E trafego explicito de teste, nao telemetria implicita. |

Nao foi encontrado um endpoint/cliente dedicado de telemetria nos caminhos pesquisados. Isso nao prova ausencia em todos os codigos, componentes de terceiros ou scripts externos; tambem nao substitui captura de rede em cada configuracao. Paginas HTML do site incluem dependencias externas (por exemplo, Lucide via `unpkg.com`), que pertencem ao browser do visitante, nao ao kernel Jinn.

## 3. Persistencia

| Dado | Estado observado |
|---|---|
| Arquivos comuns em FAT32 (`/disk`) | Persistem em disco; FAT32 implementa escrita, `create` e `mkdir`. A suite cold-reboot e documentada e esta em `scripts/test_persistence.ps1`. |
| Arquivos em Ext2 (`/ext2`) | O codigo permite escrita/criacao, contra a documentacao que diz somente leitura. Escrita existente suporta apenas os 12 blocos diretos; nao assumir suporte geral nem chamar o volume de imutavel/read-only. |
| Configuracoes do Aladdin | Persistencia transacional via `VfsHost` implementada e testada no repositorio Aladdin separado. |
| DNS, hosts e hot routes | Tabelas em RAM com persistencia VFS em arquivos sob `/disk`; capacidades limitadas (cache DNS 128, hot routes 64). |
| Browser | Historico, cookies, bookmarks e cache de documentos gravam sob `/disk/browser/`. Historico/cookies/bookmarks tem limites de entradas; cache de documentos nao tem limite global identificado. Cache de imagens e RAM estatica com oito slots. Cookies sao gravados sem criptografia no caminho identificado. |
| Historico do terminal Aladdin | Buffer apenas em RAM, seis linhas (`Aladdin/src/apps/terminal.rs:7-56`); nao foi encontrado caminho de persistencia. |
| Keystore/carteira | Keystore de producao integrado ao Jinn nao localizado. A tela da carteira de demonstracao usa valores literais em `apps/ola-mundo/src/wallet.rs:68-71`. |

## 4. Ring 0 versus Ring 3

| Camada | O que roda hoje | Consequencia |
|---|---|---|
| Ring 0 | Scheduler, memoria, interrupcoes, syscalls, drivers, VFS, rede e tambem o shell de `src/shell.rs`. | O shell tem acesso direto ao kernel, e implementa `ps`, `uptime`, `ls`, `cat`, operacoes de arquivos, diagnosticos, rede e servicos. |
| Ring 3 | Aladdin display server, apps ELF incluindo `ola-mundo`/Browser e `jhcs-daemon`; a UI do Terminal e Ring 3. | O host `UserProcess` implementa apenas subconjunto de comandos; comandos desconhecidos caem no texto generico, nao sao encaminhados automaticamente ao shell Ring 0. |

Migracao sugerida, sem alterar codigo nesta auditoria:

1. Manter no kernel somente comandos de recuperacao/diagnostico de baixo nivel, como `reboot`/`poweroff` e um modo minimo de diagnostico de boot.
2. Migrar leitura de status (`uptime`, `meminfo`, `ps`) para Ring 3 somente quando syscalls de leitura apropriadas existirem. A syscall 88 retorna `uptime_secs` e outras estatisticas, mas a syscall 25 (`res_stat`) mede recursos de um PID informado; nao lista processos.
3. Migrar `ls`, `cat` e operacoes de arquivo ao Ring 3 via syscalls VFS existentes, mantendo validacao de ponteiros e permissoes no kernel.
4. Manter comandos de hardware/driver e autotestes como ferramenta de manutencao privilegiada; expor apenas consultas estritamente necessarias por syscalls somente-leitura.
5. Implementar `exit` como acao da UI Ring 3 para fechar a janela do terminal; nao precisa de comando Ring 0.

## 5. Pendencias e limites da auditoria

- Corrigir documentacao Ext2 e claims do terminal para refletir camada e limites reais.
- Separar a versao canonica do OS do codinome `userspace`; nao foi alterado nenhum banner nesta auditoria.
- Qualificar claims de privacidade e evidencia nos artigos, incluindo os badges antigos do indice.
- Manter separada a avaliacao do keystore: especificacao nao e implementacao integrada.
- Reexecutar testes QEMU relevantes, validar disco e, separadamente, testar hardware antes de promover validacao fisica.
- Nenhum artigo novo foi escrito como parte desta Parte 1. Nenhum broadcast, push, build ou QEMU foi executado nesta auditoria.
