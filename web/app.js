/**
 * Jinn OS Web Portal - Motor Interativo do Simulador de Desktop
 * Gerenciamento de Janelas, Menu Whisker, Terminal, Supabase e Google Ads
 */

// ── 1. Configuração do Supabase & Google Ads ─────────────────────────────────

const NEXT_PUBLIC_SUPABASE_URL = window.NEXT_PUBLIC_SUPABASE_URL || window.ENV_SUPABASE_URL || '';
const NEXT_PUBLIC_SUPABASE_ANON_KEY = window.NEXT_PUBLIC_SUPABASE_ANON_KEY || window.ENV_SUPABASE_ANON_KEY || '';

let supabaseClient = null;
try {
  if (window.supabase && typeof window.supabase.createClient === 'function'
      && NEXT_PUBLIC_SUPABASE_URL && NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    supabaseClient = window.supabase.createClient(NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY);
  }
} catch (e) {
  console.warn('[Supabase] Inicializado em modo cliente seguro:', e);
}

function jinnTrack(eventName, parameters = {}, conversionAction) {
  if (typeof window.jinnTrackEvent === 'function') {
    window.jinnTrackEvent(eventName, parameters, conversionAction);
  }
}

// ── 2. Gerenciador de Janelas do Sistema (Window Manager) ─────────────────────

let highestZIndex = 40;
const windows = {};

function initWindows() {
  document.querySelectorAll('.os-window').forEach(win => {
    const id = win.id;
    windows[id] = {
      el: win,
      isMaximized: false,
      prevRect: null
    };

    // Trazer para a frente ao clicar
    win.addEventListener('mousedown', () => bringToFront(id));

    // Botões da Janela
    const btnClose = win.querySelector('.win-btn.close');
    const btnMin = win.querySelector('.win-btn.min');
    const btnMax = win.querySelector('.win-btn.max');

    if (btnClose) btnClose.addEventListener('click', (e) => { e.stopPropagation(); closeWindow(id); });
    if (btnMin) btnMin.addEventListener('click', (e) => { e.stopPropagation(); minimizeWindow(id); });
    if (btnMax) btnMax.addEventListener('click', (e) => { e.stopPropagation(); toggleMaximizeWindow(id); });

    // Arraste da Janela pelo Cabeçalho
    makeDraggable(win);
  });
}

function openWindow(id) {
  const win = windows[id];
  if (!win) return;
  win.el.classList.remove('hidden', 'minimized');
  bringToFront(id);

  // Marcar item do Dock como ativo
  const dockBtn = document.querySelector(`.dock-item[data-target="${id}"]`);
  if (dockBtn) dockBtn.classList.add('active-running');
}

function closeWindow(id) {
  const win = windows[id];
  if (!win) return;
  win.el.classList.add('hidden');

  const dockBtn = document.querySelector(`.dock-item[data-target="${id}"]`);
  if (dockBtn) dockBtn.classList.remove('active-running');
}

function minimizeWindow(id) {
  const win = windows[id];
  if (!win) return;
  win.el.classList.add('minimized');
}

function toggleMaximizeWindow(id) {
  const win = windows[id];
  if (!win) return;
  if (!win.isMaximized) {
    win.prevRect = {
      top: win.el.style.top,
      left: win.el.style.left,
      width: win.el.style.width,
      height: win.el.style.height
    };
    win.el.style.top = '36px';
    win.el.style.left = '4px';
    win.el.style.width = 'calc(100vw - 8px)';
    win.el.style.height = 'calc(100vh - 100px)';
    win.isMaximized = true;
  } else {
    if (win.prevRect) {
      win.el.style.top = win.prevRect.top;
      win.el.style.left = win.prevRect.left;
      win.el.style.width = win.prevRect.width;
      win.el.style.height = win.prevRect.height;
    }
    win.isMaximized = false;
  }
}

function bringToFront(id) {
  const win = windows[id];
  if (!win) return;
  highestZIndex += 1;
  win.el.style.zIndex = highestZIndex;
  document.querySelectorAll('.os-window').forEach(w => w.classList.remove('focused'));
  win.el.classList.add('focused');
}

