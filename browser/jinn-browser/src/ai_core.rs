//! Jinn AI Core — Etapa 5 da especificação (`docs/JINN_BROWSER_SPECIFICATION.md`)
//!
//! Módulo leve, determinístico e 100% local (sem rede, sem alocação em background):
//! - `ResourceGuardian`: detecta scripts abusivos / loops ocultos e recomenda ação.
//! - `LocalSummarizer`: sumarização extrativa local de texto de página.
//! - `SelectivePrefetcher`: priorização de links candidatos a pré-carregamento.

use std::collections::BTreeMap;

/// Ação recomendada pelo Guardião de Recursos para uma aba ou script.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GuardianAction {
    Allow,
    Throttle { reason: String },
    Suspend { reason: String },
}

/// Relatório de análise de script.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScriptAudit {
    pub risk_score: u8,
    pub action: GuardianAction,
}

/// Guardião de recursos local que identifica padrões abusivos em scripts.
#[derive(Debug, Default)]
pub struct ResourceGuardian {
    pub cpu_tick_budget_background: u64,
}

impl ResourceGuardian {
    pub fn new(cpu_tick_budget_background: u64) -> Self {
        Self { cpu_tick_budget_background }
    }

    /// Analisa código JS em busca de loops infinitos, timers agressivos ou mineração.
    pub fn audit_script(&self, source: &str) -> ScriptAudit {
        let lower = source.to_ascii_lowercase();
        let mut score: u8 = 0;
        let mut reasons = Vec::new();

        if lower.contains("while(true)") || lower.contains("while (true)") || lower.contains("for(;;)") {
            score = score.saturating_add(60);
            reasons.push("loop infinito detectado");
        }
        if lower.contains("coinhive") || lower.contains("cryptonight") || lower.contains("webminer") {
            score = score.saturating_add(80);
            reasons.push("padrão de criptominação detectado");
        }
        if lower.contains("setinterval(") && (lower.contains(", 0)") || lower.contains(",0)") || lower.contains(", 1)")) {
            score = score.saturating_add(35);
            reasons.push("setInterval agressivo");
        }

        let action = if score >= 60 {
            GuardianAction::Suspend { reason: reasons.join("; ") }
        } else if score >= 30 {
            GuardianAction::Throttle { reason: reasons.join("; ") }
        } else {
            GuardianAction::Allow
        };

        ScriptAudit { risk_score: score.min(100), action }
    }

    /// Avalia se uma aba em segundo plano excedeu o orçamento de CPU.
    pub fn check_background_budget(&self, accumulated_ticks: u64, is_playing_audio: bool) -> GuardianAction {
        if is_playing_audio {
            return GuardianAction::Allow;
        }
        if accumulated_ticks > self.cpu_tick_budget_background {
            GuardianAction::Suspend {
                reason: format!("CPU em segundo plano ({accumulated_ticks}) excedeu orçamento ({})", self.cpu_tick_budget_background),
            }
        } else {
            GuardianAction::Allow
        }
    }
}

/// Sumarizador extrativo 100% local (sem chamadas externas).
pub struct LocalSummarizer;

impl LocalSummarizer {
    /// Seleciona até `max_sentences` frases mais relevantes preservando a ordem original.
    pub fn summarize(text: &str, max_sentences: usize) -> String {
        if max_sentences == 0 {
            return String::new();
        }
        let sentences: Vec<&str> = text
            .split(|c| c == '.' || c == '!' || c == '?')
            .map(str::trim)
            .filter(|s| s.len() >= 15)
            .collect();

        if sentences.len() <= max_sentences {
            return sentences.join(". ");
        }

        let mut freq: BTreeMap<String, usize> = BTreeMap::new();
        for s in &sentences {
            for word in s.split_whitespace() {
                let w = word.trim_matches(|c: char| !c.is_alphanumeric()).to_ascii_lowercase();
                if w.len() >= 4 {
                    *freq.entry(w).or_insert(0) += 1;
                }
            }
        }

        let mut scored: Vec<(usize, usize)> = sentences
            .iter()
            .enumerate()
            .map(|(idx, s)| {
                let mut score: usize = s
                    .split_whitespace()
                    .map(|word| {
                        let w = word.trim_matches(|c: char| !c.is_alphanumeric()).to_ascii_lowercase();
                        freq.get(&w).copied().unwrap_or(0)
                    })
                    .sum();
                if idx == 0 {
                    score += 5;
                }
                (idx, score)
            })
            .collect();

        scored.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let mut selected_indices: Vec<usize> = scored.into_iter().take(max_sentences).map(|(i, _)| i).collect();
        selected_indices.sort();

        selected_indices
            .into_iter()
            .map(|i| sentences[i])
            .collect::<Vec<_>>()
            .join(". ")
    }
}

/// Candidato de link para pré-carregamento seletivo.
#[derive(Debug, Clone, PartialEq)]
pub struct PrefetchCandidate {
    pub url: String,
    pub probability: f32,
}

/// Pré-carregador seletivo que respeita limiar mínimo e limite de itens.
pub struct SelectivePrefetcher {
    pub min_probability: f32,
    pub max_items: usize,
}

impl SelectivePrefetcher {
    pub fn new(min_probability: f32, max_items: usize) -> Self {
        Self { min_probability, max_items }
    }

    pub fn select(&self, candidates: &[PrefetchCandidate]) -> Vec<String> {
        let mut eligible: Vec<&PrefetchCandidate> = candidates
            .iter()
            .filter(|c| c.probability >= self.min_probability && !c.url.trim().is_empty())
            .collect();
        eligible.sort_by(|a, b| b.probability.partial_cmp(&a.probability).unwrap_or(std::cmp::Ordering::Equal));
        eligible.into_iter().take(self.max_items).map(|c| c.url.clone()).collect()
    }
}
