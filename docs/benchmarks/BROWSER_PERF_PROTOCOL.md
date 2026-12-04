# Protocolo de Benchmark do Jinn Browser no VirtualBox

**Estado:** protocolo validado com um smoke test no QEMU TCG; a campanha estatística de 10 execuções por URL/estado continua pendente.

## Ambiente

- Data e commit: registrar antes de cada campanha com `git rev-parse HEAD`.
- HIPervisor: Oracle VirtualBox.
- Rede: NAT do VirtualBox.
- Memoria da VM: registrar o valor configurado no protocolo.
- CPUs: registrar o valor configurado no protocolo.
- Jinn Browser: 1 aba.
- Disco: anexar `disk.img` gerado pela base `D:\Projetos\Jinn`.
- Serial: habilitar em VirtualBox uma porta serial com redirection para arquivo, por exemplo `docs/benchmarks/serial-cold.log`.
- Fonte de tempo: `sys_clock_gettime(CLOCK_MONOTONIC, Syscall 70)`, que interpola TSC calibrado em relação aos ticks de 10 ms do timer. A resolução nominal é sub-tick; precisão/erro absolutos não foram calibrados neste ensaio TCG.

## URLs

Executar 10 vezes em cada estado:

- `http://example.com`
- `https://example.com`
- `https://jinn-os.dev.br`
- `http://68k.news`
- `http://frogfind.com`
- `https://google.com`

## Estado frio

Nao publicar numeros ate existir serial real. Para uma campanha fria, gerar uma copia pristine do disco antes da primeira execucao:

```powershell
python scripts/make_disk.py D:\Projetos\Jinn\docs\benchmarks\disk-cold.img
```

Anexar esta copia no lugar de `disk.img` e reiniciar a VM. Repetir a VM/reset e restaurar a copia pristine antes de cada execucao fria. Confirmar no serial que o processo nao usou entradas DNS ou cache persistente previamente aquecidas.

## Estado quente

Navegar duas vezes para o mesmo destino dentro da mesma sessao: registrar apenas a repeticao imediatamente posterior ao primeiro carregamento. `cache=warm` somente quando a resolucao vier de `/disk/hosts`, cache DNS ou HotRoute confirmado no serial.

## Marcadores esperados

```text
[BROWSER-PERF] url=<...> status=<HTTP-code-or-0> cache=<cold|warm|unknown|none> dns_ms=<n> tcp_ms=<n> tls_ms=<n> ttfb_ms=<n> recv_ms=<n> parse_ms=<n> layout_ms=<n> paint_ms=<n> total_ms=<n> bytes=<n>
[BROWSER-MEM] session_bytes=<n> dom_bytes=<n> layout_bytes=<n> css_bytes=<n> window_buf_bytes=<n> frames_used=<n> frames_total=<n>
[BROWSER-TRUNC] kind=<kind> limit=<n> url=<...>
```

`status=0` indica que nenhum status HTTP foi obtido. `cache=warm` significa entrada DNS/HotRoute válida anterior à navegação ou resposta obtida do cache HTTP do browser; `unknown` indica erro ao consultar os snapshots e `none` para navegação local/about. Os tempos DNS/TCP/TLS/TTFB/recebimento referem-se à requisição principal (último salto de redirect); `total_ms` inclui o fluxo completo de navegação e os subrecursos solicitados antes da pintura final. `paint_ms` mede renderização da superfície e chamada de atualização da janela. A resolução das linhas é expressa em milissegundos inteiros; medições inferiores a 1 ms aparecem como `0`.

Os marcadores de truncamento sao evidencias diretas de limites atingidos. Ausencia de linhas `BROWSER-TRUNC` significa ausencia detectada, nao prova que o conteudo nao tenha sido cortado por outro caminho.

## Analise

```powershell
python scripts/parse_browser_perf.py docs/benchmarks/serial-cold.log docs/benchmarks/serial-hot.log --json-out docs/benchmarks/browser-perf.json --md-out docs/benchmarks/browser-perf.md
```

O analisador calcula minimo, mediana e maximo por URL, estado e etapa. Memoria e truncamentos sao agregados separadamente. Nenhum valor deve ser inserido manualmente.

## Smoke test medido (QEMU TCG)

- Data local: 2026-12-04.
- Ambiente real desta amostra: QEMU TCG, 512 MiB, 4 vCPU, NIC e1000, `-netdev user`, `disk.img` FAT32+Ext2, uma aba.
- Navegações: `jinn-os.dev.br` (normalizado pelo browser para HTTPS) e `example.com` (normalizado para HTTPS). Um acesso por URL; ambos retornaram HTTP 200. A classificação DNS foi `cold`.
- Não é VirtualBox, não são 10 execuções por URL e não caracteriza distribuição estatística. Min/mediana/máx do relatório correspondem a uma amostra para cada URL.
- ISO usada: 14.630.912 bytes, SHA-256 `BB15334EF246F59667D80862B3DE99F76B5A6B33B0634C0903B8174133A645EA`.
- Resultados completos: [log serial](./qemu-tcg-browser-perf.log), [JSON](./qemu-tcg-browser-perf.json) e [tabela](./qemu-tcg-browser-perf.md).
- Resumo (ms): `jinn-os.dev.br`: DNS 713, TCP 56, TLS 229, TTFB 26, recebimento 67, parse 75, layout 2, pintura 3, total 1650; 62.061 bytes de corpo.
- Resumo (ms): `example.com`: DNS 149, TCP 11, TLS 443, TTFB 16, recebimento 2, parse 1, layout 0, pintura 2, total 673; 577 bytes de corpo.
- Memória estrutural observada: sessão 901.904 B, DOM 758.864 B, layout 101.728 B, CSS 8.344 B, buffer de janela 216.000 B. O contador de frames mostrou 8.520 usados de 124.512 antes/depois das cargas; tamanhos de structs não equivalem a RAM residente do processo.
- Limite observado: uma ocorrência `node_text`, limite 192, em `https://jinn-os.dev.br`.
- O teste de boot no mesmo log confirmou montagem de `/disk` FAT32 e `/ext2`, FAT32 5/5, DNS 16/16, HotRoute 10/10, `SYS_TASK_LIST` 13/13 e JAHA discrepancy 0.