function makeDraggable(win) {
  const header = win.querySelector('.os-window-header');
  if (!header) return;

  let isDragging = false;
  let startX, startY, startLeft, startTop;

  header.addEventListener('mousedown', (e) => {
    if (e.target.classList.contains('win-btn')) return;
    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;
    const rect = win.getBoundingClientRect();
    startLeft = rect.left;
    startTop = rect.top;
    bringToFront(win.id);
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    win.style.left = `${Math.max(0, startLeft + dx)}px`;
    win.style.top = `${Math.max(34, startTop + dy)}px`;
  });

  window.addEventListener('mouseup', () => {
    isDragging = false;
  });
}

// ── 3. Menu Iniciar (Whisker Menu) ───────────────────────────────────────────

function initWhiskerMenu() {
  const triggerBtn = document.getElementById('alien-menu-btn');
  const topMenuBtn = document.getElementById('top-menu-btn');
  const menu = document.getElementById('whisker-menu');
  const searchInput = document.getElementById('whisker-search-input');

  function toggleMenu() {
    menu.classList.toggle('hidden');
    if (!menu.classList.contains('hidden')) {
      searchInput.value = '';
      filterMenuItems('');
      searchInput.focus();
    }
  }

  if (triggerBtn) triggerBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleMenu(); });
  if (topMenuBtn) topMenuBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleMenu(); });

  document.addEventListener('click', (e) => {
    if (menu && !menu.contains(e.target) && !menu.classList.contains('hidden')) {
      menu.classList.add('hidden');
    }
  });

  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      filterMenuItems(e.target.value.toLowerCase());
    });
  }

  // Troca de Categorias
  document.querySelectorAll('.whisker-category-item').forEach(cat => {
    cat.addEventListener('click', () => {
      document.querySelectorAll('.whisker-category-item').forEach(c => c.classList.remove('active'));
      cat.classList.add('active');
      const targetCat = cat.getAttribute('data-cat');
      filterByCategory(targetCat);
    });
  });
}

function filterMenuItems(query) {
  document.querySelectorAll('.whisker-item-card').forEach(item => {
    const text = item.innerText.toLowerCase();
    item.style.display = text.includes(query) ? 'flex' : 'none';
  });
}

function filterByCategory(category) {
  document.querySelectorAll('.whisker-item-card').forEach(item => {
    const itemCat = item.getAttribute('data-cat');
    if (category === 'all' || itemCat === category) {
      item.style.display = 'flex';
    } else {
      item.style.display = 'none';
    }
  });
}

// ── 4. Terminal Interativo (Aladdin Shell Ring 3 & GitHub Dispatcher) ───────

const TERMINAL_HELP = `JINN OS Shell v0.0.3 — Ajuda de Comandos:
  help     - Exibe esta lista de comandos disponíveis
  gui      - Redireciona para o relatório de migração do Aladdin Desktop (Ring 3)
  browser  - Redireciona para o código-fonte do Jinn Browser Engine
  vfs      - Redireciona para o subsistema de arquivos FAT32/Ext2
  pki      - Redireciona para o módulo de criptografia e certificados X.509
  tls      - Redireciona para o módulo de criptografia e TLS 1.3
  kernel   - Redireciona para a raiz do repositório principal no GitHub
  jhcs     - Redireciona para o repositório do subsistema heterogêneo JHCS
  issues   - Abre a lista de issues estratégicas para contribuidores (help wanted)
  history  - Abre a janela do Ensaio Histórico e Filosofia do Jinn OS
  creator  - Apresenta o perfil biográfico do Criador (Geovane Estanislau)
  contact  - Abre o formulário de contato seguro via Supabase
  clear    - Limpa a tela do terminal
  uptime   - Exibe o tempo de atividade e preempção do APIC timer
  ps       - Lista os processos ativos e níveis de privilégio (Ring 0 / Ring 3)
  ls       - Lista arquivos na partição virtual /disk
  jinn     - Informações gerais do microkernel Jinn
  mem      - Detalhes de memória física (JAHA 1.2)
  net      - Status da rede do kernel e firewall
  drivers  - Lista de drivers Ring 3 e supervisor
  mon      - Abre a janela do Monitor de Recursos
  reboot   - Reinicia a sessão simulada do sistema`;

