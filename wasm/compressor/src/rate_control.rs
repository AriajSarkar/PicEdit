//! Pure candidate-selection and perceptual quality-floor guardrail helpers.

/// Encoded candidate metadata evaluated by the rate controller.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Candidate {
    pub id: u32,
    pub bytes: usize,
    pub perceptual_score: f32,
    pub is_lossless: bool,
}

/// Result of selecting the winning candidate under a perceptual quality floor.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CandidateSelection {
    pub id: u32,
    pub bytes: usize,
    pub perceptual_score: f32,
    pub is_lossless: bool,
    pub quality_floor_hit: bool,
}

/// Selects the smallest candidate meeting `perceptual_score >= quality_floor`.
///
/// Ties break by higher perceptual score, then preferring lossless candidates.
/// If NO candidate meets `quality_floor`, returns the highest-scoring candidate
/// with `quality_floor_hit = true` (never silently emitting degraded output).
#[must_use]
pub fn select_best_candidate(
    candidates: &[Candidate],
    quality_floor: f32,
) -> Option<CandidateSelection> {
    if candidates.is_empty() {
        return None;
    }

    let passing = candidates
        .iter()
        .copied()
        .filter(|c| c.perceptual_score >= quality_floor)
        .min_by(|a, b| {
            a.bytes
                .cmp(&b.bytes)
                .then_with(|| b.perceptual_score.total_cmp(&a.perceptual_score))
                .then_with(|| b.is_lossless.cmp(&a.is_lossless))
        });

    if let Some(best) = passing {
        return Some(CandidateSelection {
            id: best.id,
            bytes: best.bytes,
            perceptual_score: best.perceptual_score,
            is_lossless: best.is_lossless,
            quality_floor_hit: false,
        });
    }

    // Quality floor violated by all candidates — pick highest perceptual quality.
    let fallback = candidates.iter().copied().max_by(|a, b| {
        a.perceptual_score
            .total_cmp(&b.perceptual_score)
            .then_with(|| b.bytes.cmp(&a.bytes))
    })?;

    Some(CandidateSelection {
        id: fallback.id,
        bytes: fallback.bytes,
        perceptual_score: fallback.perceptual_score,
        is_lossless: fallback.is_lossless,
        quality_floor_hit: true,
    })
}

/// Rate-distortion score (`lower is better`): `bytes + lambda * max(0, max_score - score)`.
#[must_use]
pub fn rd_score(bytes: usize, perceptual_score: f32, max_score: f32, lambda: f32) -> f64 {
    #[allow(clippy::cast_precision_loss)]
    let b = bytes as f64;
    let penalty = f64::from((max_score - perceptual_score).max(0.0));
    b + f64::from(lambda.max(0.0)) * penalty
}

/// Computes the next clamped secant (or midpoint fallback) quality step in `(lo, hi)`
/// when searching for the highest quality fitting within `target_bytes`.
#[must_use]
pub fn next_budget_quality(
    lo: f32,
    hi: f32,
    target_bytes: usize,
    q0: f32,
    s0: usize,
    q1: f32,
    s1: usize,
) -> f32 {
    let mid = f32::midpoint(lo, hi);
    if s0 == s1 || (q1 - q0).abs() < 1e-4 {
        return mid;
    }
    #[allow(clippy::cast_precision_loss)]
    let (s0_f, s1_f, target) = (s0 as f64, s1 as f64, target_bytes as f64);
    let ds = s1_f - s0_f;
    let dq = f64::from(q1 - q0);
    let secant = f64::from(q1) + (target - s1_f) * dq / ds;
    let margin = (hi - lo) * 0.1;
    let min_q = lo + margin;
    let max_q = hi - margin;
    if !secant.is_finite() || min_q >= max_q {
        return mid;
    }
    #[allow(clippy::cast_possible_truncation)]
    {
        (secant as f32).clamp(min_q, max_q)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn respects_quality_floor_and_picks_smallest_valid() {
        let cands = [
            Candidate {
                id: 1,
                bytes: 20_000,
                perceptual_score: 0.99,
                is_lossless: true,
            },
            Candidate {
                id: 2,
                bytes: 9_000,
                perceptual_score: 0.96,
                is_lossless: false,
            },
            Candidate {
                id: 3,
                bytes: 4_000,
                perceptual_score: 0.85,
                is_lossless: false,
            },
        ];
        let pick = select_best_candidate(&cands, 0.95).unwrap();
        assert_eq!(pick.id, 2);
        assert!(!pick.quality_floor_hit);

        let strict = select_best_candidate(&cands, 0.995).unwrap();
        assert_eq!(strict.id, 1);
        assert!(strict.quality_floor_hit);

        assert!(select_best_candidate(&[], 0.9).is_none());
    }

    #[test]
    fn secant_step_stays_clamped_and_handles_flat_curve() {
        let step = next_budget_quality(30.0, 95.0, 50_000, 30.0, 10_000, 95.0, 100_000);
        assert!(step > 30.0 && step < 95.0);
        let flat = next_budget_quality(30.0, 95.0, 50_000, 40.0, 20_000, 80.0, 20_000);
        assert!((flat - 62.5).abs() < 1e-4);
    }
}
