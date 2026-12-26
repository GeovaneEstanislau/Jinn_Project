//! Media Source Extensions (MSE) - MediaSource and SourceBuffer for DASH/HLS streaming (YouTube).

extern crate alloc;
use alloc::string::String;
use alloc::vec::Vec;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaSourceState {
    Closed,
    Open,
    Ended,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TimeRange {
    pub start: f32,
    pub end: f32,
}

#[derive(Debug, Clone)]
pub struct SourceBuffer {
    pub mime_type: String,
    pub buffered: Vec<TimeRange>,
    pub buffer_data: Vec<u8>,
    pub timestamp_offset: f32,
    pub current_time: f32,
}

impl SourceBuffer {
    pub fn new(mime_type: &str) -> Self {
        Self {
            mime_type: mime_type.to_string(),
            buffered: Vec::new(),
            buffer_data: Vec::new(),
            timestamp_offset: 0.0,
            current_time: 0.0,
        }
    }

    /// Appends segmented media buffer (DASH/HLS chunks e.g. VP9/Opus, H.264/AAC, AV1)
    pub fn append_buffer(&mut self, data: &[u8], chunk_duration_secs: f32) {
        let start = self.current_time + self.timestamp_offset;
        let end = start + chunk_duration_secs;
        self.buffer_data.extend_from_slice(data);
        self.buffered.push(TimeRange { start, end });
        self.current_time = end;
        self.merge_buffered_ranges();
    }

    /// Removes buffered data within time range [start, end]
    pub fn remove(&mut self, start: f32, end: f32) {
        self.buffered.retain(|r| r.end <= start || r.start >= end);
    }

    /// Clears all internal buffers (Espírito Jinn memory reclamation)
    pub fn clear(&mut self) {
        self.buffer_data.clear();
        self.buffered.clear();
        self.current_time = 0.0;
    }

    fn merge_buffered_ranges(&mut self) {
        if self.buffered.is_empty() {
            return;
        }
        self.buffered.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap());
        let mut merged = Vec::new();
        let mut current = self.buffered[0];

        for next in self.buffered.iter().skip(1) {
            if next.start <= current.end {
                current.end = current.end.max(next.end);
            } else {
                merged.push(current);
                current = *next;
            }
        }
        merged.push(current);
        self.buffered = merged;
    }
}

#[derive(Debug, Clone)]
pub struct MediaSource {
    pub ready_state: MediaSourceState,
    pub source_buffers: Vec<SourceBuffer>,
    pub duration: f32,
}

impl MediaSource {
    pub fn new() -> Self {
        Self {
            ready_state: MediaSourceState::Closed,
            source_buffers: Vec::new(),
            duration: 0.0,
        }
    }

    pub fn open(&mut self) {
        self.ready_state = MediaSourceState::Open;
    }

    pub fn end_of_stream(&mut self) {
        self.ready_state = MediaSourceState::Ended;
    }

    pub fn add_source_buffer(&mut self, mime_type: &str) -> Result<usize, String> {
        let sb = SourceBuffer::new(mime_type);
        let id = self.source_buffers.len();
        self.source_buffers.push(sb);
        Ok(id)
    }

    pub fn clear_all_buffers(&mut self) {
        for sb in &mut self.source_buffers {
            sb.clear();
        }
        self.duration = 0.0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_media_source_and_source_buffer_streaming() {
        let mut ms = MediaSource::new();
        assert_eq!(ms.ready_state, MediaSourceState::Closed);

        ms.open();
        assert_eq!(ms.ready_state, MediaSourceState::Open);

        let _sb_id = ms.add_source_buffer("video/webm; codecs=\"vp9,opus\"").unwrap();
        
        ms.source_buffers[0].append_buffer(b"chunk1_video_opus", 2.0);
        ms.source_buffers[0].append_buffer(b"chunk2_video_opus", 2.0);

        assert_eq!(ms.source_buffers[0].buffered.len(), 1);
        assert_eq!(ms.source_buffers[0].buffered[0].start, 0.0);
        assert_eq!(ms.source_buffers[0].buffered[0].end, 4.0);

        ms.end_of_stream();
        assert_eq!(ms.ready_state, MediaSourceState::Ended);

        ms.clear_all_buffers();
        assert!(ms.source_buffers[0].buffer_data.is_empty());
        assert!(ms.source_buffers[0].buffered.is_empty());
    }
}

