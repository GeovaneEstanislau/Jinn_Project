//! Jinn OS — Índice Estático do Espaço Público (`/disk/system/vfs_index.db`)
//!
//! Mantém até 256 entradas alinhadas a 64 bytes em `.bss` para exposição rápida
//! na rota `jinn://files` e seletor `<input type="file">` do Jinn Browser,
//! indexando apenas `/disk/public/` com yield cooperativo quando há I/O interativo.

use crate::memory::IrqSafeSpinLock;
use crate::vfs::{atomic, readdir, NodeType};

pub const MAX_VFS_INDEX_ENTRIES: usize = 256;
pub const VFS_INDEX_DB_PATH: &str = "/disk/system/vfs_index.db";
pub const VFS_INDEX_PATH_CAP: usize = 48;

pub const VFS_CAT_PUBLIC_ROOT: u8 = 0;
pub const VFS_CAT_MIDIA: u8 = 1;
pub const VFS_CAT_DOCUMENTOS: u8 = 2;
pub const VFS_CAT_IA_STAGING: u8 = 3;
pub const VFS_CAT_DOWNLOADS: u8 = 4;

#[repr(C, align(64))]
#[derive(Clone, Copy)]
pub struct VfsIndexEntry {
    pub path: [u8; VFS_INDEX_PATH_CAP],
    pub size: u64,
    pub path_len: u8,
    pub node_type: u8,
    pub category: u8,
    pub flags: u8,
    pub crc32: u32,
}

const _: () = assert!(core::mem::size_of::<VfsIndexEntry>() == 64);

impl VfsIndexEntry {
    pub const fn empty() -> Self {
        Self {
            path: [0u8; VFS_INDEX_PATH_CAP],
            size: 0,
            path_len: 0,
            node_type: 0,
            category: 0,
            flags: 0,
            crc32: 0,
        }
    }
}

struct VfsIndexState {
    entries: [VfsIndexEntry; MAX_VFS_INDEX_ENTRIES],
    count: usize,
    raw_io_buf: [u8; MAX_VFS_INDEX_ENTRIES * 64],
}

impl VfsIndexState {
    const fn new() -> Self {
        Self {
            entries: [VfsIndexEntry::empty(); MAX_VFS_INDEX_ENTRIES],
            count: 0,
            raw_io_buf: [0u8; MAX_VFS_INDEX_ENTRIES * 64],
        }
    }
}

static VFS_INDEX: IrqSafeSpinLock<VfsIndexState> = IrqSafeSpinLock::new(VfsIndexState::new());
static SCAN_ENTRIES_SCRATCH: IrqSafeSpinLock<[VfsIndexEntry; MAX_VFS_INDEX_ENTRIES]> =
    IrqSafeSpinLock::new([VfsIndexEntry::empty(); MAX_VFS_INDEX_ENTRIES]);
static PERSIST_IO_SCRATCH: IrqSafeSpinLock<[u8; MAX_VFS_INDEX_ENTRIES * 64]> =
    IrqSafeSpinLock::new([0u8; MAX_VFS_INDEX_ENTRIES * 64]);

fn push_entry(
    entries: &mut [VfsIndexEntry; MAX_VFS_INDEX_ENTRIES],
    count: &mut usize,
    dir_prefix: &str,
    name: &str,
    size: u64,
    node_type: NodeType,
    category: u8,
) {
    if *count >= MAX_VFS_INDEX_ENTRIES {
        return;
    }
    if name == "." || name == ".." || name.is_empty() {
        return;
    }
    let mut entry = VfsIndexEntry::empty();
    let mut pos = 0usize;
    for &b in dir_prefix.as_bytes() {
        if pos >= VFS_INDEX_PATH_CAP {
            break;
        }
        entry.path[pos] = b;
        pos += 1;
    }
    if pos < VFS_INDEX_PATH_CAP && !dir_prefix.ends_with('/') {
        entry.path[pos] = b'/';
        pos += 1;
    }
    for &b in name.as_bytes() {
        if pos >= VFS_INDEX_PATH_CAP {
            break;
        }
        entry.path[pos] = b;
        pos += 1;
    }
    entry.path_len = pos as u8;
    entry.size = size;
    entry.node_type = match node_type {
        NodeType::File => 1,
        NodeType::Directory => 2,
        _ => 0,
    };
    entry.category = category;
    entry.flags = 1;
    entry.crc32 = atomic::crc32(&entry.path[..pos]);
    entries[*count] = entry;
    *count += 1;
}

