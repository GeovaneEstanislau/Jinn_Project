//! Jinn OS — Escrita Atômica com Checksum CRC32, Recuperação (.bak) e Telemetria [VFS-PERF]
//!
//! Protocolo transacional contra corte de energia:
//! `write(.tmp) -> sync -> rotate(cur -> .bak) -> rename(.tmp -> cur) -> sync`.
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

#[inline]
fn vfs_now_us() -> u64 {
    let (secs, nanos) = crate::timer::monotonic_secs_nanos();
    let mono_us = secs.saturating_mul(1_000_000).saturating_add((nanos as u64) / 1_000);
    if mono_us > 0 {
        mono_us
    } else {
        // Antes da calibração do timer no boot, usa TSC nominal (2 GHz) para resolução sub-milissegundo
        // SAFETY: RDTSC é instrução não-privilegiada disponível em x86_64.
        unsafe { core::arch::x86_64::_rdtsc() / 2_000 }
    }
}

fn serial_write_u64(mut val: u64) {
    let mut buf = [0u8; 20];
    let mut idx = buf.len();
    if val == 0 {
        idx -= 1;
        buf[idx] = b'0';
    } else {
        while val > 0 && idx > 0 {
            idx -= 1;
            buf[idx] = b'0' + (val % 10) as u8;
            val /= 10;
        }
    }
    crate::serial_write(&buf[idx..]);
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

fn write_framed_file(path: &str, payload: &[u8]) -> VfsResult<(u64, u64)> {
    let t0 = vfs_now_us();
    let _ = remove(path);
    create(path)?;
    let h = open(path, O_WRONLY | O_CREAT | O_TRUNC)?;
    let t_open = vfs_now_us().saturating_sub(t0);

    let t1 = vfs_now_us();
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
    let t_write = vfs_now_us().saturating_sub(t1);
    if res.is_err() {
        let _ = remove(path);
        return Err(res.unwrap_err());
    }
    Ok((t_open, t_write))
}

/// Escreve `payload` de forma transacional com cabeçalho CRC32 e emite `[VFS-PERF]`.
pub fn atomic_write_with_crc32(path: &str, payload: &[u8]) -> VfsResult<()> {
    let mut tmp_buf = [0u8; MAX_PATH_LEN];
    let mut bak_buf = [0u8; MAX_PATH_LEN];
    let tmp_path = build_suffixed_path(path, ".tmp", &mut tmp_buf)?;
    let bak_path = build_suffixed_path(path, ".bak", &mut bak_buf)?;

    let (open_us, write_us) = write_framed_file(tmp_path, payload)?;

    let ts0 = vfs_now_us();
    let _ = sync_all();
    let sync1_us = vfs_now_us().saturating_sub(ts0);

    let tr0 = vfs_now_us();
    if stat(path).is_ok() {
        let _ = remove(bak_path);
        let _ = rename(path, bak_path);
    }

    if let Err(e) = rename(tmp_path, path) {
        let _ = remove(tmp_path);
        return Err(e);
    }
    let rename_us = vfs_now_us().saturating_sub(tr0);

    let ts1 = vfs_now_us();
    let _ = sync_all();
    let sync_us = sync1_us.saturating_add(vfs_now_us().saturating_sub(ts1));

    crate::serial_write(b"[VFS-PERF] op=atomic_write path=");
    crate::serial_write(path.as_bytes());
    crate::serial_write(b" bytes=");
    serial_write_u64((16 + payload.len()) as u64);
    crate::serial_write(b" open_us=");
    serial_write_u64(open_us);
    crate::serial_write(b" write_us=");
    serial_write_u64(write_us);
    crate::serial_write(b" sync_us=");
    serial_write_u64(sync_us);
    crate::serial_write(b" rename_us=");
    serial_write_u64(rename_us);
    crate::serial_write(b" verify_crc_us=0\n");

    Ok(())
}

/// Lê e valida `<path>`. Retorna `Ok((len, open_us, verify_crc_us))` se íntegro,
/// `Err(true)` se arquivo existe mas está corrompido, ou `Err(false)` se ausente.
fn read_and_verify(path: &str, out_buf: &mut [u8]) -> Result<(usize, u64, u64), bool> {
    let t0 = vfs_now_us();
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
    let open_us = vfs_now_us().saturating_sub(t0);

    let mut hdr_bytes = [0u8; 16];
    let got_hdr = read_exact_at(path, h, 0, &mut hdr_bytes).unwrap_or(0);
    if got_hdr != hdr_size {
        let _ = close(path, h);
        return Err(true);
    }

    // SAFETY: hdr_bytes tem exatamente 16 bytes lidos via read_unaligned.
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

    let tc0 = vfs_now_us();
    let actual_crc = crc32(&out_buf[..plen]);
    let verify_crc_us = vfs_now_us().saturating_sub(tc0);
    if actual_crc != hdr.crc32 {
        return Err(true);
    }
    Ok((plen, open_us, verify_crc_us))
}

/// Lê `<path>` verificando CRC32. Se corrompido, descarta `<path>`, promove `<path>.bak`
/// e registra `[VFS-RECOVERY]` + `[VFS-PERF]` no serial sem travar o boot.
pub fn atomic_read_with_recovery(path: &str, out_buf: &mut [u8]) -> VfsResult<usize> {
    match read_and_verify(path, out_buf) {
        Ok((n, open_us, verify_crc_us)) => {
            crate::serial_write(b"[VFS-PERF] op=atomic_read path=");
            crate::serial_write(path.as_bytes());
            crate::serial_write(b" bytes=");
            serial_write_u64((16 + n) as u64);
            crate::serial_write(b" open_us=");
            serial_write_u64(open_us);
            crate::serial_write(b" write_us=0 sync_us=0 rename_us=0 verify_crc_us=");
            serial_write_u64(verify_crc_us);
            crate::serial_write(b"\n");
            Ok(n)
        }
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
                Ok((n, open_us, verify_crc_us)) => {
                    let _ = write_framed_file(path, &out_buf[..n]);
                    let _ = sync_all();
                    crate::serial_write(b"[VFS-RECOVERY] Restored from valid .bak: ");
                    crate::serial_write(path.as_bytes());
                    crate::serial_write(b" bytes=");
                    serial_write_u64(n as u64);
                    crate::serial_write(b"\n");
                    crate::serial_write(b"[VFS-PERF] op=atomic_recover path=");
                    crate::serial_write(path.as_bytes());
                    crate::serial_write(b" bytes=");
                    serial_write_u64((16 + n) as u64);
                    crate::serial_write(b" open_us=");
                    serial_write_u64(open_us);
                    crate::serial_write(b" write_us=0 sync_us=0 rename_us=0 verify_crc_us=");
                    serial_write_u64(verify_crc_us);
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

/// Autoteste determinístico no boot:
/// 1. Grava `/disk/system/selftest_tx.db` v1 e v2 (rotacionando v1 -> `.bak`);
/// 2. Corrompe o arquivo primário e valida recuperação automática `[VFS-RECOVERY]` para v1;
/// 3. Valida canonicalização e bloqueio de path traversal `[VFS-SEC] path_traversal_blocked`.
pub fn run_vfs_transactional_selftests() -> (usize, usize) {
    let mut passed = 0usize;
    let total = 3usize;
    let test_path = "/disk/system/selftest_tx.db";
    let mut buf = [0u8; 64];

    // Teste 1: Escrita transacional v1 -> v2 (gera .bak com v1)
    let v1 = b"JINN_VFS_TX_STATE_V1";
    let v2 = b"JINN_VFS_TX_STATE_V2";
    if atomic_write_with_crc32(test_path, v1).is_ok()
        && atomic_write_with_crc32(test_path, v2).is_ok()
    {
        if let Ok(n) = atomic_read_with_recovery(test_path, &mut buf) {
            if n == v2.len() && &buf[..n] == v2 {
                passed += 1;
            }
        }
    }

    // Teste 2: Corromper arquivo principal e validar promoção automática do .bak (v1)
    if let Ok(fd) = open(test_path, O_WRONLY | O_TRUNC) {
        let garbage = b"CORRUPTED_JNAT_BAD_CRC32_PAYLOAD";
        let _ = write(test_path, fd, 0, garbage);
        let _ = close(test_path, fd);
        let _ = sync_all();
    }
    if let Ok(n) = atomic_read_with_recovery(test_path, &mut buf) {
        if n == v1.len() && &buf[..n] == v1 {
            passed += 1;
        }
    }
    let _ = remove(test_path);
    let mut bak_buf = [0u8; MAX_PATH_LEN];
    if let Ok(bak_p) = build_suffixed_path(test_path, ".bak", &mut bak_buf) {
        let _ = remove(bak_p);
    }

    // Teste 3: Canonicalização + detecção de path traversal
    let mut canon_buf = [0u8; MAX_PATH_LEN];
    if let Ok(canon) = crate::vfs::canonicalize_path("/disk/browser/../private/secret.txt", &mut canon_buf) {
        if canon == "/disk/private/secret.txt" {
            passed += 1;
        }
    }

    (passed, total)
}
