export const BOARD_SIZE = 100;

export interface BoardRow {
  rank: number;
  name: string;
  skulls: number;
  isSelf: boolean;
}

export interface Board {
  /** Ranks 1..{@link BOARD_SIZE}, in order. */
  top: BoardRow[];
  /** The viewer's own row, wherever it actually landed. */
  self: BoardRow;
  /** Everyone on the ladder, so "you are 214th of 261" can be said honestly. */
  total: number;
  /** True when the viewer is outside {@link BOARD_SIZE} and pinned below instead. */
  selfOffBoard: boolean;
}
