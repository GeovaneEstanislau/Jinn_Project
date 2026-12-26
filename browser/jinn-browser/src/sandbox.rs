//! Modelo de Isolamento e Sandbox de Abas — Etapa 2 + Etapa 3
//!
//! Define a fronteira de isolamento por aba e por origem (`TabSandbox`),
//! integrando o `ResourceGuardian` (`ai_core.rs`) para suspender scripts
//! abusivos ou abas em segundo plano que excedam o orçamento de CPU,
//! sem derrubar o restante do navegador.

use crate::ai_core::{GuardianAction, ResourceGuardian};
use crate::tab::TabTaskContext;

/// Estado de saúde do sandbox de uma aba.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SandboxHealth {
    Healthy,
    Throttled { reason: String },
    Suspended { reason: String },
    Crashed { reason: String },
}

/// Política de isolamento por aba/origem.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SandboxPolicy {
    pub same_origin_only: bool,
    pub allow_network: bool,
    pub allow_media: bool,
    pub max_memory_bytes: usize,
    pub background_cpu_budget: u64,
}

impl Default for SandboxPolicy {
    fn default() -> Self {
        Self {
            same_origin_only: true,
            allow_network: true,
            allow_media: false,
            max_memory_bytes: 32 * 1024 * 1024, // 32 MiB por aba por padrão
            background_cpu_budget: 100,
        }
    }
}

/// Fronteira lógica de sandbox para uma aba individual.
#[derive(Debug, Clone)]
pub struct TabSandbox {
    pub tab_id: u64,
    pub origin: String,
    pub policy: SandboxPolicy,
    pub health: SandboxHealth,
}

impl TabSandbox {
    pub fn new(tab_id: u64, origin: impl Into<String>, policy: SandboxPolicy) -> Self {
        Self {
            tab_id,
            origin: origin.into(),
            policy,
            health: SandboxHealth::Healthy,
        }
    }

    /// Verifica se uma requisição de origem alvo é permitida pela política.
    pub fn allows_origin(&self, target_origin: &str) -> bool {
        if !self.policy.same_origin_only {
            return true;
        }
        self.origin == target_origin
    }

    /// Audita um script JS via `ResourceGuardian` e atualiza o estado da tarefa.
    pub fn audit_and_enforce_script(&mut self, source: &str, task: &mut TabTaskContext) -> GuardianAction {
        let guardian = ResourceGuardian::new(self.policy.background_cpu_budget);
        let audit = guardian.audit_script(source);
        match &audit.action {
            GuardianAction::Allow => {}
            GuardianAction::Throttle { reason } => {
                task.throttle_to_background();
                self.health = SandboxHealth::Throttled { reason: reason.clone() };
            }
            GuardianAction::Suspend { reason } => {
                task.suspend();
                self.health = SandboxHealth::Suspended { reason: reason.clone() };
            }
        }
        audit.action
    }

    /// Aplica orçamento de CPU em segundo plano usando o `ResourceGuardian`.
    pub fn enforce_background_budget(&mut self, task: &mut TabTaskContext, is_playing_audio: bool) -> GuardianAction {
        let guardian = ResourceGuardian::new(self.policy.background_cpu_budget);
        let action = guardian.check_background_budget(task.accumulated_cpu_ticks, is_playing_audio);
        if let GuardianAction::Suspend { ref reason } = action {
            task.suspend();
            self.health = SandboxHealth::Suspended { reason: reason.clone() };
        }
        action
    }

    /// Isola uma falha fatal na aba sem afetar outras abas do navegador.
    pub fn mark_crashed(&mut self, reason: impl Into<String>, task: &mut TabTaskContext) {
        task.terminate();
        self.health = SandboxHealth::Crashed { reason: reason.into() };
    }

    /// Recupera o sandbox da aba para recarga limpa.
    pub fn recover(&mut self, task: &mut TabTaskContext) {
        task.resume();
        self.health = SandboxHealth::Healthy;
    }
}
