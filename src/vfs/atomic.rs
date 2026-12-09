//! Jinn OS — Escrita Atômica com Checksum CRC32 e Recuperação por Backup (.bak)
//!
//! Garante continuidade de estado contra quedas de energia ou reinicializações forçadas
//! em `/disk/system/` usando o protocolo:
//! `write(.tmp) -> sync -> rename(cur -> .bak) -> rename(.tmp -> cur) -> sync`.
//!
//! Restrições: `#![no_std]`, zero alocação dinâmica, buffers estáticos limitados.

use crate::vfs::{
    close, create_kernel as create, open_kernel as open, read, remove_kernel as remove,
    rename_kernel as rename, stat_kernel as stat, sync_all, write,
    MAX_PATH_LEN, O_CREAT, O_RDONLY, O_TRUNC, O_WRONLY, VfsError, VfsResult,
};

pub const ATOMIC_MAGIC: u32 = 0x4A4E_4154; // "JNAT"
pub const ATOMIC_VERSION: u32 = 1;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct AtomicFileHeader {
    pub magic: u32,
    pub version: u32,
    pub payload_len: u32,
    pub crc32: u32,
}

const _: () = assert!(core::mem::size_of::<AtomicFileHeader>() == 16);

const fn build_crc32_table() -> [u32; 256] {
    let mut table = [0u32; 256];
    let mut i = 0usize;
    while i < 256 {
        let mut crc = i as u32;
        let mut j = 0;
        while j < 8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
            j += 1;
        }
        table[i] = crc;
        i += 1;
    }
    table
}

static CRC32_TABLE: [u32; 256] = build_crc32_table();

/// Calcula CRC32 IEEE 802.3 determinístico sem alocação.
pub fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        let idx = ((crc ^ (b as u32)) & 0xFF) as usize;
        crc = (crc >> 8) ^ CRC32_TABLE[idx];
    }
    !crc
}

fn build_suffixed_path<'a>(
    base: &str,
    suffix: &str,
    buf: &'a mut [u8; MAX_PATH_LEN],
) -> VfsResult<&'a str> {
    let b = base.as_bytes();
    let s = suffix.as_bytes();
    if b.len() + s.len() > MAX_PATH_LEN {
        return Err(VfsError::InvalidPath);
    }
    buf[..b.len()].copy_from_slice(b);
    buf[b.len()..b.len() + s.len()].copy_from_slice(s);
    core::str::from_utf8(&buf[..b.len() + s.len()]).map_err(|_| VfsError::InvalidPath)
}

fn write_exact_at(path: &str, handle: u64, mut offset: u64, data: &[u8]) -> VfsResult<()> {
    let mut written = 0usize;
    while written < data.len() {
        let n = write(path, handle, offset, &data[written..])?;
        if n == 0 {
            return Err(VfsError::IoError);
        }
        written += n;
        offset += n as u64;
    }
    Ok(())
}

fn read_exact_at(path: &str, handle: u64, mut offset: u64, out: &mut [u8]) -> VfsResult<usize> {
    let mut total = 0usize;
    while total < out.len() {
        let n = read(path, handle, offset, &mut out[total..])?;
        if n == 0 {
            break;
        }
        total += n;
        offset += n as u64;
    }
    Ok(total)
}

fn write_framed_file(path: &str, payload: &[u8]) -> VfsResult<()> {
    let _ = remove(path);
    create(path)?;
    let h = open(path, O_WRONLY | O_CREAT | O_TRUNC)?;
    let hdr = AtomicFileHeader {
        magic: ATOMIC_MAGIC,
        version: ATOMIC_VERSION,
        payload_len: payload.len() as u32,
        crc32: crc32(payload),
    };
    // SAFETY: AtomicFileHeader é #[repr(C)] sem padding não inicializado (4x u32 = 16 bytes).
    let hdr_bytes = unsafe {
        core::slice::from_raw_parts(
            (&hdr as *const AtomicFileHeader) as *const u8,
            core::mem::size_of::<AtomicFileHeader>(),
        )
    };
    let res = (|| {
        write_exact_at(path, h, 0, hdr_bytes)?;
        write_exact_at(path, h, hdr_bytes.len() as u64, payload)?;
        Ok(())
    })();
    let _ = close(path, h);
    if res.is_err() {
        let _ = remove(path);
    }
    res
}

