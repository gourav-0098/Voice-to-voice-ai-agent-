/**
 * Mode Contract for Chatly Stage 1b
 * backend/services/modeContract.js
 *
 * Establishes canonical conversation modes and robust normalization/validation
 * between canonical modes (PERSONA, RESEARCH) and legacy representations (FAST, SEARCH, THINKING, boolean).
 */

export const CANONICAL_MODES = Object.freeze({
  PERSONA: "PERSONA",
  RESEARCH: "RESEARCH",
});

export const DEFAULT_MODE = CANONICAL_MODES.PERSONA;

/**
 * Normalizes any input mode string or legacy boolean to canonical mode (PERSONA or RESEARCH).
 *
 * Mapping rules:
 * - "PERSONA" -> "PERSONA"
 * - "RESEARCH" -> "RESEARCH"
 * - "FAST" -> "PERSONA"
 * - "SEARCH" -> "RESEARCH"
 * - "THINKING" -> "RESEARCH"
 * - true -> "RESEARCH"
 * - false -> "PERSONA"
 * - null / undefined / empty string / unknown -> defaultMode (defaulting to "PERSONA")
 *
 * @param {string|boolean|null|undefined} rawMode
 * @param {string} [defaultMode=DEFAULT_MODE]
 * @returns {string} Normalized canonical mode ("PERSONA" | "RESEARCH") or custom defaultMode
 */
export function normalizeConversationMode(rawMode, defaultMode = DEFAULT_MODE) {
  if (typeof rawMode === "boolean") {
    return rawMode ? CANONICAL_MODES.RESEARCH : CANONICAL_MODES.PERSONA;
  }
  if (typeof rawMode === "string") {
    const upper = rawMode.trim().toUpperCase();
    if (upper === CANONICAL_MODES.PERSONA || upper === "FAST") {
      return CANONICAL_MODES.PERSONA;
    }
    if (upper === CANONICAL_MODES.RESEARCH || upper === "SEARCH" || upper === "THINKING") {
      return CANONICAL_MODES.RESEARCH;
    }
    return defaultMode;
  }
  return defaultMode;
}

/**
 * Validates whether a value is one of the canonical modes.
 *
 * @param {*} mode
 * @returns {boolean} True if mode is strictly "PERSONA" or "RESEARCH"
 */
export function isValidMode(mode) {
  return mode === CANONICAL_MODES.PERSONA || mode === CANONICAL_MODES.RESEARCH;
}

/**
 * Checks whether an input represents persona mode.
 *
 * @param {string|boolean|null|undefined} mode
 * @returns {boolean}
 */
export function isPersonaMode(mode) {
  return normalizeConversationMode(mode, null) === CANONICAL_MODES.PERSONA;
}

/**
 * Checks whether an input represents research mode.
 *
 * @param {string|boolean|null|undefined} mode
 * @returns {boolean}
 */
export function isResearchMode(mode) {
  return normalizeConversationMode(mode, null) === CANONICAL_MODES.RESEARCH;
}

/**
 * Converts a canonical mode (or normalized raw mode) to legacy mode representation.
 * Returns "FAST" for PERSONA, "SEARCH" for RESEARCH.
 *
 * @param {string|boolean} canonicalMode
 * @returns {"FAST"|"SEARCH"}
 */
export function toLegacyMode(canonicalMode) {
  const normalized = normalizeConversationMode(canonicalMode, CANONICAL_MODES.PERSONA);
  return normalized === CANONICAL_MODES.RESEARCH ? "SEARCH" : "FAST";
}

export default {
  CANONICAL_MODES,
  DEFAULT_MODE,
  normalizeConversationMode,
  isValidMode,
  isPersonaMode,
  isResearchMode,
  toLegacyMode,
};
