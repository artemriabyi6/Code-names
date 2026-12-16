export type Team = "blue" | "red";

export type CardRole = Team | "neutral" | "assassin";

export interface GameCard {
  id: number;
  word: string;
  role: CardRole;
  revealed: boolean;
  revealedBy?: Team;
}

export interface ActiveTurn {
  /** Текст підказки або null, якщо капітан сказав її вголос. */
  clue: string | null;
  /** Кількість слів; 0 або null — без обмеження. */
  count: number | null;
  guesses: number;
}

export interface TurnRecord {
  id: number;
  team: Team;
  clue: string | null;
  count: number | null;
  reveals: { word: string; role: CardRole }[];
}

export type EndReason = "agents" | "assassin";

export interface GameState {
  cards: GameCard[];
  startingTeam: Team;
  currentTeam: Team;
  winner: Team | null;
  endReason: EndReason | null;
  turn: ActiveTurn | null;
  history: TurnRecord[];
}

export interface Settings {
  /** Тривалість ходу в секундах; 0 — без таймера. */
  timerDuration: number;
  sound: boolean;
  confirmTap: boolean;
  categories: string[];
}

export type RevealOutcome = "correct" | "neutral" | "opponent" | "assassin";