/// Escreve `payload` de forma transacional com cabeçalho CRC32:
/// 1. Grava em `<path>.tmp` e executa `sync_all()`
/// 2. Preserva versão anterior em `<path>.bak` (se existir)
/// 3. Renomeia `<path>.tmp` -> `<path>` e executa `sync_all()`
pub fn atomic_write_with_crc32(path: &str, payload: &[u8]) -> VfsResult<()> {
    let mut tmp_buf = [0u8; MAX_PATH_LEN];
    let mut bak_buf = [0u8; MAX_PATH_LEN];
    let tmp_path = build_suffixed_path(path, ".tmp", &mut tmp_buf)?;
    let bak_path = build_suffixed_path(path, ".bak", &mut bak_buf)?;

    write_framed_file(tmp_path, payload)?;
    let _ = sync_all();

    if stat(path).is_ok() {
        let _ = remove(bak_path);
        let _ = rename(path, bak_path);
    }

    if let Err(e) = rename(tmp_path, path) {
        let _ = remove(tmp_path);
        return Err(e);
    }
    let _ = sync_all();
    Ok(())
}

/// Lê e valida `<path>`. Retorna:
/// - `Ok(len)` se cabeçalho + CRC32 são íntegros;
/// - `Err(true)` se o arquivo existe mas está corrompido (magic/versão/tamanho/CRC32 inválidos);
/// - `Err(false)` se não existe ou falhou I/O.
fn read_and_verify(path: &str, out_buf: &mut [u8]) -> Result<usize, bool> {
    let st = match stat(path) {
        Ok(s) => s,
        Err(_) => return Err(false),
    };
    let hdr_size = core::mem::size_of::<AtomicFileHeader>();
    if (st.size as usize) < hdr_size {
        return Err(true);
    }
    let h = match open(path, O_RDONLY) {
        Ok(fd) => fd,
        Err(_) => return Err(false),
    };

    let mut hdr_bytes = [0u8; 16];
    let got_hdr = read_exact_at(path, h, 0, &mut hdr_bytes).unwrap_or(0);
    if got_hdr != hdr_size {
        let _ = close(path, h);
        return Err(true);
    }

    // SAFETY: hdr_bytes tem exatamente 16 bytes alinhados via read_unaligned.
    let hdr = unsafe { core::ptr::read_unaligned(hdr_bytes.as_ptr() as *const AtomicFileHeader) };
    if hdr.magic != ATOMIC_MAGIC || hdr.version != ATOMIC_VERSION {
        let _ = close(path, h);
        return Err(true);
    }
    let plen = hdr.payload_len as usize;
    if plen > out_buf.len() || (st.size as usize) < hdr_size + plen {
        let _ = close(path, h);
        return Err(true);
    }

    let got_payload = read_exact_at(path, h, hdr_size as u64, &mut out_buf[..plen]).unwrap_or(0);
    let _ = close(path, h);
    if got_payload != plen {
        return Err(true);
    }
    if crc32(&out_buf[..plen]) != hdr.crc32 {
        return Err(true);
    }
    Ok(plen)
}

/// Lê `<path>` verificando CRC32. Se estiver corrompido, descarta `<path>`,
/// tenta restaurar `<path>.bak` íntegro e registra `[VFS-RECOVERY]` no serial
/// sem interromper o boot.
pub fn atomic_read_with_recovery(path: &str, out_buf: &mut [u8]) -> VfsResult<usize> {
    match read_and_verify(path, out_buf) {
        Ok(n) => return Ok(n),
        Err(corrupted) => {
            if corrupted {
                let _ = remove(path);
                crate::serial_write(b"[VFS-RECOVERY] Corrupted state file discarded (invalid CRC32/header): ");
                crate::serial_write(path.as_bytes());
                crate::serial_write(b"\n");
            }

            let mut bak_buf = [0u8; MAX_PATH_LEN];
            let bak_path = build_suffixed_path(path, ".bak", &mut bak_buf)?;
            match read_and_verify(bak_path, out_buf) {
                Ok(n) => {
                    let _ = write_framed_file(path, &out_buf[..n]);
                    let _ = sync_all();
                    crate::serial_write(b"[VFS-RECOVERY] Restored from valid .bak: ");
                    crate::serial_write(path.as_bytes());
                    crate::serial_write(b"\n");
                    Ok(n)
                }
                Err(_) => {
                    if corrupted {
                        crate::serial_write(b"[VFS-RECOVERY] No valid .bak; continuing clean boot: ");
                        crate::serial_write(path.as_bytes());
                        crate::serial_write(b"\n");
                    }
                    Err(VfsError::NotFound)
                }
            }
        }
    }
}
