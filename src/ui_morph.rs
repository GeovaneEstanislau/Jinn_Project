//! Shared Element / Morphing Container Transition (`#![no_std]`, zero-heap, DirtyRect-aware).
//! Uses Q16 fixed-point Cubic Ease-Out: f(t) = 1 - (1 - t)^3.

#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct RectI32 {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl RectI32 {
    pub const fn empty() -> Self {
        Self { x: 0, y: 0, w: 0, h: 0 }
    }

    pub const fn is_empty(&self) -> bool {
        self.w <= 0 || self.h <= 0
    }

    pub fn union(&self, other: Self) -> Self {
        if self.is_empty() {
            return other;
        }
        if other.is_empty() {
            return *self;
        }
        let x1 = if self.x < other.x { self.x } else { other.x };
        let y1 = if self.y < other.y { self.y } else { other.y };
        let r1 = self.x.saturating_add(self.w);
        let r2 = other.x.saturating_add(other.w);
        let b1 = self.y.saturating_add(self.h);
        let b2 = other.y.saturating_add(other.h);
        let x2 = if r1 > r2 { r1 } else { r2 };
        let y2 = if b1 > b2 { b1 } else { b2 };
        Self {
            x: x1,
            y: y1,
            w: x2.saturating_sub(x1),
            h: y2.saturating_sub(y1),
        }
    }

    pub fn clip_to_screen(&self, screen_w: i32, screen_h: i32) -> Self {
        let x1 = self.x.clamp(0, screen_w);
        let y1 = self.y.clamp(0, screen_h);
        let x2 = self.x.saturating_add(self.w).clamp(0, screen_w);
        let y2 = self.y.saturating_add(self.h).clamp(0, screen_h);
        Self {
            x: x1,
            y: y1,
            w: x2.saturating_sub(x1),
            h: y2.saturating_sub(y1),
        }
    }
}

#[repr(C)]
#[derive(Copy, Clone, Debug)]
pub struct LaunchMorphSpec {
    pub source_rect: RectI32,
    pub target_rect: RectI32,
    pub duration_ms: u32,
    pub corner_radius_start: u16,
    pub corner_radius_end: u16,
}

#[derive(Copy, Clone, Debug)]
pub struct MorphTransitionState {
    pub spec: LaunchMorphSpec,
    pub prev_rect: RectI32,
    pub current_rect: RectI32,
    pub progress_q16: u32,
    pub active: bool,
}

/// Computes Cubic Ease-Out in Q16 fixed-point: f(t) = 1 - (1 - t)^3.
#[inline]
pub fn cubic_ease_out_q16(t_q16: u32) -> u32 {
    let t = t_q16.min(65536) as u64;
    let inv = 65536u64 - t;
    let inv_cubed = (inv * inv >> 16) * inv >> 16;
    (65536u64 - inv_cubed) as u32
}

#[inline]
fn lerp_i32_q16(a: i32, b: i32, t_q16: u32) -> i32 {
    let diff = (b as i64) - (a as i64);
    (a as i64 + ((diff * (t_q16 as i64)) >> 16)) as i32
}

impl MorphTransitionState {
    pub fn start(spec: LaunchMorphSpec) -> Self {
        if spec.source_rect.is_empty() || spec.duration_ms == 0 {
            return Self {
                spec,
                prev_rect: spec.target_rect,
                current_rect: spec.target_rect,
                progress_q16: 65536,
                active: false,
            };
        }
        Self {
            spec,
            prev_rect: spec.source_rect,
            current_rect: spec.source_rect,
            progress_q16: 0,
            active: true,
        }
    }

    /// Advances the transition by `elapsed_ms` and returns the DirtyRect union.
    pub fn step(&mut self, elapsed_ms: u32) -> RectI32 {
        if !self.active {
            return RectI32::empty();
        }
        self.prev_rect = self.current_rect;
        let raw_q16 = (((elapsed_ms as u64) << 16) / (self.spec.duration_ms as u64)).min(65536) as u32;
        self.progress_q16 = raw_q16;
        let eased = cubic_ease_out_q16(raw_q16);

        if raw_q16 >= 65536 {
            self.current_rect = self.spec.target_rect;
            self.active = false;
        } else {
            self.current_rect = RectI32 {
                x: lerp_i32_q16(self.spec.source_rect.x, self.spec.target_rect.x, eased),
                y: lerp_i32_q16(self.spec.source_rect.y, self.spec.target_rect.y, eased),
                w: lerp_i32_q16(self.spec.source_rect.w, self.spec.target_rect.w, eased),
                h: lerp_i32_q16(self.spec.source_rect.h, self.spec.target_rect.h, eased),
            };
        }
        self.prev_rect.union(self.current_rect)
    }

    pub fn alpha_u8(&self) -> u8 {
        ((self.progress_q16 * 255) >> 16).min(255) as u8
    }
}

/// Deterministic boot selftest for `[UI-MORPH]`.
pub fn run_ui_morph_selftest() -> bool {
    let spec = LaunchMorphSpec {
        source_rect: RectI32 { x: 40, y: 520, w: 48, h: 48 },
        target_rect: RectI32 { x: 120, y: 80, w: 800, h: 520 },
        duration_ms: 200,
        corner_radius_start: 12,
        corner_radius_end: 6,
    };
    let mut state = MorphTransitionState::start(spec);
    if !state.active || state.current_rect != spec.source_rect {
        return false;
    }
    let dirty_mid = state.step(100);
    if !state.active
        || state.current_rect.w <= spec.source_rect.w
        || state.current_rect.w >= spec.target_rect.w
        || dirty_mid.is_empty()
    {
        return false;
    }
    let _ = state.step(200);
    !state.active && state.current_rect == spec.target_rect
}