const GITHUB_ROUTING_MAP = {
  gui: {
    url: 'https://github.com/GeovaneEstanislau/Jinn_Project/blob/main/docs/RELATORIO_IMPLEMENTACOES_JINN_OS.md',
    desc: 'Relatório de Migração e Especificações do Aladdin Desktop (Ring 3)'
  },
  aladdin: {
    url: 'https://github.com/GeovaneEstanislau/Aladdin',
    desc: 'Repositório Oficial do Compositor Gráfico Aladdin'
  },
  browser: {
    url: 'https://github.com/GeovaneEstanislau/Jinn_Project/tree/main/apps/ola-mundo',
    desc: 'Código Fonte do Jinn Browser Engine (Ring 3)'
  },
  vfs: {
    url: 'https://github.com/GeovaneEstanislau/Jinn_Project/tree/main/src/vfs',
    desc: 'Subsistema de Arquivos Virtual (FAT32/Ext2)'
  },
  files: {
    url: 'https://github.com/GeovaneEstanislau/Jinn_Project/tree/main/src/vfs',
    desc: 'Subsistema de Arquivos Virtual (FAT32/Ext2)'
  },
  pki: {
    url: 'https://github.com/GeovaneEstanislau/Jinn_Project/blob/main/src/net/x509.rs',
    desc: 'Módulos de Criptografia, Certificados X.509 e PKI'
  },
  tls: {
    url: 'https://github.com/GeovaneEstanislau/Jinn_Project/blob/main/src/net/x509.rs',
    desc: 'Módulos de Criptografia e TLS 1.3'
  },
  kernel: {
    url: 'https://github.com/GeovaneEstanislau/Jinn_Project',
    desc: 'Repositório Principal do Microkernel Jinn'
  },
  jhcs: {
    url: 'https://github.com/GeovaneEstanislau/jhcs-rs',
    desc: 'Repositório do Jinn Heterogeneous Compute Service (JHCS)'
  },
  contribute: {
    url: 'https://github.com/GeovaneEstanislau/Jinn_Project/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22',
    desc: 'Issues Estratégicas para Contribuidores (Embedded & JHCS)'
  },
  issues: {
    url: 'https://github.com/GeovaneEstanislau/Jinn_Project/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22',
    desc: 'Issues Estratégicas para Contribuidores (Embedded & JHCS)'
  },
  uname: {
    url: 'https://github.com/GeovaneEstanislau/Jinn_Project',
    desc: 'Repositório Principal do Microkernel Jinn'
  }
};

function initTerminal() {
  const input = document.getElementById('term-input');
  const history = document.getElementById('term-history');
  if (!input || !history) return;

  function appendOutput(text, color = '#38bdf8', isHtml = false) {
    const p = document.createElement('div');
    p.style.color = color;
    if (isHtml) {
      p.innerHTML = text;
    } else {
      p.textContent = text;
    }
    history.appendChild(p);
    history.scrollTop = history.scrollHeight;
  }

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const cmd = input.value.trim();
      input.value = '';
      if (!cmd) return;

      appendOutput(`jinn> ${cmd}`, '#10b981');
      handleTerminalCommand(cmd, appendOutput, history);
    }
  });
}

