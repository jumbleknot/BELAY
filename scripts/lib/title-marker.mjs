// title-marker.mjs: the marker at the END of a pull request title (feature 020; moved here by 023 for its second
// caller). The close on merge (scripts/feature-merged.mjs) reads it to decide what a merge does, and
// `forge-pr.mjs open` refuses an unmarked title on a branch whose spec comes from a proposal. Case and surrounding
// spaces are ignored; a marker anywhere but the end is no marker.

/** 'partial' | 'full' | 'none'. */
export function titleMarker(title) {
  const t = String(title ?? '').trim().toLowerCase();
  if (t.endsWith('[partial feature]')) return 'partial';
  if (t.endsWith('[full feature]')) return 'full';
  return 'none';
}
