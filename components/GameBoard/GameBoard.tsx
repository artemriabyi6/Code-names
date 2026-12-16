"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { ALL_CATEGORY_IDS, getWordPool, wordCategories } from "@/data/words";
import {
  BOARD_SIZE,
  MAX_CLUE_COUNT,
  countRemaining,
  createGame,
  endTurn,
  isValidGameState,
  maxGuesses,
  revealCard,
  startTurn,
  teamTotal,
} from "@/lib/game";
import type {
  CardRole,
  GameCard,
  GameState,
  Settings,
  Team,
} from "@/types/game";
import Icon from "@/components/Icon/Icon";
import Modal from "@/components/Modal/Modal";
import styles from "./GameBoard.module.scss";

const GAME_KEY = "codenames:game:v2";
const SETTINGS_KEY = "codenames:settings:v2";

const DEFAULT_SETTINGS: Settings = {
  timerDuration: 60,
  sound: true,
  confirmTap: false,
  categories: ALL_CATEGORY_IDS,
};

const TIMER_OPTIONS = [
  { value: 0, label: "Без таймера" },
  { value: 30, label: "30 с" },
  { value: 60, label: "1 хв" },
  { value: 90, label: "1,5 хв" },
  { value: 120, label: "2 хв" },
  { value: 180, label: "3 хв" },
];

const TEAM_TEXT: Record<Team, { name: string; genitive: string }> = {
  blue: { name: "Сині", genitive: "синіх" },
  red: { name: "Червоні", genitive: "червоних" },
};

const ROLE_TEXT: Record<CardRole, string> = {
  blue: "синій агент",
  red: "червоний агент",
  neutral: "мирний житель",
  assassin: "вбивця",
};

type ModalName = "rules" | "settings" | "newGame" | "gameOver" | null;
type NoticeTone = "good" | "info" | "warn" | "bad";
type Notice = { id: number; text: string; tone: NoticeTone };

function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

function readStorage(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Сховище може бути недоступне (приватний режим) — гра працює і без нього.
  }
}

function loadSettings(): Settings {
  const saved = readStorage(SETTINGS_KEY);

  if (!saved || typeof saved !== "object") return DEFAULT_SETTINGS;

  const merged = { ...DEFAULT_SETTINGS, ...(saved as Partial<Settings>) };
  const categories = Array.isArray(merged.categories)
    ? merged.categories.filter((id) => ALL_CATEGORY_IDS.includes(id))
    : [];

  return {
    timerDuration: TIMER_OPTIONS.some((o) => o.value === merged.timerDuration)
      ? merged.timerDuration
      : DEFAULT_SETTINGS.timerDuration,
    sound: Boolean(merged.sound),
    confirmTap: Boolean(merged.confirmTap),
    categories: categories.length > 0 ? categories : ALL_CATEGORY_IDS,
  };
}

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;

  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

/** Розмір шрифту на картці залежно від довжини слова (у відсотках ширини картки). */
function getWordFit(word: string) {
  const length = Array.from(word).length;

  return Math.min(20, 148 / Math.max(length, 5)).toFixed(2);
}

function playTone(
  context: AudioContext,
  frequency: number,
  duration: number,
  delay = 0
) {
  try {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = context.currentTime + delay;

    oscillator.type = "sine";
    oscillator.frequency.value = frequency;

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.14, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration / 1000);

    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + duration / 1000 + 0.05);

    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
  } catch {
    // Звук недоступний — нічого страшного.
  }
}

function vibrate(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Вібрація підтримується не всюди.
  }
}

