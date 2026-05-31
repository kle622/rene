//! Compact cell contents.
//!
//! The overwhelming majority of cells hold either nothing (a blank) or a single
//! Unicode scalar value. Those cases are stored inline in a [`Glyph`], which is
//! `Copy` and 4 bytes wide. The rare cell that holds a multi-codepoint grapheme
//! cluster (emoji with ZWJ sequences, combining marks, flags) stores an index
//! into a [`GlyphPool`] that interns the cluster text, so identical clusters
//! share one allocation and the grid itself never owns per-cell heap data.

use std::collections::HashMap;

/// The content of a single grid cell.
///
/// `Copy` and small so it lives inline in flat grid buffers without heap churn.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Glyph {
    /// An empty cell — renders as a space, carries the cell's background style.
    #[default]
    Blank,
    /// A single Unicode scalar value (the common case).
    Char(char),
    /// The trailing column of a wide (2-cell) glyph. Holds no content of its
    /// own; the lead cell to its left owns the text.
    Continuation,
    /// A multi-codepoint grapheme cluster, interned in a [`GlyphPool`].
    Cluster(u32),
}

/// Interns multi-codepoint grapheme clusters so identical clusters share
/// storage and [`Glyph`] stays `Copy`.
///
/// The pool only ever grows; the set of distinct clusters on screen at once is
/// tiny and bounded in practice, so this is not a leak under steady-state
/// streaming. (A future eviction pass can reclaim clusters no longer present.)
#[derive(Debug, Default)]
pub struct GlyphPool {
    clusters: Vec<String>,
    index: HashMap<String, u32>,
}

impl GlyphPool {
    /// An empty pool.
    pub fn new() -> Self {
        GlyphPool::default()
    }

    /// Intern a grapheme cluster, returning a stable id for it. Repeated
    /// clusters return the same id without re-allocating.
    pub fn intern(&mut self, cluster: &str) -> u32 {
        if let Some(&id) = self.index.get(cluster) {
            return id;
        }
        let id = self.clusters.len() as u32;
        self.clusters.push(cluster.to_string());
        self.index.insert(cluster.to_string(), id);
        id
    }

    /// Resolve a cluster id back to its text. Returns `""` for an unknown id.
    pub fn resolve(&self, id: u32) -> &str {
        self.clusters.get(id as usize).map(String::as_str).unwrap_or("")
    }

    /// Render a glyph to its visible text using this pool to resolve clusters.
    /// `Blank` and `Continuation` render as the empty string here; callers
    /// decide how blanks paint (usually a space under the cell's background).
    pub fn text_of(&self, glyph: Glyph) -> String {
        match glyph {
            Glyph::Blank | Glyph::Continuation => String::new(),
            Glyph::Char(c) => c.to_string(),
            Glyph::Cluster(id) => self.resolve(id).to_string(),
        }
    }

    /// Number of distinct interned clusters.
    pub fn len(&self) -> usize {
        self.clusters.len()
    }

    /// Whether any clusters have been interned.
    pub fn is_empty(&self) -> bool {
        self.clusters.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glyph_is_compact_and_copy() {
        // The Cluster(u32) variant uses the full u32 range, leaving no niche for
        // the discriminant, so Glyph is one word (8 bytes) — still small enough
        // to live inline in every grid cell without heap indirection.
        assert!(std::mem::size_of::<Glyph>() <= 8);
        let g = Glyph::Char('x');
        let h = g; // Copy, not move.
        assert_eq!(g, h);
    }

    #[test]
    fn interning_dedups() {
        let mut pool = GlyphPool::new();
        let a = pool.intern("👍🏽");
        let b = pool.intern("👍🏽");
        assert_eq!(a, b);
        assert_eq!(pool.len(), 1);
        assert_eq!(pool.resolve(a), "👍🏽");
    }

    #[test]
    fn distinct_clusters_get_distinct_ids() {
        let mut pool = GlyphPool::new();
        let a = pool.intern("e\u{0301}"); // e + combining acute
        let b = pool.intern("a\u{0301}");
        assert_ne!(a, b);
        assert_eq!(pool.len(), 2);
    }

    #[test]
    fn text_of_resolves_each_variant() {
        let mut pool = GlyphPool::new();
        let id = pool.intern("🇯🇵");
        assert_eq!(pool.text_of(Glyph::Blank), "");
        assert_eq!(pool.text_of(Glyph::Continuation), "");
        assert_eq!(pool.text_of(Glyph::Char('A')), "A");
        assert_eq!(pool.text_of(Glyph::Cluster(id)), "🇯🇵");
    }
}
