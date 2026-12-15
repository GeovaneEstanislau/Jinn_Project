/// Jinn OS — Driver de Sistema de Arquivos FAT32
///
/// Implementa a leitura de volumes formatados em FAT32 diretamente a partir
/// de discos IDE/ATA ou partições MBR.
///
/// Estrutura do Volume FAT32:
///   [ Boot Sector / BPB ] -> [ Setores Reservados ] -> [ FAT 1 ] -> [ FAT 2 ] -> [ Área de Dados (Clusters) ]

use crate::vfs::{self, FileSystem, NodeType, Stat, VfsError, VfsResult};
use crate::memory::alloc::IrqSafeSpinLock;

pub const FAT32_EOF: u32 = 0x0FFF_FFF8;
const MAX_OPEN_FILES: usize = 32;
pub static FAT32_LOCK: IrqSafeSpinLock<()> = IrqSafeSpinLock::new(());

/// Calcula o checksum de 8 bits do nome curto 8.3 para validação de entradas LFN (RFC VFAT)
#[inline]
pub fn lfn_checksum(short_name: &[u8; 11]) -> u8 {
    let mut sum: u8 = 0;
    for &b in short_name {
        sum = (((sum & 1) << 7) | (sum >> 1)).wrapping_add(b);
    }
    sum
}

// ── Estruturas de Dados do FAT32 ──────────────────────────────────────────────

#[derive(Clone, Copy)]
pub struct FatDirEntry {
    pub name: [u8; 64], // Nome formatado 8.3 ou LFN decodificado
    pub name_len: usize,
    pub raw_83: [u8; 11], // Nome 8.3 raw direto do setor de diretório (11 bytes)
    pub is_dir: bool,
    pub first_cluster: u32,
    pub size: u32,
    pub dir_sector_lba: u32,
    pub dir_entry_offset: usize,
}

impl FatDirEntry {
    pub const fn empty() -> Self {
        Self {
            name: [0; 64],
            name_len: 0,
            raw_83: [b' '; 11],
            is_dir: false,
            first_cluster: 0,
            size: 0,
            dir_sector_lba: 0,
            dir_entry_offset: 0,
        }
    }
}

struct OpenFile {
    entry: FatDirEntry,
    is_active: bool,
}

pub struct Fat32Fs {
    drive: u8,
    partition_lba: u32,
    partition_sectors: u64,
    bytes_per_sector: u16,
    sectors_per_cluster: u8,
    fat_start_lba: u32,
    sectors_per_fat: u32,
    num_fats: u8,
    data_start_lba: u32,
    root_cluster: u32,
    is_mounted: bool,
    open_files: [OpenFile; MAX_OPEN_FILES],
}

impl Fat32Fs {
    pub const fn new() -> Self {
        const EMPTY_FILE: OpenFile = OpenFile {
            entry: FatDirEntry::empty(),
            is_active: false,
        };
        Self {
            drive: 0,
            partition_lba: 0,
            partition_sectors: 0,
            bytes_per_sector: 512,
            sectors_per_cluster: 1,
            fat_start_lba: 0,
            sectors_per_fat: 0,
            num_fats: 2,
            data_start_lba: 0,
            root_cluster: 2,
            is_mounted: false,
            open_files: [EMPTY_FILE; MAX_OPEN_FILES],
        }
    }

