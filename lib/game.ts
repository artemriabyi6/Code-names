import { getWordPool, words as allWords } from "@/data/words";
import type {
  CardRole,
  GameCard,
  GameState,
  RevealOutcome,
  Team,
  TurnRecord,
} from "@/types/game";

export const BOARD_SIZE = 25;
export const MAX_CLUE_COUNT = 9;

export function shuffle<T>(items: readonly T[]): T[] {
  const result = [...items];

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

export function otherTeam(team: Team): Team {
  return team === "blue" ? "red" : "blue";
}

export function createGame(categoryIds: string[]): GameState {
  const startingTeam: Team = Math.random() < 0.5 ? "blue" : "red";
  const secondTeam = otherTeam(startingTeam);

  const roles = shuffle<CardRole>([
    ...Array<CardRole>(9).fill(startingTeam),
    ...Array<CardRole>(8).fill(secondTeam),
    ...Array<CardRole>(7).fill("neutral"),
    "assassin",
  ]);

  let pool = shuffle(getWordPool(categoryIds));

  // Якщо вибрано замало категорій — добираємо слова із загального словника.
  if (pool.length < BOARD_SIZE) {
    const taken = new Set(pool);
    pool = [...pool, ...shuffle(allWords.filter((word) => !taken.has(word)))];
  }

  const cards: GameCard[] = pool.slice(0, BOARD_SIZE).map((word, id) => ({
    id,
    word,
    role: roles[id],
    revealed: false,
  }));

  return {
    cards,
    startingTeam,
    currentTeam: startingTeam,
    winner: null,
    endReason: null,
    turn: null,
    history: [],
  };
}

export function countRemaining(state: GameState, team: Team) {
  return state.cards.filter((card) => card.role === team && !card.revealed)
    .length;
}

export function teamTotal(state: GameState, team: Team) {
  return state.cards.filter((card) => card.role === team).length;
}

/** За правилами команда може зробити на одну спробу більше, ніж число в підказці. */
export function maxGuesses(count: number | null) {
  return count === null || count === 0 ? Infinity : count + 1;
}

export function startTurn(
  state: GameState,
  clue: string | null,
  count: number | null
): GameState {
  if (state.winner || state.turn) return state;

  const lastId = state.history.at(-1)?.id ?? 0;
  const record: TurnRecord = {
    id: lastId + 1,
    team: state.currentTeam,
    clue,
    count,
    reveals: [],
  };

  return {
    ...state,
    turn: { clue, count, guesses: 0 },
    history: [...state.history, record],
  };
}

export function endTurn(state: GameState): GameState {
  if (state.winner) return state;

  return {
    ...state,
    currentTeam: otherTeam(state.currentTeam),
    turn: null,
  };
}

export type RevealResult = {
  state: GameState;
  outcome: RevealOutcome;
  turnEnded: boolean;
  guessesExhausted: boolean;
};

export function revealCard(state: GameState, id: number): RevealResult | null {
  if (state.winner || !state.turn) return null;

  const card = state.cards.find((item) => item.id === id);

  if (!card || card.revealed) return null;

  const team = state.currentTeam;

  const cards = state.cards.map((item) =>
    item.id === id ? { ...item, revealed: true, revealedBy: team } : item
  );

  const lastIndex = state.history.length - 1;
  const history = state.history.map((record, index) =>
    index === lastIndex
      ? {
          ...record,
          reveals: [...record.reveals, { word: card.word, role: card.role }],
        }
      : record
  );

  const outcome: RevealOutcome =
    card.role === "assassin"
      ? "assassin"
      : card.role === "neutral"
        ? "neutral"
        : card.role === team
          ? "correct"
          : "opponent";

  const base: GameState = { ...state, cards, history };

  let winner: Team | null = null;

  if (card.role === "assassin") {
    winner = otherTeam(team);
  } else {
    for (const candidate of ["blue", "red"] as Team[]) {
      if (cards.every((item) => item.role !== candidate || item.revealed)) {
        winner = candidate;
      }
    }
  }

  if (winner) {
    return {
      state: {
        ...base,
        winner,
        endReason: card.role === "assassin" ? "assassin" : "agents",
        turn: null,
      },
      outcome,
      turnEnded: true,
      guessesExhausted: false,
    };
  }

  if (outcome !== "correct") {
    return {
      state: { ...base, currentTeam: otherTeam(team), turn: null },
      outcome,
      turnEnded: true,
      guessesExhausted: false,
    };
  }

  const guesses = state.turn.guesses + 1;

  if (guesses >= maxGuesses(state.turn.count)) {
    return {
      state: { ...base, currentTeam: otherTeam(team), turn: null },
      outcome,
      turnEnded: true,
      guessesExhausted: true,
    };
  }

  return {
    state: { ...base, turn: { ...state.turn, guesses } },
    outcome,
    turnEnded: false,
    guessesExhausted: false,
  };
}

export function isValidGameState(value: unknown): value is GameState {
  if (!value || typeof value !== "object") return false;

  const state = value as Partial<GameState>;
  const isTeam = (team: unknown) => team === "blue" || team === "red";

  return (
    Array.isArray(state.cards) &&
    state.cards.length === BOARD_SIZE &&
    state.cards.every(
      (card) =>
        card &&
        typeof card.word === "string" &&
        typeof card.revealed === "boolean" &&
        ["blue", "red", "neutral", "assassin"].includes(card.role)
    ) &&
    isTeam(state.currentTeam) &&
    isTeam(state.startingTeam) &&
    Array.isArray(state.history)
  );
}