function handleTerminalCommand(cmd, output, historyEl) {
  const parts = cmd.split(' ');
  const command = parts[0].toLowerCase();
  const arg = parts[1] || '';

  // 1. Comando Help (exclusivamente interno)
  if (command === 'help') {
    output(TERMINAL_HELP, '#93c5fd');
    return;
  }

  // 2. Comando Clear (limpeza de buffer de tela)
  if (command === 'clear') {
    historyEl.innerHTML = '';
    return;
  }

  // 3. Comandos com Redirecionamento Automático para o GitHub (protegido contra prototype lookup)
  if (Object.prototype.hasOwnProperty.call(GITHUB_ROUTING_MAP, command)) {
    const route = GITHUB_ROUTING_MAP[command];
    output(`[sys] Inicializando subsistema '${command}'...`, '#38bdf8');
    output(`[sys] Localizado: ${route.desc}`, '#cbd5e1');
    output(`[net] Conectando ao repositório GitHub...`, '#a855f7');
    output(`[url] ${route.url}`, '#10b981');
    output(`[sys] Redirecionando navegador em 750ms...`, '#38bdf8');
    output(`<a href="${route.url}" target="_blank" style="color: #67e8f9; text-decoration: underline;">[Clique aqui caso o redirecionamento automático não inicie]</a>`, '#67e8f9', true);

    jinnTrack('github_redirect', { source: 'terminal', destination: command }, 'github_click');

    setTimeout(() => {
      window.location.href = route.url;
    }, 750);
    return;
  }

  // 4. Comandos auxiliares de simulação interna (Easter eggs / ferramentas locais)
  switch (command) {
    case 'uptime':
      output('Up: 147s | 100 Hz APIC Timer | Preempcoes ativas: 14,700 ticks | Quantum: 10ms', '#38bdf8');
      break;
    case 'ps':
      output(`PID  RING  NOME             ESTADO    MEMÓRIA   SUBSISTEMA
 0   Ring 0 [idle_task]      RUNNING   4 KiB     Kernel Scheduler
 1   Ring 0 [driver_manager] BLOCKED   16 KiB    Device Manager
 2   Ring 3 [aladdin-server] RUNNING   4.2 MiB   Display Server / Compositor
 3   Ring 3 [jinnwall]       READY     64 KiB    Stateful SPI Firewall
 4   Ring 3 [browser.elf]    READY     2.1 MiB   Jinn Browser Engine`, '#cbd5e1');
      break;
    case 'ls':
      output(`Arquivos na partição FAT32 (/disk):
  /disk/aladdin.elf    [279 KiB]  - Servidor Gráfico Ring 3
  /disk/browser.elf    [362 KiB]  - Jinn Browser Engine v0.5.0
  /disk/ola_graf.elf   [11 KiB]   - Demo Gráfico Aladdin SDK
  /disk/contador.elf   [9 KiB]    - App Concorrente Ring 3
  /disk/README.TXT     [450 B]    - Manifesto de VFS e Boas-Vindas
  /disk/nebula.ppm     [2.3 MiB]  - NASA Carina Cosmic Nebula (CC0)`, '#34d399');
      break;
    case 'cat':
      if (arg.includes('README') || arg.includes('readme')) {
        output(`=====================================================
  Jinn OS - Sistema de Arquivos FAT32 (Modo PIO IDE)
=====================================================
Parabens! A particao FAT32 foi montada com sucesso em /disk.
Este ambiente opera em isolamento de processos Ring 3,
sem dependência de FPU e com controle estrito de memória.`, '#f8fafc');
      } else {
        output(`cat: Arquivo '${arg}' lido via VFS. Dados brutos normalizados.`, '#f59e0b');
      }
      break;
    case 'history':
      openWindow('win-history');
      output('Janela do Ensaio Histórico e Filosófico aberta.', '#38bdf8');
      break;
    case 'creator':
      openWindow('win-creator');
      output('Apresentando biografia de Geovane da Conceição Estanislau.', '#38bdf8');
      break;
    case 'contact':
      openWindow('win-contact');
      output('Formulário de contato seguro via Supabase aberto.', '#38bdf8');
      break;
    case 'reboot':
      output('Reiniciando subsistemas do microkernel Jinn...', '#ef4444');
      setTimeout(() => {
        historyEl.innerHTML = '';
        output('Jinn Microkernel v0.0.3-userspace inicializado. Digite "help" para instrucoes.', '#10b981');
      }, 700);
      break;
    case 'jinn':
      output(`Jinn Microkernel v0.0.3-alpha (userspace)
  Arquitetura : x86_64 bare-metal, #![no_std]
  Bootloader  : Limine Protocol v2
  Scheduler   : Preemptivo Round-Robin (APIC/LAPIC One-Shot)
  Paginação   : PML4 4 níveis, W^X estrito
  VFS         : FAT32 (/disk) + Ext2 (/ext2)
  Rede        : IPv4/TCP/UDP, DNS 3 camadas, TLS 1.3 (no_std)
  Drivers     : Ring 3 isolados com Supervisor JAHA 1.2
  Grafico     : Compositor Aladdin, Zero-GPU, SIMD
  JAHA 1.2    : Δ = 0 B (invariante de contabilidade física)`, '#cbd5e1');
      break;
    case 'mem':
      output(`Memória Física (JAHA 1.2):
  Total         : 64 MiB (teto de projeto)
  Kernel        : ~21 MiB (páginas, PML4, heap)
  Serviços      : ~4 MiB (device manager, net, fs)
  Compositor    : ~4.3 MiB (Aladdin, buffers compartilhados)
  Livre         : ~34 MiB
  Discrepância  : 0 bytes (invariante validada)`, '#cbd5e1');
      break;
    case 'net':
      output(`Rede do Kernel:
  NIC           : Intel e1000 / VirtIO-Net
  Pilha         : IPv4, TCP (RFC 793), UDP, ARP, DNS
  DNS           : Hosts estáticos → Cache TTL → Upstream
  Firewall      : JinnWall SPI (conntrack, perfil PublicSecure)
  TLS           : TLS 1.3 (RFC 8446), ChaCha20-Poly1305 (RFC 8439)
  HotRoute      : Tabela de rotas quentes L2/L3 (fast-path)`, '#cbd5e1');
      break;
    case 'drivers':
      output(`Drivers Ring 3 (Supervisor JAHA):
  driver_manager: Gerenciador unificado de dispositivos
  jinnwall      : Firewall estatal SPI
  aladdin-server: Compositor gráfico e display server
  jhcs-daemon   : Computação heterogênea (CPU/SIMD/GPU)
  todos         : Isolados, com circuit-breaker e reinício supervisionado`, '#cbd5e1');
      break;
    case 'mon':
      openWindow('win-monitor');
      output('Janela do Monitor de Recursos (JAHA 1.2) aberta.', '#38bdf8');
      break;
    default:
      output(`Comando '${cmd}' não reconhecido. Digite 'help' para ver os comandos disponíveis.`, '#f87171');
      break;
  }
}