    #[inline]
    fn read_sec(&self, lba: u32, buf: &mut [u8; 512]) -> Result<(), &'static str> {
        if self.partition_sectors > 0 && (lba as u64) >= (self.partition_lba as u64 + self.partition_sectors) {
            return Err("Acesso de leitura fora dos limites da particao FAT32");
        }
        crate::vfs::cache::read_block(self.drive, lba as u64, buf)
    }

    #[inline]
    fn write_sec(&self, lba: u32, buf: &[u8; 512]) -> Result<(), &'static str> {
        if self.partition_sectors > 0 && (lba as u64) >= (self.partition_lba as u64 + self.partition_sectors) {
            return Err("Acesso de escrita fora dos limites da particao FAT32 (Bloqueado)");
        }
        crate::vfs::cache::write_block(self.drive, lba as u64, buf)
    }

    /// Inicializa e monta o filesystem lendo o BPB (Boot Sector) da partição.
    pub fn init_from_partition(&mut self, drive: u8, partition_lba: u32, partition_sectors: u64) -> Result<(), &'static str> {
        self.drive = drive;
        self.partition_lba = partition_lba;
        self.partition_sectors = partition_sectors;

        let mut bpb = [0u8; 512];
        self.read_sec(partition_lba, &mut bpb)?;

        // Valida assinatura de boot 0x55AA
        if bpb[510] != 0x55 || bpb[511] != 0xAA {
            return Err("Assinatura 0x55AA invalida no setor de boot FAT32");
        }

        let bytes_per_sector = (bpb[11] as u16) | ((bpb[12] as u16) << 8);
        if bytes_per_sector != 512 {
            return Err("Apenas setores de 512 bytes sao suportados atualmente");
        }

        let sectors_per_cluster = bpb[13];
        if sectors_per_cluster == 0 {
            return Err("Setores por cluster invalido (0)");
        }

        let reserved_sectors = (bpb[14] as u16) | ((bpb[15] as u16) << 8);
        let num_fats = bpb[16];
        if num_fats == 0 {
            return Err("Numero de tabelas FAT invalido (0)");
        }

        let sectors_per_fat32 = (bpb[36] as u32)
            | ((bpb[37] as u32) << 8)
            | ((bpb[38] as u32) << 16)
            | ((bpb[39] as u32) << 24);

        if sectors_per_fat32 == 0 {
            return Err("Setores por FAT32 invalido (0) - volume pode ser FAT12/16");
        }

        let root_cluster = (bpb[44] as u32)
            | ((bpb[45] as u32) << 8)
            | ((bpb[46] as u32) << 16)
            | ((bpb[47] as u32) << 24);

        let fat_start = partition_lba + reserved_sectors as u32;
        let data_start = fat_start + (num_fats as u32 * sectors_per_fat32);

        let total_sectors_32 = (bpb[32] as u32)
            | ((bpb[33] as u32) << 8)
            | ((bpb[34] as u32) << 16)
            | ((bpb[35] as u32) << 24);
        let effective_sectors = if partition_sectors == 0 && total_sectors_32 > 0 {
            total_sectors_32 as u64
        } else {
            partition_sectors
        };

        self.drive = drive;
        self.partition_lba = partition_lba;
        self.partition_sectors = effective_sectors;
        self.bytes_per_sector = bytes_per_sector;
        self.sectors_per_cluster = sectors_per_cluster;
        self.fat_start_lba = fat_start;
        self.sectors_per_fat = sectors_per_fat32;
        self.num_fats = num_fats;
        self.data_start_lba = data_start;
        self.root_cluster = root_cluster;
        self.is_mounted = true;

        Ok(())
    }

    /// Converte um número de cluster para seu endereço físico LBA inicial.
    #[inline]
    fn cluster_to_lba(&self, cluster: u32) -> u32 {
        if cluster < 2 {
            self.data_start_lba
        } else {
            self.data_start_lba + (cluster - 2) * (self.sectors_per_cluster as u32)
        }
    }

    /// Lê a tabela FAT para encontrar o próximo cluster na cadeia.
    /// Retorna `Ok(None)` se for o fim do arquivo (EOF).
    pub fn get_next_cluster(&self, cluster: u32) -> Result<Option<u32>, &'static str> {
        let fat_offset = cluster * 4;
        let fat_sector = self.fat_start_lba + (fat_offset / 512);
        let entry_offset = (fat_offset % 512) as usize;

        let mut sector_buf = [0u8; 512];
        self.read_sec(fat_sector, &mut sector_buf)?;

        let next = (sector_buf[entry_offset] as u32)
            | ((sector_buf[entry_offset + 1] as u32) << 8)
            | ((sector_buf[entry_offset + 2] as u32) << 16)
            | (((sector_buf[entry_offset + 3] & 0x0F) as u32) << 24);

        if next >= FAT32_EOF {
            Ok(None)
        } else {
            Ok(Some(next))
        }
    }

    /// Itera sobre os arquivos e pastas de um diretório cujo cluster inicial é `dir_cluster`.
    pub fn for_each_entry<F>(&self, dir_cluster: u32, mut cb: F) -> Result<(), &'static str>
    where
        F: FnMut(FatDirEntry) -> bool, // Retorna true para continuar, false para parar
    {
        // No padrão FAT32, cluster 0 em subdiretórios aponta para a raiz
        let mut cur_cluster = if dir_cluster == 0 { self.root_cluster } else { dir_cluster };
        let mut sector_buf = [0u8; 512];

        let mut lfn_buf = [0u8; 64];
        let mut lfn_len = 0usize;
        let mut lfn_active = false;
        let mut lfn_chk = 0u8;

        while cur_cluster >= 2 && cur_cluster < FAT32_EOF {
            let start_lba = self.cluster_to_lba(cur_cluster);

            for sec in 0..self.sectors_per_cluster {
                self.read_sec(start_lba + sec as u32, &mut sector_buf)?;

                for entry_idx in 0..(512 / 32) {
                    let offset = entry_idx * 32;
                    let first_byte = sector_buf[offset];

                    if first_byte == 0x00 {
                        // Fim do diretório
                        return Ok(());
                    }
                    if first_byte == 0xE5 {
                        // Entrada excluída
                        lfn_active = false;
                        lfn_len = 0;
                        continue;
                    }

                    let attr = sector_buf[offset + 11];

                    // Processamento de entradas Long File Name (LFN - 0x0F)
                    if attr == 0x0F {
                        let seq = sector_buf[offset];
                        let chk = sector_buf[offset + 13];

                        if (seq & 0x40) != 0 {
                            // Última entrada LFN no arquivo físico (primeira a ser lida na ordem direta)
                            lfn_active = true;
                            lfn_len = 0;
                            lfn_chk = chk;
                            lfn_buf = [0u8; 64];
                        } else if !lfn_active || chk != lfn_chk {
                            lfn_active = false;
                            lfn_len = 0;
                            continue;
                        }

                        let seq_num = (seq & 0x1F) as usize;
                        if seq_num > 0 {
                            let base_char_idx = (seq_num - 1) * 13;
                            let char_offsets = [
                                (1, 11),  // 5 chars
                                (14, 26), // 6 chars
                                (28, 32), // 2 chars
                            ];
                            let mut c_idx = 0;
                            for &(start, end) in &char_offsets {
                                let mut p = start;
                                while p + 1 < end {
                                    let ch = (sector_buf[offset + p] as u16) | ((sector_buf[offset + p + 1] as u16) << 8);
                                    if ch == 0x0000 || ch == 0xFFFF {
                                        break;
                                    }
                                    let target_idx = base_char_idx + c_idx;
                                    if target_idx < 63 {
                                        lfn_buf[target_idx] = if ch < 128 { ch as u8 } else { b'?' };
                                        if target_idx + 1 > lfn_len {
                                            lfn_len = target_idx + 1;
                                        }
                                    }
                                    c_idx += 1;
                                    p += 2;
                                }
                            }
                        }
                        continue;
                    }

                    // Pula Volume ID (0x08)
                    if (attr & 0x08) != 0 {
                        lfn_active = false;
                        lfn_len = 0;
                        continue;
                    }

                    let mut raw_83 = [b' '; 11];
                    raw_83.copy_from_slice(&sector_buf[offset..offset + 11]);

                    let mut name = [0u8; 64];
                    let mut len = 0;

                    if lfn_active && lfn_len > 0 && lfn_chk == lfn_checksum(&raw_83) {
                        name[..lfn_len].copy_from_slice(&lfn_buf[..lfn_len]);
                        len = lfn_len;
                    } else {
                        // Extrai nome 8.3 formatado convencional
                        for i in 0..8 {
                            let c = sector_buf[offset + i];
                            if c != b' ' {
                                name[len] = c.to_ascii_lowercase();
                                len += 1;
                            }
                        }

                        // Extensão (até 3 caracteres)
                        let ext1 = sector_buf[offset + 8];
                        let ext2 = sector_buf[offset + 9];
                        let ext3 = sector_buf[offset + 10];
                        if ext1 != b' ' || ext2 != b' ' || ext3 != b' ' {
                            name[len] = b'.';
                            len += 1;
                            for &c in &[ext1, ext2, ext3] {
                                if c != b' ' {
                                    name[len] = c.to_ascii_lowercase();
                                    len += 1;
                                }
                            }
                        }
                    }

                    lfn_active = false;
                    lfn_len = 0;

                    let is_dir = (attr & 0x10) != 0;

                    let fst_clus_hi = (sector_buf[offset + 20] as u32) | ((sector_buf[offset + 21] as u32) << 8);
                    let fst_clus_lo = (sector_buf[offset + 26] as u32) | ((sector_buf[offset + 27] as u32) << 8);
                    let first_cluster = (fst_clus_hi << 16) | fst_clus_lo;

                    let size = (sector_buf[offset + 28] as u32)
                        | ((sector_buf[offset + 29] as u32) << 8)
                        | ((sector_buf[offset + 30] as u32) << 16)
                        | ((sector_buf[offset + 31] as u32) << 24);

                    let entry = FatDirEntry {
                        name,
                        name_len: len,
                        raw_83,
                        is_dir,
                        first_cluster,
                        size,
                        dir_sector_lba: start_lba + sec as u32,
                        dir_entry_offset: offset,
                    };

                    if !cb(entry) {
                        return Ok(());
                    }
                }
            }

            match self.get_next_cluster(cur_cluster)? {
                Some(next) => cur_cluster = next,
                None => break,
            }
        }

        Ok(())
    }

    /// Procura por um arquivo pelo caminho (ex: `"readme.txt"` ou `"bin/app.elf"`).
    pub fn find_file(&self, path: &str) -> VfsResult<FatDirEntry> {
        let clean_path = path.trim_matches('/');
        if clean_path.is_empty() {
            // Diretório raiz
            let mut root_name = [0u8; 64];
            root_name[0] = b'/';
            return Ok(FatDirEntry {
                name: root_name,
                name_len: 1,
                raw_83: *b"/          ",
                is_dir: true,
                first_cluster: self.root_cluster,
                size: 0,
                dir_sector_lba: 0,
                dir_entry_offset: 0,
            });
        }

        let mut current_cluster = self.root_cluster;
        let segments = clean_path.split('/');

        let mut found_entry: Option<FatDirEntry> = None;

        for seg in segments {
            if seg.is_empty() || seg == "." {
                continue;
            }
            let seg_83 = self.encode_83(seg).ok();
            let mut matched: Option<FatDirEntry> = None;

            let _ = self.for_each_entry(current_cluster, |entry| {
                let name_match = if let Ok(entry_name) = core::str::from_utf8(&entry.name[..entry.name_len]) {
                    entry_name.eq_ignore_ascii_case(seg)
                } else {
                    false
                };
                let raw_match = match seg_83 {
                    Some(s83) => entry.raw_83 == s83,
                    None => false,
                };
                if name_match || raw_match {
                    matched = Some(entry);
                    return false; // Encontrou, interrompe iteração
                }
                true
            });

            match matched {
                Some(entry) => {
                    current_cluster = entry.first_cluster;
                    found_entry = Some(entry);
                }
                None => return Err(VfsError::NotFound),
            }
        }

        found_entry.ok_or(VfsError::NotFound)
    }

    /// Codifica uma string de caminho para o formato FAT 8.3 (11 bytes em caixa alta preenchidos com espaços).
    /// Clampa nomes de base longos para até 8 caracteres e extensões para até 3 caracteres de forma resiliente.
    fn encode_83(&self, name_str: &str) -> Result<[u8; 11], VfsError> {
        let mut res = [b' '; 11];
        let trimmed = name_str.trim();
        if trimmed.is_empty() {
            return Err(VfsError::InvalidPath);
        }

        if trimmed == "." {
            res[0] = b'.';
            return Ok(res);
        }
        if trimmed == ".." {
            res[0] = b'.';
            res[1] = b'.';
            return Ok(res);
        }
        if trimmed.starts_with('.') {
            return Err(VfsError::InvalidPath);
        }

        let (base, ext) = match trimmed.rsplit_once('.') {
            Some((b, e)) => (b, e),
            None => (trimmed, ""),
        };

        if base.is_empty() && ext.is_empty() {
            return Err(VfsError::InvalidPath);
        }

        let mut b_idx = 0;
        for b in base.bytes() {
            if b_idx >= 8 {
                break;
            }
            if b.is_ascii_alphanumeric() || b == b'_' || b == b'-' {
                res[b_idx] = b.to_ascii_uppercase();
                b_idx += 1;
            }
        }
        if b_idx == 0 {
            return Err(VfsError::InvalidPath);
        }

        let mut e_idx = 0;
        for b in ext.bytes() {
            if e_idx >= 3 {
                break;
            }
            if b.is_ascii_alphanumeric() || b == b'_' || b == b'-' {
                res[8 + e_idx] = b.to_ascii_uppercase();
                e_idx += 1;
            }
        }

        Ok(res)
    }

    /// Ajusta o próximo cluster na cadeia da FAT32, espelhando a escrita em todas as tabelas FAT do volume.
    pub fn set_next_cluster(&self, cluster: u32, next: u32) -> Result<(), VfsError> {
        if cluster < 2 {
            return Err(VfsError::IoError);
        }
        let fat_offset = cluster * 4;
        let fat_sector = fat_offset / 512;
        let entry_offset = (fat_offset % 512) as usize;

        if self.sectors_per_fat > 0 && fat_sector >= self.sectors_per_fat {
            return Err(VfsError::NoSpace);
        }

        let mut sector_buf = [0u8; 512];
        let lba0 = self.fat_start_lba + fat_sector;
        if self.read_sec(lba0, &mut sector_buf).is_err() {
            return Err(VfsError::IoError);
        }

        let old_hi = sector_buf[entry_offset + 3] & 0xF0;
        sector_buf[entry_offset] = (next & 0xFF) as u8;
        sector_buf[entry_offset + 1] = ((next >> 8) & 0xFF) as u8;
        sector_buf[entry_offset + 2] = ((next >> 16) & 0xFF) as u8;
        sector_buf[entry_offset + 3] = old_hi | (((next >> 24) & 0x0F) as u8);

        let fats = if self.num_fats == 0 { 1 } else { self.num_fats };
        for fat_idx in 0..fats {
            let lba = self.fat_start_lba + (fat_idx as u32 * self.sectors_per_fat) + fat_sector;
            if self.write_sec(lba, &sector_buf).is_err() {
                return Err(VfsError::IoError);
            }
        }
        Ok(())
    }

    /// Encontra um cluster livre na FAT, marca-o como EOF (0x0FFF_FFFF) e limpa seus setores de dados com zeros.
    fn alloc_cluster(&self) -> Result<u32, VfsError> {
        let mut fat_sector_buf = [0u8; 512];
        // Varre a FAT real do BPB, sem o teto artificial de 512 setores.
        // Cada setor FAT32 mapeia 128 entradas; volumes >256 MiB exigem
        // sectors_per_fat maior que 512 para não retornar NoSpace prematuro.
        let max_sec = self.sectors_per_fat;
        if max_sec == 0 {
            return Err(VfsError::NoSpace);
        }

        let total_data_sectors = self.partition_sectors.saturating_sub(
            (self.data_start_lba.saturating_sub(self.partition_lba)) as u64,
        );
        let max_cluster = if self.sectors_per_cluster > 0 {
            (total_data_sectors / self.sectors_per_cluster as u64) as u32 + 2
        } else {
            0
        };

        for sec in 0..max_sec {
            let fat_sec_lba = self.fat_start_lba + sec;
            if self.read_sec(fat_sec_lba, &mut fat_sector_buf).is_err() {
                return Err(VfsError::IoError);
            }

            for idx in 0..128usize {
                let cluster_num = (sec * 128) + idx as u32;
                if cluster_num < 3 {
                    continue; // 0 e 1 reservados; 2 é a raiz
                }

                if max_cluster > 2 && cluster_num >= max_cluster {
                    return Err(VfsError::NoSpace);
                }

                let data_lba = self.cluster_to_lba(cluster_num);
                if self.partition_sectors > 0 && ((data_lba + self.sectors_per_cluster as u32) as u64) > (self.partition_lba as u64 + self.partition_sectors) {
                    return Err(VfsError::NoSpace);
                }

                let offset = idx * 4;
                let val = (fat_sector_buf[offset] as u32)
                    | ((fat_sector_buf[offset + 1] as u32) << 8)
                    | ((fat_sector_buf[offset + 2] as u32) << 16)
                    | (((fat_sector_buf[offset + 3] & 0x0F) as u32) << 24);

                if val == 0 {
                    // Cluster livre encontrado! Marca como EOF (0x0FFF_FFFF) preservando bits altos
                    let old_hi = fat_sector_buf[offset + 3] & 0xF0;
                    fat_sector_buf[offset] = 0xFF;
                    fat_sector_buf[offset + 1] = 0xFF;
                    fat_sector_buf[offset + 2] = 0xFF;
                    fat_sector_buf[offset + 3] = old_hi | 0x0F;

                    let fats = if self.num_fats == 0 { 1 } else { self.num_fats };
                    for fat_idx in 0..fats {
                        let mirror_sec = self.fat_start_lba + (fat_idx as u32 * self.sectors_per_fat) + sec;
                        if self.write_sec(mirror_sec, &fat_sector_buf).is_err() {
                            return Err(VfsError::IoError);
                        }
                    }

                    // Zera os setores de dados do cluster alocado
                    let zero_buf = [0u8; 512];
                    for s in 0..self.sectors_per_cluster {
                        let _ = self.write_sec(data_lba + s as u32, &zero_buf);
                    }

                    return Ok(cluster_num);
                }
            }
        }

        Err(VfsError::NoSpace)
    }

    /// Libera toda a cadeia de clusters na FAT marcando-os como 0x0000_0000 (com espelhamento em todas as FATs)
    fn free_cluster_chain(&self, start_cluster: u32) -> Result<(), VfsError> {
        let mut cur = start_cluster;
        let mut sector_buf = [0u8; 512];
        let mut steps = 0usize;
        let max_steps = if self.sectors_per_fat > 0 { self.sectors_per_fat as usize * 128 } else { 65536 };

        while cur >= 2 && cur < FAT32_EOF {
            steps += 1;
            if steps > max_steps {
                break;
            }

            let fat_offset = cur * 4;
            let fat_sector = fat_offset / 512;
            let entry_offset = (fat_offset % 512) as usize;

            let lba0 = self.fat_start_lba + fat_sector;
            if self.read_sec(lba0, &mut sector_buf).is_err() {
                return Err(VfsError::IoError);
            }

            let next = (sector_buf[entry_offset] as u32)
                | ((sector_buf[entry_offset + 1] as u32) << 8)
                | ((sector_buf[entry_offset + 2] as u32) << 16)
                | (((sector_buf[entry_offset + 3] & 0x0F) as u32) << 24);

            // Zera o cluster atual na FAT preservando os 4 bits reservados
            let old_hi = sector_buf[entry_offset + 3] & 0xF0;
            sector_buf[entry_offset] = 0x00;
            sector_buf[entry_offset + 1] = 0x00;
            sector_buf[entry_offset + 2] = 0x00;
            sector_buf[entry_offset + 3] = old_hi;

            let fats = if self.num_fats == 0 { 1 } else { self.num_fats };
            for fat_idx in 0..fats {
                let mirror_sec = self.fat_start_lba + (fat_idx as u32 * self.sectors_per_fat) + fat_sector;
                if self.write_sec(mirror_sec, &sector_buf).is_err() {
                    return Err(VfsError::IoError);
                }
            }

            cur = next;
        }

        Ok(())
    }

    /// Atualiza diretamente os metadados (primeiro cluster e tamanho) da entrada de diretório no disco
    pub fn update_entry_metadata(&self, dir_sec_lba: u32, dir_offset: usize, first_cluster: u32, new_size: u32) -> Result<(), VfsError> {
        if dir_sec_lba == 0 {
            return Ok(()); // Diretório raiz ou arquivo virtual sem setor de diretório fixo
        }
        let mut dir_buf = [0u8; 512];
        if self.read_sec(dir_sec_lba, &mut dir_buf).is_err() {
            return Err(VfsError::IoError);
        }

        // High cluster
        let clus_hi = ((first_cluster >> 16) & 0xFFFF) as u16;
        dir_buf[dir_offset + 20] = (clus_hi & 0xFF) as u8;
        dir_buf[dir_offset + 21] = ((clus_hi >> 8) & 0xFF) as u8;

        // Low cluster
        let clus_lo = (first_cluster & 0xFFFF) as u16;
        dir_buf[dir_offset + 26] = (clus_lo & 0xFF) as u8;
        dir_buf[dir_offset + 27] = ((clus_lo >> 8) & 0xFF) as u8;

        // Tamanho em bytes
        dir_buf[dir_offset + 28] = (new_size & 0xFF) as u8;
        dir_buf[dir_offset + 29] = ((new_size >> 8) & 0xFF) as u8;
        dir_buf[dir_offset + 30] = ((new_size >> 16) & 0xFF) as u8;
        dir_buf[dir_offset + 31] = ((new_size >> 24) & 0xFF) as u8;

        if self.write_sec(dir_sec_lba, &dir_buf).is_err() {
            return Err(VfsError::IoError);
        }
        Ok(())
    }

    /// Atualiza o tamanho do arquivo na entrada de diretório no disco (busca por cluster)
    /// Resolve o caminho para o cluster do diretÃ³rio pai e o nome final do arquivo/pasta (leaf name).
    pub fn resolve_parent_and_leaf<'a>(&self, path: &'a str) -> VfsResult<(u32, &'a str)> {
        let clean = path.trim_matches('/');
        if clean.is_empty() {
            return Err(VfsError::InvalidPath);
        }

        if let Some(last_slash) = clean.rfind('/') {
            let parent_path = &clean[..last_slash];
            let leaf_name = &clean[last_slash + 1..];
            if leaf_name.is_empty() {
                return Err(VfsError::InvalidPath);
            }
            let parent_entry = self.find_file(parent_path)?;
            if !parent_entry.is_dir {
                return Err(VfsError::NotADirectory);
            }
            Ok((parent_entry.first_cluster, leaf_name))
        } else {
            Ok((self.root_cluster, clean))
        }
    }

    /// Encontra `num_slots` de diretório de 32 bytes contíguos livres (0x00 ou 0xE5) na cadeia de clusters do diretório pai.
    /// Se todos os clusters existentes estiverem cheios, aloca um novo cluster na FAT, encadeia-o e retorna o primeiro slot.
    pub fn find_free_dir_slots(&self, parent_cluster: u32, num_slots: usize) -> VfsResult<(u32, usize)> {
        let normalized_parent = if parent_cluster == 0 { self.root_cluster } else { parent_cluster };
        let mut cur_cluster = normalized_parent;
        let mut last_cluster = normalized_parent;
        let mut dir_buf = [0u8; 512];
        let slots_to_find = num_slots.max(1);

        while cur_cluster >= 2 && cur_cluster < FAT32_EOF {
            last_cluster = cur_cluster;
            let start_lba = self.cluster_to_lba(cur_cluster);

            for sec in 0..self.sectors_per_cluster {
                let sec_lba = start_lba + sec as u32;
                if self.read_sec(sec_lba, &mut dir_buf).is_err() {
                    return Err(VfsError::IoError);
                }

                let entries_per_sec = 512 / 32;
                if slots_to_find <= entries_per_sec {
                    for entry_idx in 0..=(entries_per_sec - slots_to_find) {
                        let mut all_free = true;
                        for k in 0..slots_to_find {
                            let off = (entry_idx + k) * 32;
                            let first = dir_buf[off];
                            if first != 0x00 && first != 0xE5 {
                                all_free = false;
                                break;
                            }
                        }
                        if all_free {
                            return Ok((sec_lba, entry_idx * 32));
                        }
                    }
                }
            }

            match self.get_next_cluster(cur_cluster).map_err(|_| VfsError::IoError)? {
                Some(next) => cur_cluster = next,
                None => break,
            }
        }

        // Todos os clusters do diretório estão cheios: expande a cadeia de clusters
        let new_cluster = self.alloc_cluster()?;
        self.set_next_cluster(last_cluster, new_cluster)?;

        let new_lba = self.cluster_to_lba(new_cluster);
        let zero_buf = [0u8; 512];
        for sec in 0..self.sectors_per_cluster {
            let _ = self.write_sec(new_lba + sec as u32, &zero_buf);
        }
        Ok((new_lba, 0))
    }

    /// Encontra um slot de diretório individual livre
    pub fn find_free_dir_slot(&self, parent_cluster: u32) -> VfsResult<(u32, usize)> {
        self.find_free_dir_slots(parent_cluster, 1)
    }
    pub fn update_entry_size(&self, first_cluster: u32, new_size: u32) -> Result<(), VfsError> {
        let root_lba = self.cluster_to_lba(self.root_cluster);
        let mut dir_buf = [0u8; 512];

        for sec in 0..self.sectors_per_cluster {
            let sec_lba = root_lba + sec as u32;
            if self.read_sec(sec_lba, &mut dir_buf).is_err() {
                return Err(VfsError::IoError);
            }

            for entry_idx in 0..(512 / 32) {
                let offset = entry_idx * 32;
                let first = dir_buf[offset];
                if first == 0x00 { return Ok(()); }
                if first == 0xE5 { continue; }

                let fst_hi = (dir_buf[offset + 20] as u32) | ((dir_buf[offset + 21] as u32) << 8);
                let fst_lo = (dir_buf[offset + 26] as u32) | ((dir_buf[offset + 27] as u32) << 8);
                let clus = (fst_hi << 16) | fst_lo;

                if clus == first_cluster {
                    dir_buf[offset + 28] = (new_size & 0xFF) as u8;
                    dir_buf[offset + 29] = ((new_size >> 8) & 0xFF) as u8;
                    dir_buf[offset + 30] = ((new_size >> 16) & 0xFF) as u8;
                    dir_buf[offset + 31] = ((new_size >> 24) & 0xFF) as u8;

                    if self.write_sec(sec_lba, &dir_buf).is_err() {
                        return Err(VfsError::IoError);
                    }
                    return Ok(());
                }
            }
        }
        Ok(())
    }
}

