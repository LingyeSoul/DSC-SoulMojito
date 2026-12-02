import clsx from 'clsx'
import { useEffect, useMemo, useState } from 'react'
import { Avatar } from '../base/Avatar.js'
import { SearchField } from '../base/SearchField.js'
import { IconStar16, IconStarFill16 } from '../base/icons-extra.js'
import { useTranslate } from '../../i18n/index.js'
import type { CharacterSummary } from '@dsc/contracts'
import { setCharacterFavorite, selectCharacter, useChatStore } from '../../services/chat/store.js'
import { closeMobileSider } from './mobileSiderState.js'
import styles from './CharacterList.module.css'

const collator = new Intl.Collator()
const CHARACTER_PREVIEW_LIMIT = 8

const normalize = (value: string): string => value.trim().toLocaleLowerCase()

interface ListedCharacter {
  readonly character: CharacterSummary
  readonly favorite: boolean
}

/** Favorites first in their own order, then the rest by name; the filter matches name, nickname and tags. */
const orderCharacters = (
  characters: readonly CharacterSummary[],
  favorites: readonly string[],
  filter: string
): readonly ListedCharacter[] => {
  const query = normalize(filter)
  const rank = (character: CharacterSummary): number => {
    const index = favorites.indexOf(character.name)
    return index === -1 ? Number.MAX_SAFE_INTEGER : index
  }
  return characters
    .map((character) => ({ character, favorite: rank(character) !== Number.MAX_SAFE_INTEGER }))
    .filter(
      ({ character }) =>
        query === '' ||
        normalize(character.name).includes(query) ||
        normalize(character.nickname).includes(query) ||
        character.tags.some((tag) => normalize(tag).includes(query))
    )
    .sort(
      (a, b) =>
        rank(a.character) - rank(b.character) ||
        collator.compare(a.character.nickname, b.character.nickname)
    )
}

/** The characters of the workspace; picking one switches the chat list below it. */
export const CharacterList = () => {
  const t = useTranslate()
  const characters = useChatStore((state) => state.characters)
  const activeCharacter = useChatStore((state) => state.activeCharacter)
  const avatarUrls = useChatStore((state) => state.avatarUrls)
  const favorites = useChatStore((state) => state.settings?.characterFavorites ?? [])
  const chatLists = useChatStore((state) => state.chatLists)
  const [filter, setFilter] = useState('')
  const [expanded, setExpanded] = useState(false)
  const listed = useMemo(() => orderCharacters(characters, favorites, filter), [characters, favorites, filter])
  useEffect(() => setExpanded(false), [filter])
  const preview = expanded ? listed : listed.slice(0, CHARACTER_PREVIEW_LIMIT)
  const activeEntry = listed.find((entry) => entry.character.name === activeCharacter)
  const visible = activeEntry !== undefined && !preview.includes(activeEntry) ? [...preview, activeEntry] : preview

  // The summary count is taken when the workspace loads; the chat list is kept current by every chat action.
  // A character whose list has been read shows that length, any other shows the summary count.
  const countOf = (character: CharacterSummary): number => chatLists[character.name]?.length ?? character.chatCount

  // Without a character the section would only say "none": the empty workspace already asks for the first card.
  if (characters.length === 0) {
    return null
  }

  return (
    <section className={styles.section} aria-label={t('characters')}>
      <div className={styles.header}>
        <span>{t('characters')}</span>
        <span className={styles.count}>{String(characters.length)}</span>
      </div>
      {characters.length > 1 ? (
        <div className={styles.filter}>
          <SearchField
            value={filter}
            onChange={setFilter}
            placeholder={t('filterCharacters')}
            ariaLabel={t('filterCharacters')}
            testId="filter-characters"
          />
        </div>
      ) : null}
      <div className={styles.list} role="list">
        {visible.map(({ character, favorite }) => (
          <div
            key={character.name}
            role="listitem"
            className={clsx(styles.row, character.name === activeCharacter && styles.rowActive)}
          >
            <button
              type="button"
              className={styles.main}
              data-testid="character-item"
              aria-current={character.name === activeCharacter ? 'true' : undefined}
              title={character.nickname === character.name ? undefined : character.name}
              onClick={() => {
                selectCharacter(character.name)
                closeMobileSider()
              }}
            >
              <Avatar
                name={character.nickname}
                src={avatarUrls[character.name] ?? null}
                size={36}
                hue={null}
                shape="rounded"
              />
              <span className={styles.text}>
                <span className={styles.name}>{character.nickname}</span>
                <span className={styles.meta}>
                  {t(countOf(character) === 1 ? 'chatCountOne' : 'chatCount', {
                    count: countOf(character)
                  })}
                </span>
              </span>
            </button>
            <button
              type="button"
              className={clsx(styles.star, favorite && styles.starred)}
              aria-pressed={favorite}
              aria-label={favorite ? t('unfavorite') : t('favorite')}
              onClick={() => void setCharacterFavorite(character.name, !favorite)}
            >
              {favorite ? <IconStarFill16 /> : <IconStar16 />}
            </button>
          </div>
        ))}
        {listed.length === 0 ? <p className={styles.empty}>{t('noMatchingCharacters')}</p> : null}
      </div>
      {listed.length > CHARACTER_PREVIEW_LIMIT ? (
        <button
          type="button"
          className={styles.more}
          data-testid="characters-show-all"
          onClick={() => setExpanded((current) => !current)}
        >
          {t(expanded ? 'panelShowLess' : 'panelShowMore')}
        </button>
      ) : null}
    </section>
  )
}