/// Reindexa `/disk/public/` (e subpastas `midia`, `documentos`, `ia_staging`, `downloads`)
/// em modo `IO_PRIO_BACKGROUND`, cedendo sempre que houver I/O interativo pendente.
pub fn rebuild_public_index() -> usize {
    let mut local_entries = SCAN_ENTRIES_SCRATCH.lock();
    for e in local_entries.iter_mut() {
        *e = VfsIndexEntry::empty();
    }
    let mut local_count = 0usize;

    let dirs: [(&str, u8); 5] = [
        ("/disk/public", VFS_CAT_PUBLIC_ROOT),
        ("/disk/public/midia", VFS_CAT_MIDIA),
        ("/disk/public/documentos", VFS_CAT_DOCUMENTOS),
        ("/disk/public/ia_staging", VFS_CAT_IA_STAGING),
        ("/disk/public/downloads", VFS_CAT_DOWNLOADS),
    ];

    for &(dir_path, cat) in &dirs {
        crate::vfs::io_yield_if_interactive();
        let start_idx = local_count;
        let _ = readdir(dir_path, |name, node_type| {
            crate::vfs::io_yield_if_interactive();
            // Ignora subdiretórios-raiz quando listando /disk/public para evitar duplicidade
            if dir_path == "/disk/public" && node_type == NodeType::Directory {
                return;
            }
            if node_type == NodeType::File {
                push_entry(
                    &mut local_entries,
                    &mut local_count,
                    dir_path,
                    name,
                    0,
                    node_type,
                    cat,
                );
            }
        });
        // Atualiza tamanho fora do lock MOUNTS para evitar deadlock recursivo
        for idx in start_idx..local_count {
            crate::vfs::io_yield_if_interactive();
            let plen = local_entries[idx].path_len as usize;
            if let Ok(p) = core::str::from_utf8(&local_entries[idx].path[..plen]) {
                if let Ok(st) = crate::vfs::stat(p) {
                    local_entries[idx].size = st.size;
                }
            }
        }
    }

    let payload_len;
    {
        let mut st = VFS_INDEX.lock();
        st.entries[..local_count].copy_from_slice(&local_entries[..local_count]);
        for i in local_count..MAX_VFS_INDEX_ENTRIES {
            st.entries[i] = VfsIndexEntry::empty();
        }
        st.count = local_count;
        payload_len = local_count * 64;
        // SAFETY: VfsIndexEntry é #[repr(C, align(64))] com exatamente 64 bytes sem padding indeterminado.
        let src = unsafe {
            core::slice::from_raw_parts(
                st.entries.as_ptr() as *const u8,
                payload_len,
            )
        };
        st.raw_io_buf[..payload_len].copy_from_slice(src);
    }
    drop(local_entries);

    // Persiste atomicamente em /disk/system/vfs_index.db fora do lock do índice
    let mut persist_buf = PERSIST_IO_SCRATCH.lock();
    {
        let st = VFS_INDEX.lock();
        persist_buf[..payload_len].copy_from_slice(&st.raw_io_buf[..payload_len]);
    }
    let _ = atomic::atomic_write_with_crc32(VFS_INDEX_DB_PATH, &persist_buf[..payload_len]);

    crate::serial_write(b"[VFS-INDEX] Indexed public entries into /disk/system/vfs_index.db\n");
    local_count
}

/// Carrega e valida `/disk/system/vfs_index.db` no boot (com recuperação `.bak` se corrompido).
pub fn init_or_recover_at_boot() -> usize {
    let mut loaded_len = 0usize;
    let mut ok = false;
    {
        let mut temp_buf = PERSIST_IO_SCRATCH.lock();
        if let Ok(n) = atomic::atomic_read_with_recovery(VFS_INDEX_DB_PATH, &mut *temp_buf) {
            if n % 64 == 0 && n <= MAX_VFS_INDEX_ENTRIES * 64 {
                let mut st = VFS_INDEX.lock();
                let count = n / 64;
                // SAFETY: VfsIndexEntry tem 64 bytes; cópia alinhada de n bytes válidos.
                let dst = unsafe {
                    core::slice::from_raw_parts_mut(st.entries.as_mut_ptr() as *mut u8, n)
                };
                dst.copy_from_slice(&temp_buf[..n]);
                st.count = count;
                loaded_len = count;
                ok = true;
            }
        }
        // Verifica integridade de /disk/system/last_session.db no boot (recupera .bak se corrompido)
        let _ = atomic::atomic_read_with_recovery("/disk/system/last_session.db", &mut *temp_buf);
    }
    if ok && loaded_len > 0 {
        crate::serial_write(b"[VFS-INDEX] Loaded cached entries from /disk/system/vfs_index.db\n");
    }
    // Reindexa /disk/public para refletir arquivos novos gravados no disk.img
    rebuild_public_index()
}

/// Copia snapshot paginado das entradas indexadas para exposição em Ring 3.
pub fn snapshot_entries(offset: usize, out: &mut [VfsIndexEntry]) -> (usize, usize) {
    let st = VFS_INDEX.lock();
    let total = st.count;
    if offset >= total || out.is_empty() {
        return (0, total);
    }
    let avail = total - offset;
    let n = core::cmp::min(avail, out.len());
    out[..n].copy_from_slice(&st.entries[offset..offset + n]);
    (n, total)
}