// ── 5. Integração com Supabase (Formulário de Contato Anti-Spam) ─────────────

function initContactForm() {
  const form = document.getElementById('contact-form');
  const statusEl = document.getElementById('contact-status');
  if (!form) return;

  const LAST_SUBMIT_KEY = 'jinn_last_contact_ts';

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    // 1. Verificação Anti-Spam (Honeypot)
    const hp = document.getElementById('contact-hp');
    if (hp && hp.value.trim() !== '') {
      console.warn('[Anti-Spam] Bot trigger detectado via honeypot.');
      statusEl.innerHTML = '<span style="color:#ef4444;">Não foi possível processar a solicitação.</span>';
      form.reset();
      return;
    }

    // 2. Proteção Anti-Flooding (Cooldown de 15 segundos)
    const lastSubmit = parseInt(localStorage.getItem(LAST_SUBMIT_KEY) || '0', 10);
    const now = Date.now();
    if (now - lastSubmit < 15000) {
      statusEl.innerHTML = '<span style="color:#f59e0b;">⏳ Aguarde alguns segundos antes de enviar outra mensagem.</span>';
      return;
    }

    const name = document.getElementById('contact-name').value.trim();
    const contact = document.getElementById('contact-sender').value.trim();
    const content = document.getElementById('contact-content').value.trim();
    const consent = document.getElementById('contact-consent');

    if (!name || !content || !consent || !consent.checked) {
      statusEl.innerHTML = '<span style="color:#ef4444;">Preencha nome, mensagem e confirme o consentimento.</span>';
      return;
    }

    if (!supabaseClient || !NEXT_PUBLIC_SUPABASE_URL || !NEXT_PUBLIC_SUPABASE_ANON_KEY) {
      statusEl.innerHTML = '<span style="color:#f59e0b;">O formulário ainda não está configurado para envio. Nenhum dado foi enviado.</span>';
      return;
    }

    statusEl.innerHTML = '<span style="color:#38bdf8;">Enviando mensagem para o Supabase...</span>';

    try {
      const { error } = await supabaseClient
        .from('jinn_messages')
        .insert([{
          name,
          contact,
          content
        }]);
      if (error) throw error;

      localStorage.setItem(LAST_SUBMIT_KEY, Date.now().toString());
      statusEl.innerHTML = '<span style="color:#10b981;">✓ Mensagem enviada com sucesso.</span>';
      form.reset();
      jinnTrack('contact_submit', { interest_category: 'contact' }, 'contact_submit');
    } catch (err) {
      console.error('[Supabase Error]', err);
      statusEl.innerHTML = '<span style="color:#f59e0b;">Não foi possível enviar agora. Nenhum dado foi confirmado como recebido. Tente novamente mais tarde ou use o GitHub.</span>';
    }
  });
}

