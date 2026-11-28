/** Human-readable character name for the welcome header and sidebar selector. */
export const characterLabel = (characters: readonly string[], active: string | null): string | null =>
  active !== null && characters.includes(active) ? active : (characters[0] ?? null)