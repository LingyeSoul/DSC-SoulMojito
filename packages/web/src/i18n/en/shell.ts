import type { shellZh } from '../zh/shell.js'

/** Shell: sidebar, start screen, empty states and first-run guidance. */
export const shellEn: Record<keyof typeof shellZh, string> = {
  collapseSidebar: 'Collapse sidebar',
  expandSidebar: 'Open sidebar',
  characters: 'Characters',
  favorites: 'Favorites',
  allCharacters: 'All characters',
  filterCharacters: 'Filter characters',
  newChat: 'New chat',
  library: 'Library',
  settings: 'Settings',
  importCharacter: 'Import character card',
  createCharacter: 'New character',
  importCharacterHint: 'PNG character cards, CHARX and JSON files',
  characterImported: 'Imported {name}',
  favorite: 'Favorite',
  unfavorite: 'Remove from favorites',
  noMatchingCharacters: 'No character matches',
  chats: 'Chats',
  noChatsYet: 'No chats yet. Start one with "New chat".',
  noCharactersTitle: 'No characters yet',
  noCharactersBody:
    'Import a SillyTavern character card, or start from a blank one. Characters, chats and keys never leave this browser.',
  noChatsTitle: 'Your story with {name} starts here',
  chatCount: '{count} chats',
  chatCountOne: '1 chat',
  renderFailedTitle: 'This part could not be displayed',
  renderFailedBody:
    'Something failed while drawing it. Your characters, chats and settings are untouched: reload to continue. If the open chat leads here every time, start without opening it.',
  renderFailedReload: 'Reload',
  renderFailedLeave: 'Back to the start screen',
  startTitle: 'Pick an opening line',
  startChat: 'Start the chat',
  startBody: 'Choose how the story opens, then write your first message.',
  greetingLabel: 'Opening',
  greetingPosition: '{current} / {total}',
  noProviderTitle: 'Connect a model service first',
  noProviderBody:
    'Replies come from your own OpenAI-compatible endpoint. Add its base URL, a model name and a key to get started.',
  openSettings: 'Open settings',
  workspaceLoadFailed: 'The workspace could not be loaded',
  workspaceUnsupported:
    'This browser cannot keep local data. Use a current version of Chrome, Edge or Firefox, and make sure privacy settings do not block site storage.',
  branchBadge: 'Branch',
  checkpointBadge: 'Checkpoint',
  unnamedCharacter: 'Unnamed character',
}