// ── Implementação do FileSystem Trait para VFS ────────────────────────────────

impl FileSystem for Fat32Fs {
    fn name(&self) -> &'static str {
        "fat32"
    }

    fn capabilities(&self) -> crate::vfs::FsCapabilities {
        crate::vfs::FsCapabilities::read_write("FAT32", 0xFFFF_FFFF)
    }

    fn statvfs(&self) -> VfsResult<crate::vfs::FsStat> {
        if !self.is_mounted {
            return Err(VfsError::NotSupported);
        }
        let cluster_size = self.sectors_per_cluster as usize * self.bytes_per_sector as usize;
        let total_bytes = self.partition_sectors * self.bytes_per_sector as u64;
        let used_estimate = (self.data_start_lba as u64) * (self.bytes_per_sector as u64) + (4 * 1024 * 1024);
        let free_bytes = total_bytes.saturating_sub(used_estimate);

        Ok(crate::vfs::FsStat {
            total_bytes,
            free_bytes,
            block_size: cluster_size,
            total_inodes: 65536,
            free_inodes: 65000,
            fs_type: "FAT32",
            is_read_only: false,
        })
    }

    fn sync(&self) -> VfsResult<()> {
        let _ = crate::vfs::cache::flush_device(self.drive);
        crate::drivers::block::flush_primary_cache().map_err(|_| VfsError::IoError)?;
        Ok(())
    }

    fn unmount(&self) -> VfsResult<()> {
        unsafe {
            let fs_ptr = core::ptr::addr_of_mut!(FAT32_GLOBAL);
            // Verificação de ocupação (Busy-checking): impede desmontagem se houver arquivos abertos
            for slot in (*fs_ptr).open_files.iter() {
                if slot.is_active {
                    return Err(VfsError::Busy);
                }
            }
            self.sync()?;
            crate::vfs::cache::invalidate_device(self.drive);
            (*fs_ptr).is_mounted = false;
        }
        Ok(())
    }

    fn lookup(&self, path: &str) -> VfsResult<Stat> {
        if !self.is_mounted {
            return Err(VfsError::NotSupported);
        }

        let entry = self.find_file(path)?;
        let inode = if entry.first_cluster != 0 {
            entry.first_cluster as u64
        } else {
            ((entry.dir_sector_lba as u64) << 16) | (entry.dir_entry_offset as u64 | 0x8000_0000)
        };
        let mode = if entry.is_dir {
            0o040777
        } else {
            0o100666
        };
        Ok(Stat {
            node_type: if entry.is_dir { NodeType::Directory } else { NodeType::File },
            size: entry.size as u64,
            inode,
            mode,
            uid: 0,
            gid: 0,
        })
    }

    fn open(&self, path: &str, flags: u32) -> VfsResult<u64> {
        if !self.is_mounted {
            return Err(VfsError::NotSupported);
        }

        let mut entry = match self.find_file(path) {
            Ok(e) => e,
            Err(VfsError::NotFound) if (flags & crate::vfs::O_CREAT) != 0 => {
                self.create(path)?;
                self.find_file(path)?
            }
            Err(e) => return Err(e),
        };
        if entry.is_dir {
            return Err(VfsError::IsADirectory);
        }

        // Truncamento se solicitado via O_TRUNC
        if (flags & crate::vfs::O_TRUNC) != 0 && entry.size > 0 {
            if entry.first_cluster >= 2 && entry.first_cluster < FAT32_EOF {
                let _ = self.free_cluster_chain(entry.first_cluster);
            }
            entry.first_cluster = 0;
            entry.size = 0;
            let _ = self.update_entry_metadata(entry.dir_sector_lba, entry.dir_entry_offset, 0, 0);
        }

        // Armazena na tabela de arquivos abertos (handle index)
        let _guard = FAT32_LOCK.lock();
        unsafe {
            let fs_ptr = core::ptr::addr_of_mut!(FAT32_GLOBAL);
            let fs = &mut (*fs_ptr);
            for (idx, slot) in fs.open_files.iter_mut().enumerate() {
                if !slot.is_active {
                    slot.entry = entry;
                    slot.is_active = true;
                    return Ok(idx as u64);
                }
            }
        }

        Err(VfsError::NoSpace)
    }

    fn close(&self, handle: u64) -> VfsResult<()> {
        let idx = handle as usize;
        if idx >= MAX_OPEN_FILES {
            return Err(VfsError::InvalidPath);
        }

        {
            let _guard = FAT32_LOCK.lock();
            unsafe {
                let fs_ptr = core::ptr::addr_of_mut!(FAT32_GLOBAL);
                (*fs_ptr).open_files[idx].is_active = false;
            }
        }
        let _ = self.sync();
        Ok(())
    }

    fn read(&self, handle: u64, offset: u64, buf: &mut [u8]) -> VfsResult<usize> {
        let idx = handle as usize;
        if idx >= MAX_OPEN_FILES {
            return Err(VfsError::InvalidPath);
        }

        let entry = {
            let _guard = FAT32_LOCK.lock();
            unsafe {
                let fs_ptr = core::ptr::addr_of!(FAT32_GLOBAL);
                let slot = &(*fs_ptr).open_files[idx];
                if !slot.is_active {
                    return Err(VfsError::NotFound);
                }
                slot.entry
            }
        };

        if offset >= entry.size as u64 {
            return Ok(0); // EOF
        }

        let bytes_to_read = ((entry.size as u64 - offset) as usize).min(buf.len());
        let cluster_bytes = (self.sectors_per_cluster as usize) * 512;

        let mut cluster_skip = (offset as usize) / cluster_bytes;
        let mut cluster_offset = (offset as usize) % cluster_bytes;

        let mut current_cluster = entry.first_cluster;
        while cluster_skip > 0 {
            match self.get_next_cluster(current_cluster) {
                Ok(Some(next)) => current_cluster = next,
                _ => return Ok(0),
            }
            cluster_skip -= 1;
        }

        let mut bytes_read = 0;
        let mut sector_buf = [0u8; 512];

        while bytes_read < bytes_to_read && current_cluster >= 2 && current_cluster < FAT32_EOF {
            let start_lba = self.cluster_to_lba(current_cluster);

            let start_sec = cluster_offset / 512;
            let mut sec_offset = cluster_offset % 512;

            for sec in start_sec..(self.sectors_per_cluster as usize) {
                if self.read_sec(start_lba + sec as u32, &mut sector_buf).is_err() {
                    return Err(VfsError::IoError);
                }

                let available_in_sec = 512 - sec_offset;
                let needed = bytes_to_read - bytes_read;
                let copy_count = available_in_sec.min(needed);

                buf[bytes_read..bytes_read + copy_count]
                    .copy_from_slice(&sector_buf[sec_offset..sec_offset + copy_count]);

                bytes_read += copy_count;
                sec_offset = 0;

                if bytes_read >= bytes_to_read {
                    break;
                }
            }

            cluster_offset = 0;
            match self.get_next_cluster(current_cluster) {
                Ok(Some(next)) => current_cluster = next,
                _ => break,
            }
        }

        Ok(bytes_read)
    }

    fn write(&self, handle: u64, offset: u64, buf: &[u8]) -> VfsResult<usize> {
        if !self.is_mounted {
            return Err(VfsError::NotSupported);
        }
        if buf.is_empty() {
            return Ok(0);
        }

        let idx = handle as usize;
        if idx >= MAX_OPEN_FILES {
            return Err(VfsError::InvalidPath);
        }

        let mut entry = {
            let _guard = FAT32_LOCK.lock();
            unsafe {
                let fs_ptr = core::ptr::addr_of!(FAT32_GLOBAL);
                let slot = &(*fs_ptr).open_files[idx];
                if !slot.is_active {
                    return Err(VfsError::NotFound);
                }
                slot.entry
            }
        };

        if entry.is_dir {
            return Err(VfsError::IsADirectory);
        }

        // Valida limites contra overflow e tamanho máximo de 4 GiB do FAT32
        if offset > 0xFFFF_FFFF || (offset as u64).saturating_add(buf.len() as u64) > 0xFFFF_FFFF {
            return Err(VfsError::InvalidPath);
        }

        let cluster_bytes = (self.sectors_per_cluster as usize) * 512;
        if cluster_bytes == 0 {
            return Err(VfsError::IoError);
        }

        // Se o arquivo ainda não possui cluster alocado (arquivo de tamanho 0 recém-criado), aloca o primeiro
        if entry.first_cluster < 2 || entry.first_cluster >= FAT32_EOF {
            let new_c = self.alloc_cluster()?;
            entry.first_cluster = new_c;
            let _ = self.update_entry_metadata(entry.dir_sector_lba, entry.dir_entry_offset, entry.first_cluster, entry.size);
            unsafe {
                let fs_ptr = core::ptr::addr_of_mut!(FAT32_GLOBAL);
                (*fs_ptr).open_files[idx].entry.first_cluster = new_c;
            }
        }

        let mut cluster_skip = (offset as usize) / cluster_bytes;
        let mut cluster_offset = (offset as usize) % cluster_bytes;

        let mut current_cluster = entry.first_cluster;
        while cluster_skip > 0 {
            match self.get_next_cluster(current_cluster).map_err(|_| VfsError::IoError)? {
                Some(next) => current_cluster = next,
                None => {
                    // Aloca cluster para preencher lacuna até o offset
                    let new_c = self.alloc_cluster()?;
                    self.set_next_cluster(current_cluster, new_c)?;
                    current_cluster = new_c;
                }
            }
            cluster_skip -= 1;
        }

        let mut bytes_written = 0;
        let mut sector_buf = [0u8; 512];

        while bytes_written < buf.len() && current_cluster >= 2 && current_cluster < FAT32_EOF {
            let start_lba = self.cluster_to_lba(current_cluster);

            let start_sec = cluster_offset / 512;
            let mut sec_offset = cluster_offset % 512;

            for sec in start_sec..(self.sectors_per_cluster as usize) {
                let sec_lba = start_lba + sec as u32;

                let available_in_sec = 512 - sec_offset;
                let needed = buf.len() - bytes_written;
                let copy_count = available_in_sec.min(needed);

                // Preservação de dados fora da região modificada (read-modify-write)
                if sec_offset > 0 || copy_count < 512 {
                    if self.read_sec(sec_lba, &mut sector_buf).is_err() {
                        return Err(VfsError::IoError);
                    }
                }

                sector_buf[sec_offset..sec_offset + copy_count]
                    .copy_from_slice(&buf[bytes_written..bytes_written + copy_count]);

                // Grava o setor modificado no disco físico via Block Device
                if self.write_sec(sec_lba, &sector_buf).is_err() {
                    return Err(VfsError::IoError);
                }

                bytes_written += copy_count;
                sec_offset = 0;

                if bytes_written >= buf.len() {
                    break;
                }
            }

            cluster_offset = 0;
            if bytes_written < buf.len() {
                match self.get_next_cluster(current_cluster).map_err(|_| VfsError::IoError)? {
                    Some(next) => current_cluster = next,
                    None => {
                        // Expande a cadeia de clusters na FAT32
                        let new_c = self.alloc_cluster()?;
                        self.set_next_cluster(current_cluster, new_c)?;
                        current_cluster = new_c;
                    }
                }
            }
        }

        // Se a escrita ampliou o arquivo, atualiza o tamanho em memória e na entrada de diretório no disco
        let end_pos = (offset as usize) + bytes_written;
        if end_pos > entry.size as usize {
            let new_size = end_pos as u32;
            {
                let _guard = FAT32_LOCK.lock();
                unsafe {
                    let fs_ptr = core::ptr::addr_of_mut!(FAT32_GLOBAL);
                    (*fs_ptr).open_files[idx].entry.size = new_size;
                }
            }
            let _ = self.update_entry_metadata(entry.dir_sector_lba, entry.dir_entry_offset, entry.first_cluster, new_size);
        }

        let _ = self.sync();
        Ok(bytes_written)
    }

    fn create(&self, path: &str) -> VfsResult<()> {
        if !self.is_mounted {
            return Err(VfsError::NotSupported);
        }

        let clean_path = path.trim_matches('/');
        if clean_path.is_empty() {
            return Err(VfsError::InvalidPath);
        }

        // Verifica se o arquivo ou pasta com este nome já existe
        if self.find_file(clean_path).is_ok() {
            return Err(VfsError::AlreadyExists);
        }

        let (parent_cluster, leaf_name) = self.resolve_parent_and_leaf(clean_path)?;
        let name_83 = self.encode_83(leaf_name)?;

        let leaf_bytes = leaf_name.as_bytes();
        let needs_lfn = leaf_name.len() > 12
            || leaf_bytes.iter().any(|&b| b.is_ascii_lowercase())
            || match leaf_name.rsplit_once('.') {
                Some((b, e)) => b.len() > 8 || e.len() > 3,
                None => leaf_name.len() > 8,
            };

        let num_lfn = if needs_lfn {
            (leaf_bytes.len() + 12) / 13
        } else {
            0
        };
        let total_slots = num_lfn + 1;

        let (sec_lba, start_offset) = self.find_free_dir_slots(parent_cluster, total_slots)?;
        let mut dir_buf = [0u8; 512];
        if self.read_sec(sec_lba, &mut dir_buf).is_err() {
            return Err(VfsError::IoError);
        }

        // Grava entradas LFN em ordem reversa (seq N..1) antes da entrada 8.3
        if needs_lfn && num_lfn > 0 {
            let chksum = lfn_checksum(&name_83);
            for i in 0..num_lfn {
                let seq_num = num_lfn - i;
                let slot_offset = start_offset + (i * 32);
                let is_last = i == 0;

                // Preenche os 32 bytes da entrada LFN
                dir_buf[slot_offset] = (seq_num as u8) | (if is_last { 0x40 } else { 0 });

                let char_start = (seq_num - 1) * 13;
                let mut c_idx = 0;
                let char_offsets = [
                    (1, 11),  // 5 chars
                    (14, 26), // 6 chars
                    (28, 32), // 2 chars
                ];

                for &(off_s, off_e) in &char_offsets {
                    let mut p = off_s;
                    while p + 1 < off_e {
                        let cur_c = char_start + c_idx;
                        let u16_val = if cur_c < leaf_bytes.len() {
                            leaf_bytes[cur_c] as u16
                        } else if cur_c == leaf_bytes.len() {
                            0x0000 // terminador nulo
                        } else {
                            0xFFFF // preenchimento padrão FAT
                        };
                        dir_buf[slot_offset + p] = (u16_val & 0xFF) as u8;
                        dir_buf[slot_offset + p + 1] = ((u16_val >> 8) & 0xFF) as u8;
                        c_idx += 1;
                        p += 2;
                    }
                }

                dir_buf[slot_offset + 11] = 0x0F; // Atributo LFN
                dir_buf[slot_offset + 12] = 0x00; // Tipo reservado
                dir_buf[slot_offset + 13] = chksum;
                dir_buf[slot_offset + 26] = 0x00; // Cluster baixo = 0
                dir_buf[slot_offset + 27] = 0x00;
            }
        }

        // Preenche a entrada de diretório de 32 bytes curta (formato FAT32 8.3)
        let short_offset = start_offset + (num_lfn * 32);
        dir_buf[short_offset..short_offset + 11].copy_from_slice(&name_83);
        dir_buf[short_offset + 11] = 0x20; // Atributo: Arquivo Normal (Archive)
        for k in 12..32 { dir_buf[short_offset + k] = 0; }

        if self.write_sec(sec_lba, &dir_buf).is_err() {
            return Err(VfsError::IoError);
        }
        let _ = self.sync();

        Ok(())
    }

    fn mkdir(&self, path: &str) -> VfsResult<()> {
        if !self.is_mounted {
            return Err(VfsError::NotSupported);
        }

        let clean_path = path.trim_matches('/');
        if clean_path.is_empty() {
            return Err(VfsError::InvalidPath);
        }

        // Verifica se já existe
        if self.find_file(clean_path).is_ok() {
            return Err(VfsError::AlreadyExists);
        }

        let (parent_cluster, leaf_name) = self.resolve_parent_and_leaf(clean_path)?;
        let name_83 = self.encode_83(leaf_name)?;
        let new_cluster = self.alloc_cluster()?;

        // Inicializa o primeiro setor do novo cluster com as entradas "." e ".."
        let mut cluster_buf = [0u8; 512];

        // Entrada "." (aponta para o próprio cluster recém-criado)
        cluster_buf[0..11].copy_from_slice(b".          ");
        cluster_buf[11] = 0x10; // Atributo: Diretório
        let clus_hi = ((new_cluster >> 16) & 0xFFFF) as u16;
        cluster_buf[20] = (clus_hi & 0xFF) as u8;
        cluster_buf[21] = ((clus_hi >> 8) & 0xFF) as u8;
        let clus_lo = (new_cluster & 0xFFFF) as u16;
        cluster_buf[26] = (clus_lo & 0xFF) as u8;
        cluster_buf[27] = ((clus_lo >> 8) & 0xFF) as u8;

        // Entrada ".." (aponta para o cluster do diretório pai; se pai for raiz, clus=0 por especificação FAT32)
        cluster_buf[32..43].copy_from_slice(b"..         ");
        cluster_buf[32 + 11] = 0x10;
        let p_target = if parent_cluster == self.root_cluster { 0 } else { parent_cluster };
        let p_hi = ((p_target >> 16) & 0xFFFF) as u16;
        cluster_buf[32 + 20] = (p_hi & 0xFF) as u8;
        cluster_buf[32 + 21] = ((p_hi >> 8) & 0xFF) as u8;
        let p_lo = (p_target & 0xFFFF) as u16;
        cluster_buf[32 + 26] = (p_lo & 0xFF) as u8;
        cluster_buf[32 + 27] = ((p_lo >> 8) & 0xFF) as u8;

        let new_lba = self.cluster_to_lba(new_cluster);
        if self.write_sec(new_lba, &cluster_buf).is_err() {
            let _ = self.free_cluster_chain(new_cluster);
            return Err(VfsError::IoError);
        }

        // Zera todos os setores subsequentes do novo cluster para evitar entradas fantasma
        let zero_buf = [0u8; 512];
        for sec in 1..self.sectors_per_cluster {
            let sec_lba = new_lba + sec as u32;
            if self.write_sec(sec_lba, &zero_buf).is_err() {
                let _ = self.free_cluster_chain(new_cluster);
                return Err(VfsError::IoError);
            }
        }

        // LFN e entrada de diretório no diretório pai
        let leaf_bytes = leaf_name.as_bytes();
        let needs_lfn = leaf_name.len() > 12
            || leaf_bytes.iter().any(|&b| b.is_ascii_lowercase())
            || match leaf_name.rsplit_once('.') {
                Some((b, e)) => b.len() > 8 || e.len() > 3,
                None => leaf_name.len() > 8,
            };

        let num_lfn = if needs_lfn {
            (leaf_bytes.len() + 12) / 13
        } else {
            0
        };
        let total_slots = num_lfn + 1;

        let (sec_lba, start_offset) = self.find_free_dir_slots(parent_cluster, total_slots)?;
        let mut dir_buf = [0u8; 512];
        if self.read_sec(sec_lba, &mut dir_buf).is_err() {
            let _ = self.free_cluster_chain(new_cluster);
            return Err(VfsError::IoError);
        }

        // Grava entradas LFN em ordem reversa (seq N..1) antes da entrada 8.3
        if needs_lfn && num_lfn > 0 {
            let chksum = lfn_checksum(&name_83);
            for i in 0..num_lfn {
                let seq_num = num_lfn - i;
                let slot_offset = start_offset + (i * 32);
                let is_last = i == 0;

                dir_buf[slot_offset] = (seq_num as u8) | (if is_last { 0x40 } else { 0 });

                let char_start = (seq_num - 1) * 13;
                let mut c_idx = 0;
                let char_offsets = [
                    (1, 11),  // 5 chars
                    (14, 26), // 6 chars
                    (28, 32), // 2 chars
                ];

                for &(off_s, off_e) in &char_offsets {
                    let mut p = off_s;
                    while p + 1 < off_e {
                        let cur_c = char_start + c_idx;
                        let u16_val = if cur_c < leaf_bytes.len() {
                            leaf_bytes[cur_c] as u16
                        } else if cur_c == leaf_bytes.len() {
                            0x0000 // terminador nulo
                        } else {
                            0xFFFF // preenchimento padrão FAT
                        };
                        dir_buf[slot_offset + p] = (u16_val & 0xFF) as u8;
                        dir_buf[slot_offset + p + 1] = ((u16_val >> 8) & 0xFF) as u8;
                        c_idx += 1;
                        p += 2;
                    }
                }

                dir_buf[slot_offset + 11] = 0x0F; // Atributo LFN
                dir_buf[slot_offset + 12] = 0x00; // Tipo reservado
                dir_buf[slot_offset + 13] = chksum;
                dir_buf[slot_offset + 26] = 0x00;
                dir_buf[slot_offset + 27] = 0x00;
            }
        }

        let short_offset = start_offset + (num_lfn * 32);
        dir_buf[short_offset..short_offset + 11].copy_from_slice(&name_83);
        dir_buf[short_offset + 11] = 0x10; // Atributo: Diretório
        for k in 12..20 { dir_buf[short_offset + k] = 0; }

        dir_buf[short_offset + 20] = (clus_hi & 0xFF) as u8;
        dir_buf[short_offset + 21] = ((clus_hi >> 8) & 0xFF) as u8;

        for k in 22..26 { dir_buf[short_offset + k] = 0; }

        dir_buf[short_offset + 26] = (clus_lo & 0xFF) as u8;
        dir_buf[short_offset + 27] = ((clus_lo >> 8) & 0xFF) as u8;

        dir_buf[short_offset + 28] = 0;
        dir_buf[short_offset + 29] = 0;
        dir_buf[short_offset + 30] = 0;
        dir_buf[short_offset + 31] = 0;

        if self.write_sec(sec_lba, &dir_buf).is_err() {
            let _ = self.free_cluster_chain(new_cluster);
            return Err(VfsError::IoError);
        }
        let _ = self.sync();

        Ok(())
    }

    fn remove(&self, path: &str) -> VfsResult<()> {
        if !self.is_mounted {
            return Err(VfsError::NotSupported);
        }

        let clean_path = path.trim_matches('/');
        if clean_path.is_empty() {
            return Err(VfsError::InvalidPath);
        }

        let (parent_cluster, leaf_name) = self.resolve_parent_and_leaf(clean_path)?;
        let leaf_83 = self.encode_83(leaf_name).ok();
        let mut cur_cluster = if parent_cluster == 0 { self.root_cluster } else { parent_cluster };
        let mut dir_buf = [0u8; 512];

        let mut lfn_buf = [0u8; 64];
        let mut lfn_len = 0usize;
        let mut lfn_active = false;
        let mut lfn_chk = 0u8;
        let mut lfn_slots: [(u32, usize); 16] = [(0, 0); 16];
        let mut lfn_slot_count = 0usize;

        while cur_cluster >= 2 && cur_cluster < FAT32_EOF {
            let start_lba = self.cluster_to_lba(cur_cluster);

            for sec in 0..self.sectors_per_cluster {
                let sec_lba = start_lba + sec as u32;
                if self.read_sec(sec_lba, &mut dir_buf).is_err() {
                    return Err(VfsError::IoError);
                }

                for entry_idx in 0..(512 / 32) {
                    let offset = entry_idx * 32;
                    let first = dir_buf[offset];

                    if first == 0x00 {
                        return Err(VfsError::NotFound); // Fim do diretório
                    }
                    if first == 0xE5 {
                        lfn_active = false;
                        lfn_len = 0;
                        lfn_slot_count = 0;
                        continue; // Entrada excluída
                    }

                    let attr = dir_buf[offset + 11];
                    if attr == 0x0F {
                        let chk = dir_buf[offset + 13];
                        if (first & 0x40) != 0 {
                            lfn_active = true;
                            lfn_len = 0;
                            lfn_chk = chk;
                            lfn_buf = [0u8; 64];
                            lfn_slot_count = 0;
                        } else if !lfn_active || chk != lfn_chk {
                            lfn_active = false;
                            lfn_len = 0;
                            lfn_slot_count = 0;
                            continue;
                        }
                        if lfn_slot_count < lfn_slots.len() {
                            lfn_slots[lfn_slot_count] = (sec_lba, offset);
                            lfn_slot_count += 1;
                        }
                        let seq_num = (first & 0x1F) as usize;
                        if seq_num > 0 {
                            let base_char_idx = (seq_num - 1) * 13;
                            let char_offsets = [(1, 11), (14, 26), (28, 32)];
                            let mut c_idx = 0;
                            for &(s_off, e_off) in &char_offsets {
                                let mut p = s_off;
                                while p + 1 < e_off {
                                    let ch = (dir_buf[offset + p] as u16) | ((dir_buf[offset + p + 1] as u16) << 8);
                                    if ch == 0x0000 || ch == 0xFFFF {
                                        break;
                                    }
                                    let target_idx = base_char_idx + c_idx;
                                    if target_idx < 63 {
                                        lfn_buf[target_idx] = if ch < 128 { ch as u8 } else { b'?' };
                                        if target_idx + 1 > lfn_len {
                                            lfn_len = target_idx + 1;
                                        }
                                    }
                                    c_idx += 1;
                                    p += 2;
                                }
                            }
                        }
                        continue;
                    }

                    if (attr & 0x08) != 0 {
                        lfn_active = false;
                        lfn_len = 0;
                        lfn_slot_count = 0;
                        continue;
                    }

                    let mut raw_83 = [b' '; 11];
                    raw_83.copy_from_slice(&dir_buf[offset..offset + 11]);

                    let lfn_valid = lfn_active && lfn_len > 0 && lfn_chk == lfn_checksum(&raw_83);
                    let mut name = [0u8; 64];
                    let mut len = 0;
                    if lfn_valid {
                        name[..lfn_len].copy_from_slice(&lfn_buf[..lfn_len]);
                        len = lfn_len;
                    } else {
                        for i in 0..8 {
                            let c = dir_buf[offset + i];
                            if c != b' ' { name[len] = c.to_ascii_lowercase(); len += 1; }
                        }
                        let ext1 = dir_buf[offset + 8];
                        let ext2 = dir_buf[offset + 9];
                        let ext3 = dir_buf[offset + 10];
                        if ext1 != b' ' || ext2 != b' ' || ext3 != b' ' {
                            name[len] = b'.'; len += 1;
                            for &c in &[ext1, ext2, ext3] {
                                if c != b' ' { name[len] = c.to_ascii_lowercase(); len += 1; }
                            }
                        }
                    }

                    let lfn_slots_to_erase = if lfn_valid { lfn_slot_count } else { 0 };
                    lfn_active = false;
                    lfn_len = 0;
                    lfn_slot_count = 0;

                    let is_dir = (attr & 0x10) != 0;

                    let name_match = if let Ok(entry_str) = core::str::from_utf8(&name[..len]) {
                        entry_str.eq_ignore_ascii_case(leaf_name)
                    } else {
                        false
                    };
                    let raw_match = if !lfn_valid {
                        match leaf_83 {
                            Some(l83) => raw_83 == l83,
                            None => false,
                        }
                    } else {
                        false
                    };

                    if name_match || raw_match {
                        let fst_hi = (dir_buf[offset + 20] as u32) | ((dir_buf[offset + 21] as u32) << 8);
                        let fst_lo = (dir_buf[offset + 26] as u32) | ((dir_buf[offset + 27] as u32) << 8);
                        let first_cluster = (fst_hi << 16) | fst_lo;

                        // Se for diretório, valida se está vazio (somente '.' e '..')
                        if is_dir && first_cluster >= 2 && first_cluster < FAT32_EOF {
                            let mut is_empty = true;
                            let _ = self.for_each_entry(first_cluster, |e| {
                                if let Ok(n) = core::str::from_utf8(&e.name[..e.name_len]) {
                                    if n != "." && n != ".." {
                                        is_empty = false;
                                        return false;
                                    }
                                }
                                true
                            });
                            if !is_empty {
                                return Err(VfsError::Busy);
                            }
                        }

                        // Marca a entrada 8.3 e suas entradas LFN associadas como excluídas (0xE5)
                        dir_buf[offset] = 0xE5;
                        for k in 0..lfn_slots_to_erase {
                            let (l_lba, l_off) = lfn_slots[k];
                            if l_lba == sec_lba {
                                dir_buf[l_off] = 0xE5;
                            } else {
                                let mut prev_buf = [0u8; 512];
                                if self.read_sec(l_lba, &mut prev_buf).is_ok() {
                                    prev_buf[l_off] = 0xE5;
                                    let _ = self.write_sec(l_lba, &prev_buf);
                                }
                            }
                        }
                        if self.write_sec(sec_lba, &dir_buf).is_err() {
                            return Err(VfsError::IoError);
                        }

                        // Libera cadeia de clusters alocados na FAT
                        if first_cluster >= 2 && first_cluster < FAT32_EOF {
                            let _ = self.free_cluster_chain(first_cluster);
                        }

                        // Invalida em open_files se estiver aberto
                        unsafe {
                            let fs_ptr = core::ptr::addr_of_mut!(FAT32_GLOBAL);
                            for slot in (*fs_ptr).open_files.iter_mut() {
                                if slot.is_active && (
                                    (first_cluster >= 2 && slot.entry.first_cluster == first_cluster) ||
                                    (slot.entry.dir_sector_lba == sec_lba && slot.entry.dir_entry_offset == offset)
                                ) {
                                    slot.is_active = false;
                                }
                            }
                        }

                        let _ = self.sync();
                        return Ok(());
                    }
                }
            }

            match self.get_next_cluster(cur_cluster).map_err(|_| VfsError::IoError)? {
                Some(next) => cur_cluster = next,
                None => break,
            }
        }

        Err(VfsError::NotFound)
    }
    fn readdir(&self, path: &str, cb: &mut dyn FnMut(&str, NodeType)) {
        if !self.is_mounted {
            return;
        }

        let target_cluster = match self.find_file(path) {
            Ok(entry) if entry.is_dir => entry.first_cluster,
            _ => return,
        };

        let _ = self.for_each_entry(target_cluster, |entry| {
            if let Ok(name_str) = core::str::from_utf8(&entry.name[..entry.name_len]) {
                let node_type = if entry.is_dir { NodeType::Directory } else { NodeType::File };
                cb(name_str, node_type);
            }
            true
        });
    }
}

// ── Instância Global e Ponto de Montagem ───────────────────────────────────────

pub static mut FAT32_GLOBAL: Fat32Fs = Fat32Fs::new();

/// Monta a partição FAT32 do disco especificado no ponto de montagem do VFS (ex: `"/disk"`).
pub fn mount_fat32_partition(prefix: &str, drive: u8, partition_lba: u32, partition_sectors: u64) -> Result<(), &'static str> {
    unsafe {
        let fs = &mut *core::ptr::addr_of_mut!(FAT32_GLOBAL);
        fs.init_from_partition(drive, partition_lba, partition_sectors)?;
        vfs::mount(prefix, fs).map_err(|_| "Falha ao registrar ponto de montagem no VFS")?;
    }
    Ok(())
}
