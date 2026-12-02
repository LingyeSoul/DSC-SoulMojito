import type { shellZh } from '../zh/shell.js'

/** Shell: sidebar, start screen, empty states and first-run guidance. */
export const shellEn: Record<keyof typeof shellZh, string> = {
  collapseSidebar: 'Collapse sidebar',
  expandSidebar: 'Open sidebar',
  navigation: 'Sidebar navigation',
  characters: 'Characters',
  groups: 'Groups',
  newGroup: 'New group',
  groupMemberCount: '{count} members',
  groupEnabledCount: '{count} enabled',
  groupStartMembers: 'Members',
  groupStartTitle: 'Start a group chat',
  groupStartBody:
    'Every enabled member opens the chat in their own voice, then the group decides who speaks next.',
  groupStartAction: 'Start group chat',
  groupStartNoMembers: 'This group has no enabled member. Enable one in the library first.',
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
  noCharactersTitle: 'Start your first story',
  noCharactersBody:
    'Import a character card (PNG, CHARX or JSON), or create one by hand. Characters, chats and keys never leave this browser.',
  newChatNeedsCharacter: 'Import a character card to start a chat.',
  drawerEmptyBody: 'Import a character card to start your first story.',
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
  noProviderTitle: 'Connect a model to start chatting',
  noProviderBody:
    'Add OpenAI, DeepSeek, OpenRouter, or a local server. The key stays in this browser and is only sent to the service you choose.',
  openModelSettings: 'Set up a model',
  workspaceLoadFailed: 'The workspace could not be loaded',
  workspaceUnsupported:
    'This browser cannot keep local data. Use a current version of Chrome, Edge or Firefox, and make sure privacy settings do not block site storage.',
  branchBadge: 'Branch',
  checkpointBadge: 'Checkpoint',
  unnamedCharacter: 'Unnamed character',
  disclaimerTitle: 'Read before you start',
  disclaimerIntro:
    'SoulMojito keeps character cards, world info, chats and settings in this browser. Before using it, please make sure you understand the following:',
  disclaimerAi:
    'AI-generated content may be inaccurate, incomplete or offensive and does not represent this app. Verify it yourself and use it at your own risk.',
  disclaimerData:
    'Data lives in this browser by default. Clearing site data, changing devices or switching browsers can lose it; export backups regularly.',
  disclaimerProvider:
    'When you use a third-party model service, prompts and chat content are sent to that provider. Follow its terms and local laws, and keep your API keys safe.',
  disclaimerAssets:
    'Imported character cards, world info, presets, regex scripts and other assets may come from third parties. Make sure you may use them and assess their content and safety yourself.',
  disclaimerWarranty:
    'This app is provided “as is”, without any warranty of availability, accuracy or fitness for a particular purpose. You bear the risk of using it.',
  disclaimerAccept: 'I have read and understood. Start using it',
  switchOpening: 'Switch opening',
  switchOpeningTitle: 'Choose an opening',
  switchOpeningCurrent: 'Current',
  compactContext: 'Compact context',
  compactContextTitle: 'Compact the context?',
  compactContextBody:
    'In requests to the model, older messages are replaced by a summary and only the latest 20 messages stay in the request. The transcript in this chat is kept as it is.',
  compactContextConfirm: 'Compact',
  compactContextDone: 'Context compacted',
}
