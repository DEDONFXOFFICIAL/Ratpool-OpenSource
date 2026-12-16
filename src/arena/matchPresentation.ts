/** Read-only view of scores already held by the scene. This is not a result or
 * settlement table; sorting these rows never changes fighter order or scoring. */
export const matchPresentation: {
  /** Synchronous visual cue, independent of the scoreboard and render polling. */
  hit?: (side: "left" | "right" | "center", hp: number) => void;
  standings: { name: string; score: number; kills: number; self: boolean; slot: number }[];
} = { standings: [] };
