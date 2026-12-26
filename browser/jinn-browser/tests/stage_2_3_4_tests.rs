use jinn_browser::{
    GuardianAction, IndexedDbStore, OriginLocalStorage, SandboxHealth, SandboxPolicy,
    StorageError, TabSandbox, TabTaskContext, TaskExecutionState,
};

#[test]
fn local_storage_enforces_quota_and_suspension() {
    let mut ls = OriginLocalStorage::new("https://jinn-os.dev.br", 16);
    ls.set_item("theme", "dark").unwrap();
    assert_eq!(ls.get_item("theme"), Some("dark"));
    assert!(matches!(
        ls.set_item("overflow", "1234567890"),
        Err(StorageError::QuotaExceeded { .. })
    ));

    ls.suspended = true;
    assert_eq!(
        ls.set_item("a", "b"),
        Err(StorageError::ContextSuspended)
    );
}

#[test]
fn indexed_db_stores_and_enforces_quota() {
    let mut db = IndexedDbStore::new("https://jinn-os.dev.br", "cache", 32);
    db.put("pages", "home", b"<html>ok</html>".to_vec()).unwrap();
    assert_eq!(db.get("pages", "home"), Some(b"<html>ok</html>".as_slice()));
    assert!(matches!(
        db.put("pages", "big", vec![0u8; 40]),
        Err(StorageError::QuotaExceeded { .. })
    ));
    assert!(db.delete("pages", "home"));
    assert_eq!(db.get("pages", "home"), None);
}

#[test]
fn sandbox_isolates_origin_and_suspends_abusive_script() {
    let mut sandbox = TabSandbox::new(1, "https://jinn-os.dev.br", SandboxPolicy::default());
    let mut task = TabTaskContext::new(1);

    assert!(sandbox.allows_origin("https://jinn-os.dev.br"));
    assert!(!sandbox.allows_origin("https://evil.example"));

    let action = sandbox.audit_and_enforce_script("while (true) { spin(); }", &mut task);
    assert!(matches!(action, GuardianAction::Suspend { .. }));
    assert_eq!(task.execution_state, TaskExecutionState::Suspended);
    assert!(matches!(sandbox.health, SandboxHealth::Suspended { .. }));

    sandbox.mark_crashed("render panic", &mut task);
    assert_eq!(task.execution_state, TaskExecutionState::Terminated);
    sandbox.recover(&mut task);
    assert_eq!(sandbox.health, SandboxHealth::Healthy);
    assert_eq!(task.execution_state, TaskExecutionState::Running);
}