function RoleMark({ role }: { role: CardRole }) {
  return (
    <svg
      className={styles.mark}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      {role === "blue" && <circle cx="12" cy="12" r="8" />}
      {role === "red" && <path d="M12 3 21 12 12 21 3 12Z" />}
      {role === "neutral" && <rect x="4" y="10" width="16" height="4" rx="2" />}
      {role === "assassin" && (
        <path
          d="M6 6l12 12M18 6 6 18"
          fill="none"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export default function GameBoard() {
  const [game, setGame] = useState<GameState | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [hydrated, setHydrated] = useState(false);

  const [showKey, setShowKey] = useState(false);
  const [keyLocked, setKeyLocked] = useState(false);

  const [timeLeft, setTimeLeft] = useState(DEFAULT_SETTINGS.timerDuration);
  const timeLeftRef = useRef(DEFAULT_SETTINGS.timerDuration);
  const [paused, setPaused] = useState(false);

  const [clueInput, setClueInput] = useState("");
  const [clueCount, setClueCount] = useState(1);

  const [modal, setModal] = useState<ModalName>(null);
  const [pendingCardId, setPendingCardId] = useState<number | null>(null);
  const [lastRevealedId, setLastRevealedId] = useState<number | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const audioRef = useRef<AudioContext | null>(null);
  const noticeIdRef = useRef(0);

  /* ---------- Завантаження та збереження ---------- */

  useEffect(() => {
    const loadedSettings = loadSettings();
    const savedGame = readStorage(GAME_KEY);
    const initialGame = isValidGameState(savedGame)
      ? savedGame
      : createGame(loadedSettings.categories);

    timeLeftRef.current = loadedSettings.timerDuration;

    /* eslint-disable react-hooks/set-state-in-effect -- стан з localStorage доступний лише після монтування */
    setSettings(loadedSettings);
    setGame(initialGame);
    setTimeLeft(loadedSettings.timerDuration);
    // Після перезавантаження сторінки хід ставиться на паузу.
    setPaused(Boolean(initialGame.turn));
    setHydrated(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  useEffect(() => {
    if (game) writeStorage(GAME_KEY, game);
  }, [game]);

  useEffect(() => {
    if (hydrated) writeStorage(SETTINGS_KEY, settings);
  }, [settings, hydrated]);

  useEffect(() => {
    if (!notice) return;

    const timeout = window.setTimeout(() => setNotice(null), 3800);

    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    return () => {
      void audioRef.current?.close();
      audioRef.current = null;
    };
  }, []);

  /* ---------- Звук і повідомлення ---------- */

  const beep = useCallback(
    (frequency = 800, duration = 150, delay = 0) => {
      if (!settings.sound || typeof window === "undefined") return;

      if (!audioRef.current) {
        const AudioContextClass = window.AudioContext;

        if (!AudioContextClass) return;

        audioRef.current = new AudioContextClass();
      }

      const context = audioRef.current;

      if (context.state === "suspended") {
        void context
          .resume()
          .then(() => playTone(context, frequency, duration, delay))
          .catch(() => undefined);

        return;
      }

      playTone(context, frequency, duration, delay);
    },
    [settings.sound]
  );

  const showNotice = useCallback((text: string, tone: NoticeTone) => {
    noticeIdRef.current += 1;
    setNotice({ id: noticeIdRef.current, text, tone });
  }, []);

  const resetTurnUi = useCallback(() => {
    timeLeftRef.current = settings.timerDuration;
    setTimeLeft(settings.timerDuration);
    setPaused(false);
    setShowKey(false);
    setPendingCardId(null);
    setClueInput("");
    setClueCount(1);
  }, [settings.timerDuration]);

  /* ---------- Таймер ---------- */

  const timerEnabled = settings.timerDuration > 0;
  const turnActive = Boolean(game?.turn) && !game?.winner;
  const timerRunning = turnActive && timerEnabled && !paused;

  useEffect(() => {
    if (!timerRunning) return;

    const duration = settings.timerDuration;

    const interval = window.setInterval(() => {
      const next = Math.max(timeLeftRef.current - 1, 0);

      timeLeftRef.current = next;
      setTimeLeft(next);

      if (duration >= 30 && next === Math.ceil(duration / 2)) {
        beep(680, 250);
      } else if (next > 0 && next <= 5) {
        beep(next === 1 ? 1150 : 900, 130);
      }

      if (next === 0) {
        beep(320, 550);
        vibrate(200);
        setGame((previous) => (previous ? endTurn(previous) : previous));
        resetTurnUi();
        showNotice("Час вийшов — хід переходить суперникам.", "warn");
      }
    }, 1000);

    return () => window.clearInterval(interval);
  }, [timerRunning, settings.timerDuration, beep, resetTurnUi, showNotice]);

  /* ---------- Дії гри ---------- */

  function beginTurn(withClue: boolean) {
    if (!game || game.winner || game.turn) return;

    const clue = clueInput.trim();

    if (withClue && !clue) return;

    setGame(
      startTurn(
        game,
        withClue ? clue.toLocaleUpperCase("uk-UA") : null,
        withClue ? clueCount : null
      )
    );

    resetTurnUi();
    setNotice(null);
    beep(520, 220);
  }

  function handleClueSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    beginTurn(true);
  }

  function handleCardClick(card: GameCard) {
    if (!game || !game.turn || game.winner || showKey || card.revealed) return;

    if (settings.confirmTap && pendingCardId !== card.id) {
      setPendingCardId(card.id);
      return;
    }

    setPendingCardId(null);

    const result = revealCard(game, card.id);

    if (!result) return;

    setGame(result.state);
    setLastRevealedId(card.id);

    const team = game.currentTeam;

    if (result.state.winner) {
      resetTurnUi();

      if (result.outcome === "assassin") {
        beep(160, 700);
        vibrate([120, 60, 260]);
      } else {
        [660, 830, 990, 1320].forEach((frequency, index) =>
          beep(frequency, 220, index * 0.14)
        );
        vibrate([60, 40, 60]);
      }

      window.setTimeout(() => setModal("gameOver"), 650);
      return;
    }

    switch (result.outcome) {
      case "correct":
        beep(880, 120);

        if (result.guessesExhausted) {
          showNotice("Спроби вичерпано — хід переходить.", "info");
        }
        break;
      case "neutral":
        beep(420, 220);
        vibrate(80);
        showNotice("Мирний житель. Хід переходить суперникам.", "warn");
        break;
      case "opponent":
        beep(300, 320);
        vibrate([80, 50, 80]);
        showNotice(
          `Це агент команди ${TEAM_TEXT[team === "blue" ? "red" : "blue"].genitive}! Хід переходить.`,
          "bad"
        );
        break;
      default:
        break;
    }

    if (result.turnEnded) resetTurnUi();
  }

  function handleEndTurn() {
    if (!game || game.winner) return;

    setGame(endTurn(game));
    resetTurnUi();
    showNotice(
      `Хід завершено. Тепер грають ${TEAM_TEXT[game.currentTeam === "blue" ? "red" : "blue"].name.toLowerCase()}.`,
      "info"
    );
  }

  function startNewGame() {
    setGame(createGame(settings.categories));
    setKeyLocked(false);
    setLastRevealedId(null);
    setNotice(null);
    setModal(null);
    resetTurnUi();
  }

  function requestNewGame() {
    if (game && !game.winner && game.history.length > 0) {
      setModal("newGame");
      return;
    }

    startNewGame();
  }

  function toggleKey() {
    if (keyLocked) return;

    setPendingCardId(null);
    setShowKey((visible) => !visible);
  }

  function toggleLock() {
    if (keyLocked) {
      setKeyLocked(false);
      return;
    }

    setShowKey(false);
    setKeyLocked(true);
  }

  function updateSettings(patch: Partial<Settings>) {
    setSettings((previous) => ({ ...previous, ...patch }));

    if (patch.timerDuration !== undefined) {
      timeLeftRef.current = patch.timerDuration;
      setTimeLeft(patch.timerDuration);
    }
  }

  function toggleCategory(id: string) {
    const selected = settings.categories.includes(id)
      ? settings.categories.filter((item) => item !== id)
      : [...settings.categories, id];

    updateSettings({ categories: selected });
  }

  /* ---------- Рендер ---------- */

  if (!game) {
    return (
      <div className={styles.app} aria-busy="true">
        <div className={styles.loadingBoard}>
          {Array.from({ length: BOARD_SIZE }, (_, index) => (
            <span key={index} />
          ))}
        </div>
      </div>
    );
  }

  const gameOver = Boolean(game.winner);
  const team = game.currentTeam;
  const turn = game.turn;
  const guessLimit = turn ? maxGuesses(turn.count) : Infinity;
  const timerProgress =
    timerEnabled && settings.timerDuration > 0
      ? timeLeft / settings.timerDuration
      : 1;
  const urgent = timerEnabled && turnActive && timeLeft <= 5;
  const poolSize = getWordPool(settings.categories).length;
  const selectedAll = settings.categories.length === ALL_CATEGORY_IDS.length;

  function getCardView(card: GameCard) {
    if (card.revealed) return "revealed";
    if (showKey || gameOver) return "key";
    return "hidden";
  }

  const statusText = gameOver
    ? game.endReason === "assassin"
      ? `${TEAM_TEXT[game.winner === "blue" ? "red" : "blue"].name} натрапили на вбивцю.`
      : "Усіх агентів знайдено."
    : turn
      ? keyLocked
        ? "Карта капітанів заблокована."
        : showKey
          ? "Карта капітанів відкрита — не показуйте її гравцям."
          : settings.confirmTap
            ? "Торкніться слова двічі, щоб відкрити його."
            : "Відгадувачі відкривають слова."
      : "Капітан дає підказку";

  return (
    <div
      className={cx(styles.app, showKey && styles.captainMode)}
      data-team={gameOver ? game.winner : team}
    >
      {/* ---------- Верхня панель ---------- */}
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <span className={styles.logo} aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </span>
          <h1>Кодові слова</h1>
        </div>

        <div className={styles.topActions}>
          <button
            type="button"
            className={styles.iconButton}
            onClick={() => setModal("rules")}
            aria-label="Правила гри"
            title="Правила гри"
          >
            <Icon name="help" />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            onClick={() => setModal("settings")}
            aria-label="Налаштування"
            title="Налаштування"
          >
            <Icon name="settings" />
          </button>
          <button
            type="button"
            className={styles.newGameButton}
            onClick={requestNewGame}
          >
            <Icon name="refresh" size={18} />
            <span>Нова гра</span>
          </button>
        </div>
      </header>

      <div className={styles.layout}>
        <div className={styles.side}>
          {/* ---------- Рахунок ---------- */}
          <section className={styles.scoreboard} aria-label="Рахунок">
            {(["blue", "red"] as Team[]).map((item) => {
              const total = teamTotal(game, item);
              const left = countRemaining(game, item);
              const active = !gameOver && item === team;

              return (
                <div
                  key={item}
                  className={cx(
                    styles.teamCard,
                    styles[`team_${item}`],
                    active && styles.teamActive,
                    game.winner === item && styles.teamWinner
                  )}
                >
                  <div className={styles.teamTop}>
                    <span className={styles.teamName}>{TEAM_TEXT[item].name}</span>
                    {active && <span className={styles.turnBadge}>Хід</span>}
                    {game.winner === item && (
                      <Icon name="trophy" size={16} className={styles.trophy} />
                    )}
                  </div>
                  <div className={styles.teamCount}>
                    <strong>{left}</strong>
                    <span>/ {total}</span>
                  </div>
                  <div className={styles.pips} aria-hidden="true">
                    {Array.from({ length: total }, (_, index) => (
                      <span
                        key={index}
                        className={cx(
                          styles.pip,
                          index < total - left && styles.pipFound
                        )}
                      />
                    ))}
                  </div>
                  <span className={styles.srOnly}>
                    {TEAM_TEXT[item].name}: залишилось {left} з {total} агентів
                  </span>
                </div>
              );
            })}
          </section>

          {/* ---------- Панель ходу ---------- */}
          <section className={styles.turnPanel} aria-live="polite">
            <div className={styles.turnHead}>
              <span className={styles.dot} />
              <h2>
                {gameOver
                  ? `Перемогли ${TEAM_TEXT[game.winner as Team].name.toLowerCase()}!`
                  : `Хід ${TEAM_TEXT[team].genitive}`}
              </h2>
              {turn && timerEnabled && (
                <div className={cx(styles.timer, urgent && styles.timerUrgent)}>
                  <span className={styles.timerValue}>{formatTime(timeLeft)}</span>
                  <button
                    type="button"
                    className={styles.pauseButton}
                    onClick={() => setPaused((value) => !value)}
                    aria-label={paused ? "Продовжити таймер" : "Пауза"}
                    title={paused ? "Продовжити" : "Пауза"}
                  >
                    <Icon name={paused ? "play" : "pause"} size={16} />
                  </button>
                </div>
              )}
            </div>

            {turn && timerEnabled && (
              <div
                className={cx(styles.timerBar, paused && styles.timerBarPaused)}
                style={{ "--progress": timerProgress } as CSSProperties}
              >
                <span />
              </div>
            )}

            <p className={styles.statusText}>
              {paused && turn ? "Таймер на паузі." : statusText}
            </p>

            {gameOver ? (
              <button
                type="button"
                className={styles.primaryButton}
                onClick={startNewGame}
              >
                Зіграти ще раз
              </button>
            ) : turn ? (
              <>
                <div className={styles.clueBox}>
                  <div className={styles.clueMain}>
                    <span className={styles.label}>Підказка</span>
                    <strong className={styles.clueText}>
                      {turn.clue ?? "Сказана вголос"}
                    </strong>
                  </div>
                  <span
                    className={styles.clueCount}
                    title="Кількість слів"
                    aria-label={`Кількість слів: ${turn.count ? turn.count : "без обмеження"}`}
                  >
                    {turn.count ? turn.count : "∞"}
                  </span>
                </div>

                <div className={styles.guessRow}>
                  <span>
                    Відгадано: <b>{turn.guesses}</b>
                    {Number.isFinite(guessLimit) && (
                      <>
                        {" "}
                        · ще можна <b>{guessLimit - turn.guesses}</b>
                      </>
                    )}
                  </span>
                  {Number.isFinite(guessLimit) && (
                    <span className={styles.guessPips} aria-hidden="true">
                      {Array.from({ length: guessLimit }, (_, index) => (
                        <span
                          key={index}
                          className={cx(
                            index < turn.guesses && styles.guessUsed,
                            index === guessLimit - 1 && styles.guessBonus
                          )}
                        />
                      ))}
                    </span>
                  )}
                </div>
              </>
            ) : (
              <form className={styles.clueForm} onSubmit={handleClueSubmit}>
                <label className={styles.clueField}>
                  <span className={styles.label}>Підказка капітана</span>
                  <input
                    className={styles.input}
                    type="text"
                    placeholder="Одне слово…"
                    value={clueInput}
                    onChange={(event) => setClueInput(event.target.value)}
                    maxLength={40}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="go"
                  />
                </label>

                <div className={styles.countField}>
                  <span className={styles.label} id="clue-count-label">
                    Слів
                  </span>
                  <div
                    className={styles.stepper}
                    role="group"
                    aria-labelledby="clue-count-label"
                  >
                    <button
                      type="button"
                      onClick={() => setClueCount((value) => Math.max(0, value - 1))}
                      disabled={clueCount <= 0}
                      aria-label="Менше слів"
                    >
                      <Icon name="minus" size={18} />
                    </button>
                    <output aria-live="polite">
                      {clueCount === 0 ? "∞" : clueCount}
                    </output>
                    <button
                      type="button"
                      onClick={() =>
                        setClueCount((value) => Math.min(MAX_CLUE_COUNT, value + 1))
                      }
                      disabled={clueCount >= MAX_CLUE_COUNT}
                      aria-label="Більше слів"
                    >
                      <Icon name="plus" size={18} />
                    </button>
                  </div>
                </div>

                <div className={styles.formActions}>
                  <button
                    type="submit"
                    className={styles.primaryButton}
                    disabled={!clueInput.trim()}
                  >
                    Почати хід
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => beginTurn(false)}
                    title="Почати хід без запису підказки"
                  >
                    <Icon name="mic" size={17} />
                    Вголос
                  </button>
                </div>
              </form>
            )}

            {notice && (
              <p
                key={notice.id}
                className={cx(styles.notice, styles[`notice_${notice.tone}`])}
                role="status"
              >
                {notice.text}
              </p>
            )}
          </section>

          {/* ---------- Кнопки керування ---------- */}
          <section className={styles.controls} aria-label="Керування ходом">
            <button
              type="button"
              className={cx(styles.controlButton, showKey && styles.keyActive)}
              onClick={toggleKey}
              disabled={keyLocked || gameOver}
              aria-pressed={showKey}
            >
              <Icon name={showKey ? "eyeOff" : "eye"} size={18} />
              <span>{showKey ? "Сховати карту" : "Карта капітанів"}</span>
            </button>

            <button
              type="button"
              className={cx(
                styles.controlButton,
                styles.lockButton,
                keyLocked && styles.lockActive
              )}
              onClick={toggleLock}
              disabled={gameOver}
              aria-pressed={keyLocked}
              aria-label={keyLocked ? "Розблокувати карту капітанів" : "Заблокувати карту капітанів"}
              title={keyLocked ? "Розблокувати карту" : "Заблокувати карту"}
            >
              <Icon name={keyLocked ? "lock" : "unlock"} size={18} />
            </button>

            <button
              type="button"
              className={cx(styles.controlButton, styles.endTurnButton)}
              onClick={handleEndTurn}
              disabled={gameOver}
            >
              <Icon name="skip" size={17} />
              <span>Завершити хід</span>
            </button>
          </section>

          {/* ---------- Історія ---------- */}
          <section className={styles.history} aria-label="Історія підказок">
            <h3>Історія підказок</h3>
            {game.history.length === 0 ? (
              <p className={styles.historyEmpty}>
                Тут з’являтимуться підказки капітанів та відкриті слова.
              </p>
            ) : (
              <ol className={styles.historyList}>
                {[...game.history].reverse().map((record) => (
                  <li
                    key={record.id}
                    className={cx(styles.historyItem, styles[`team_${record.team}`])}
                  >
                    <div className={styles.historyClue}>
                      <span>{record.clue ?? "вголос"}</span>
                      <b>{record.count ? record.count : "∞"}</b>
                    </div>
                    {record.reveals.length > 0 && (
                      <div className={styles.historyReveals}>
                        {record.reveals.map((reveal) => (
                          <span
                            key={reveal.word}
                            className={cx(styles.chip, styles[`chip_${reveal.role}`])}
                          >
                            {reveal.word}
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        {/* ---------- Ігрове поле ---------- */}
        <section className={styles.boardArea} aria-label="Ігрове поле">
          {showKey && (
            <div className={styles.captainBanner}>
              <span>Карта капітанів</span>
              <button type="button" onClick={toggleKey}>
                <Icon name="eyeOff" size={16} />
                Сховати
              </button>
            </div>
          )}

          <div
            className={cx(
              styles.board,
              !turn && !gameOver && !showKey && styles.boardIdle
            )}
          >
            {game.cards.map((card) => {
              const view = getCardView(card);
              const roleVisible = view !== "hidden";

              return (
                <button
                  key={card.id}
                  type="button"
                  className={cx(
                    styles.card,
                    styles[`view_${view}`],
                    roleVisible && styles[`role_${card.role}`],
                    showKey && card.revealed && styles.dimmed,
                    pendingCardId === card.id && styles.pending,
                    lastRevealedId === card.id && card.revealed && styles.justRevealed
                  )}
                  style={{ "--fit": getWordFit(card.word) } as CSSProperties}
                  onClick={() => handleCardClick(card)}
                  disabled={gameOver || !turn || card.revealed || showKey}
                  aria-label={
                    roleVisible ? `${card.word}, ${ROLE_TEXT[card.role]}` : card.word
                  }
                >
                  {roleVisible && <RoleMark role={card.role} />}
                  <span className={styles.word}>{card.word}</span>
                  {pendingCardId === card.id && (
                    <span className={styles.pendingHint}>ще раз</span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* ---------- Модальні вікна ---------- */}
      <Modal
        open={modal === "rules"}
        title="Як грати"
        onClose={() => setModal(null)}
      >
        <div className={styles.rules}>
          <p>
            Дві команди — <b className={styles.textBlue}>сині</b> і{" "}
            <b className={styles.textRed}>червоні</b>. У кожній є капітан, який
            бачить секретну карту, і відгадувачі.
          </p>
          <ol>
            <li>
              Команда, що ходить першою, має <b>9</b> агентів, друга — <b>8</b>. Ще є
              7 мирних жителів і <b>1 вбивця</b>.
            </li>
            <li>
              Капітан дивиться «Карту капітанів», ховає її та дає підказку: одне
              слово й число — скільки слів на полі з нею пов’язано.
            </li>
            <li>
              Відгадувачі відкривають слова. Можна зробити на одну спробу більше,
              ніж число в підказці. Число «∞» — без обмеження.
            </li>
            <li>
              Мирний житель або агент суперників завершують хід. Вбивця — миттєва
              поразка.
            </li>
            <li>Перемагає команда, яка першою знайде всіх своїх агентів.</li>
          </ol>
          <p className={styles.rulesTip}>
            Порада: кнопка «Вголос» починає хід без запису підказки, якщо капітан
            просто каже її вголос. Замок блокує карту капітанів, щоб її випадково
            не відкрили.
          </p>
          <div className={styles.legend}>
            {(["blue", "red", "neutral", "assassin"] as CardRole[]).map((role) => (
              <span key={role} className={cx(styles.legendItem, styles[`chip_${role}`])}>
                <RoleMark role={role} />
                {ROLE_TEXT[role]}
              </span>
            ))}
          </div>
        </div>
      </Modal>

      <Modal
        open={modal === "settings"}
        title="Налаштування"
        onClose={() => setModal(null)}
        footer={
          <button
            type="button"
            className={styles.primaryButton}
            onClick={() => setModal(null)}
          >
            Готово
          </button>
        }
      >
        <div className={styles.settings}>
          <section>
            <h3>Таймер ходу</h3>
            <div className={styles.segmented} role="radiogroup" aria-label="Таймер ходу">
              {TIMER_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={settings.timerDuration === option.value}
                  className={cx(
                    settings.timerDuration === option.value && styles.segmentActive
                  )}
                  onClick={() => updateSettings({ timerDuration: option.value })}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </section>

          <section className={styles.switches}>
            <label className={styles.switchRow}>
              <span>
                Звук
                <small>Сигнали таймера та відкриття карток</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                className={styles.switch}
                checked={settings.sound}
                onChange={(event) => updateSettings({ sound: event.target.checked })}
              />
            </label>
            <label className={styles.switchRow}>
              <span>
                Підтвердження вибору
                <small>Слово відкривається лише після другого дотику</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                className={styles.switch}
                checked={settings.confirmTap}
                onChange={(event) =>
                  updateSettings({ confirmTap: event.target.checked })
                }
              />
            </label>
          </section>

          <section>
            <div className={styles.sectionHead}>
              <h3>Набори слів</h3>
              <button
                type="button"
                className={styles.linkButton}
                onClick={() =>
                  updateSettings({ categories: selectedAll ? [] : ALL_CATEGORY_IDS })
                }
              >
                {selectedAll ? "Зняти всі" : "Вибрати всі"}
              </button>
            </div>
            <div className={styles.categories}>
              {wordCategories.map((category) => {
                const active = settings.categories.includes(category.id);

                return (
                  <button
                    key={category.id}
                    type="button"
                    aria-pressed={active}
                    className={cx(styles.category, active && styles.categoryActive)}
                    onClick={() => toggleCategory(category.id)}
                  >
                    <span aria-hidden="true">{category.icon}</span>
                    <span className={styles.categoryLabel}>{category.label}</span>
                    <small>{category.words.length}</small>
                  </button>
                );
              })}
            </div>
            <p className={styles.settingsNote}>
              {settings.categories.length === 0
                ? "Нічого не вибрано — гра візьме слова з усіх наборів."
                : `У грі ${poolSize} слів.`}{" "}
              {poolSize < BOARD_SIZE && settings.categories.length > 0
                ? "Цього замало для поля, тож решту доберемо з інших наборів."
                : ""}{" "}
              Зміни застосуються в наступній грі.
            </p>
          </section>
        </div>
      </Modal>

      <Modal
        open={modal === "newGame"}
        title="Почати нову гру?"
        size="small"
        onClose={() => setModal(null)}
        footer={
          <>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => setModal(null)}
            >
              Скасувати
            </button>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={startNewGame}
            >
              Нова гра
            </button>
          </>
        }
      >
        <p className={styles.modalText}>
          Поточна партія ще не завершена. Поле, рахунок та історія підказок будуть
          скинуті.
        </p>
      </Modal>

      <Modal
        open={modal === "gameOver"}
        title={
          game.winner ? `Перемогли ${TEAM_TEXT[game.winner].name.toLowerCase()}!` : "Гру завершено"
        }
        size="small"
        onClose={() => setModal(null)}
        footer={
          <>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => setModal(null)}
            >
              Переглянути поле
            </button>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={startNewGame}
            >
              Нова гра
            </button>
          </>
        }
      >
        <div className={cx(styles.winBox, game.winner && styles[`team_${game.winner}`])}>
          <Icon name="trophy" size={44} />
          <p>
            {game.endReason === "assassin"
              ? `${TEAM_TEXT[game.winner === "blue" ? "red" : "blue"].name} відкрили картку вбивці.`
              : `${game.winner ? TEAM_TEXT[game.winner].name : ""} знайшли всіх своїх агентів.`}
          </p>
          <small>Ходів зіграно: {game.history.length}</small>
        </div>
      </Modal>
    </div>
  );
}