// ── 6. Telemetria em Tempo Real e Relógio ─────────────────────────────────────

function initTelemetry() {
  const clockEl = document.getElementById('panel-clock');
  const hudStatusEl = document.querySelector('.desktop-sim-status');

  function update() {
    const now = new Date();
    if (clockEl) {
      clockEl.textContent = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + 
        ' ' + now.toLocaleDateString('pt-BR');
    }
    if (hudStatusEl) hudStatusEl.textContent = 'Interface demonstrativa';
  }

  setInterval(update, 1000);
  update();
}

// ── Monitor de Recursos (JAHA 1.2 Simulado) ─────────────────────────────────

function initMonitor() {
  const taskListEl = document.getElementById('mon-task-list');
  const cpuEl = document.getElementById('mon-cpu');
  const memEl = document.getElementById('mon-mem');
  const tasksEl = document.getElementById('mon-tasks');
  const uptimeEl = document.getElementById('mon-uptime');

  const mockTasks = [
    { pid: 0, ring: 'Ring 0', name: 'idle_task', state: 'RUNNING', cpu: '0.0%', mem: '4 KiB' },
    { pid: 1, ring: 'Ring 0', name: 'driver_manager', state: 'BLOCKED', cpu: '1.2%', mem: '16 KiB' },
    { pid: 2, ring: 'Ring 3', name: 'aladdin-server', state: 'RUNNING', cpu: '12.5%', mem: '4.2 MiB' },
    { pid: 3, ring: 'Ring 3', name: 'jinnwall', state: 'READY', cpu: '0.3%', mem: '64 KiB' },
    { pid: 4, ring: 'Ring 3', name: 'browser.elf', state: 'READY', cpu: '3.1%', mem: '2.1 MiB' },
    { pid: 5, ring: 'Ring 3', name: 'jhcs-daemon', state: 'BLOCKED', cpu: '0.0%', mem: '1.8 MiB' }
  ];

  let simUptime = 147;

  function update() {
    if (!cpuEl || !memEl || !tasksEl || !uptimeEl || !taskListEl) return;

    simUptime += 1;
    const cpu = (Math.random() * 15).toFixed(1);
    const mem = (4 + Math.random() * 8).toFixed(1);

    cpuEl.textContent = cpu + ' %';
    memEl.textContent = mem + ' MB';
    tasksEl.textContent = mockTasks.length;
    uptimeEl.textContent = simUptime + ' s';

    taskListEl.innerHTML = mockTasks.map(t => `
      <div class="flex justify-between px-2 py-1 border-b border-slate-800/50 last:border-0">
        <span class="text-cyan-400">${t.pid}</span>
        <span class="text-slate-400 text-right">${t.ring}</span>
        <span class="${t.state === 'RUNNING' ? 'text-emerald-400' : t.state === 'BLOCKED' ? 'text-amber-400' : 'text-cyan-400'} text-right">${t.state}</span>
        <span class="text-slate-400 text-right">${t.cpu}</span>
        <span class="text-slate-400 text-right">${t.mem}</span>
      </div>
    `).join('');
  }

  setInterval(update, 1000);
  update();
}

// ── 7. Inicialização Global do DOM ───────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  initWindows();
  initWhiskerMenu();
  initTerminal();
  initContactForm();
  initTelemetry();
  initMonitor();

  // Ativação dos ícones da Doca e Desktop
  document.querySelectorAll('[data-open-window]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      const targetWinId = el.getAttribute('data-open-window');
      openWindow(targetWinId);

      // Fecha o menu se estava aberto
      const menu = document.getElementById('whisker-menu');
      if (menu) menu.classList.add('hidden');
    });
  });

  // Renderiza ícones Lucide
  if (window.lucide) {
    window.lucide.createIcons();
  }

  // Deep-link de janelas via URL hash (ex: /#win-contact) ou janela inicial
  const hashWin = (window.location.hash || '').replace(/^#/, '');
  const paramWin = new URLSearchParams(window.location.search).get('window') || '';
  const initialWin = (hashWin && document.getElementById(hashWin))
    ? hashWin
    : (paramWin && document.getElementById(paramWin) ? paramWin : 'win-history');
  setTimeout(() => {
    openWindow(initialWin);
  }, 600);
});

