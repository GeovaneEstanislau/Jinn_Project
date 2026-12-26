//! Armazenamento Offline por Origem — Etapa 4 (`docs/JINN_BROWSER_SPECIFICATION.md`)
//!
//! Implementa `LocalStorage` e um `IndexedDbStore` mínimo em memória com:
//! - Isolamento estrito por origem (`scheme://host[:port]`).
//! - Cota rígida de bytes por origem (evita crescimento ilimitado em abas).
//! - Suspensão de escrita quando a aba está inativa (`suspended = true`).

use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StorageError {
    QuotaExceeded { used: usize, requested: usize, limit: usize },
    ContextSuspended,
    InvalidKey,
}

/// Armazenamento chave-valor (`localStorage`) isolado por origem com cota rígida.
#[derive(Debug, Clone)]
pub struct OriginLocalStorage {
    pub origin: String,
    pub quota_bytes: usize,
    pub suspended: bool,
    entries: BTreeMap<String, String>,
}

impl OriginLocalStorage {
    pub fn new(origin: impl Into<String>, quota_bytes: usize) -> Self {
        Self {
            origin: origin.into(),
            quota_bytes,
            suspended: false,
            entries: BTreeMap::new(),
        }
    }

    pub fn used_bytes(&self) -> usize {
        self.entries.iter().map(|(k, v)| k.len() + v.len()).sum()
    }

    pub fn set_item(&mut self, key: impl Into<String>, value: impl Into<String>) -> Result<(), StorageError> {
        if self.suspended {
            return Err(StorageError::ContextSuspended);
        }
        let key = key.into();
        if key.is_empty() {
            return Err(StorageError::InvalidKey);
        }
        let value = value.into();
        let current = self.used_bytes();
        let replaced = self
            .entries
            .get(&key)
            .map(|old| key.len() + old.len())
            .unwrap_or(0);
        let next = current - replaced + key.len() + value.len();
        if next > self.quota_bytes {
            return Err(StorageError::QuotaExceeded {
                used: current,
                requested: key.len() + value.len(),
                limit: self.quota_bytes,
            });
        }
        self.entries.insert(key, value);
        Ok(())
    }

    pub fn get_item(&self, key: &str) -> Option<&str> {
        self.entries.get(key).map(String::as_str)
    }

    pub fn remove_item(&mut self, key: &str) -> Option<String> {
        if self.suspended {
            return None;
        }
        self.entries.remove(key)
    }

    pub fn clear(&mut self) {
        self.entries.clear();
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

/// ObjectStore mínimo inspirado no IndexedDB, isolado por banco/origem.
#[derive(Debug, Clone)]
pub struct IndexedDbStore {
    pub origin: String,
    pub db_name: String,
    pub quota_bytes: usize,
    pub suspended: bool,
    stores: BTreeMap<String, BTreeMap<String, Vec<u8>>>,
}

impl IndexedDbStore {
    pub fn new(origin: impl Into<String>, db_name: impl Into<String>, quota_bytes: usize) -> Self {
        Self {
            origin: origin.into(),
            db_name: db_name.into(),
            quota_bytes,
            suspended: false,
            stores: BTreeMap::new(),
        }
    }

    pub fn used_bytes(&self) -> usize {
        self.stores
            .values()
            .flat_map(|m| m.iter())
            .map(|(k, v)| k.len() + v.len())
            .sum()
    }

    pub fn put(&mut self, store: &str, key: impl Into<String>, payload: Vec<u8>) -> Result<(), StorageError> {
        if self.suspended {
            return Err(StorageError::ContextSuspended);
        }
        let key = key.into();
        if store.is_empty() || key.is_empty() {
            return Err(StorageError::InvalidKey);
        }
        let current = self.used_bytes();
        let replaced = self
            .stores
            .get(store)
            .and_then(|s| s.get(&key))
            .map(|old| key.len() + old.len())
            .unwrap_or(0);
        let next = current - replaced + key.len() + payload.len();
        if next > self.quota_bytes {
            return Err(StorageError::QuotaExceeded {
                used: current,
                requested: key.len() + payload.len(),
                limit: self.quota_bytes,
            });
        }
        self.stores
            .entry(store.to_string())
            .or_default()
            .insert(key, payload);
        Ok(())
    }

    pub fn get(&self, store: &str, key: &str) -> Option<&[u8]> {
        self.stores.get(store)?.get(key).map(Vec::as_slice)
    }

    pub fn delete(&mut self, store: &str, key: &str) -> bool {
        if self.suspended {
            return false;
        }
        self.stores
            .get_mut(store)
            .map(|s| s.remove(key).is_some())
            .unwrap_or(false)
    }
}
