# Jinn Browser — Status da Navegação para google.com

## Evidência observada

A worktree `D:\Projetos\Jinn-browser-persistence` mostrou o browser iniciando em QEMU, porém digitando `google.com` e pressionando Enter a tela travou. Não foi observado um panic serial nesse relato; o usuário encerrou a máquina antes de um teste de sistema de arquivos.

O app integrado em `apps/ola-mundo/src/main.rs` chama `browser_load_and_display()` diretamente durante `EVENT_KEY_DOWN` ao reconhecer `NavigateTarget`. Essa função executa DNS, TCP/HTTPS/HTTP e leitura síncrona dentro do fluxo da UI.

## Estado da rede

O kernel possui resolução DNS com timeout de 200 ticks e espera orientada a IRQ em `src/net/dns.rs`; o socket TCP possui timeout e chamadas `wait_for_rx_or_tick` em `src/net/socket.rs`. Portanto, o código já contém limites de espera inferiores ao sintoma reportado.

O que falta confirmar:

1. se `google.com` entra em cache ou DNS antes do Enter;
2. se o lock SCHED/IPC ou o evento da janela impede a execução da UI;
3. se o redirecionamento HTTPS/HTTP cria múltiplos fetches síncronos;
4. se a recepção inicial de pacotes demora e, depois, bloqueia o loop.

## Correção ainda não declarada

Nenhuma correção de `google.com` está declarada como concluída sem um boot com serial e ação interativa. A abordagem necessária é:

- separar o estado de navegação/`loading`;
- ignorar reentrada de Enter enquanto o mesmo carregamento estiver ativo;
- renderizar um estado de espera antes do fetch;
- limitar DNS/TCP/recepção por ticks e yield;
- mostrar o diagnóstico já existente em `FetchError`;
- validar em QEMU com envio real da barra de endereço e encerramento limpo.
