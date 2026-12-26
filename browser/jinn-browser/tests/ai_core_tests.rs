use jinn_browser::{
    GuardianAction, LocalSummarizer, PrefetchCandidate, ResourceGuardian, SelectivePrefetcher,
};

#[test]
fn guardian_detects_infinite_loop_and_miner() {
    let guardian = ResourceGuardian::new(100);
    let loop_audit = guardian.audit_script("while (true) { work(); }");
    assert!(matches!(loop_audit.action, GuardianAction::Suspend { .. }));

    let miner_audit = guardian.audit_script("var m = new CoinHive.Anonymous('x');");
    assert!(matches!(miner_audit.action, GuardianAction::Suspend { .. }));

    let clean = guardian.audit_script("console.log('hello');");
    assert_eq!(clean.action, GuardianAction::Allow);
}

#[test]
fn guardian_enforces_background_cpu_budget_except_audio() {
    let guardian = ResourceGuardian::new(50);
    assert!(matches!(guardian.check_background_budget(80, false), GuardianAction::Suspend { .. }));
    assert_eq!(guardian.check_background_budget(80, true), GuardianAction::Allow);
}

#[test]
fn local_summarizer_selects_top_sentences_in_order() {
    let text = "O Jinn Browser prioriza eficiencia extrema e zero desperdicio de memoria. \
                Abas inativas em segundo plano tem recursos recolhidos automaticamente. \
                Este detalhe menor nao e central. \
                O Jinn Browser suspende scripts abusivos e reduz CPU para zero por cento.";
    let summary = LocalSummarizer::summarize(text, 2);
    assert!(!summary.is_empty());
    assert!(summary.contains("Jinn Browser"));
}

#[test]
fn selective_prefetcher_filters_and_limits() {
    let prefetcher = SelectivePrefetcher::new(0.6, 2);
    let picked = prefetcher.select(&[
        PrefetchCandidate { url: "https://a.example".into(), probability: 0.9 },
        PrefetchCandidate { url: "https://b.example".into(), probability: 0.4 },
        PrefetchCandidate { url: "https://c.example".into(), probability: 0.75 },
        PrefetchCandidate { url: "https://d.example".into(), probability: 0.8 },
    ]);
    assert_eq!(picked, vec!["https://a.example", "https://d.example"]);
}
