import type { CharacterCardIR, ChatLogIR } from '@dsh-soulmojito/format'
import type { CharacterView, ChatMessageView, ChatView, WorldView, PresetView } from '@dsc/contracts'
import type { CharacterSummary, PresetSummary, WorldSummary } from './store.js'

export const toCharacterView = (card: CharacterCardIR, fileName: string): CharacterView => ({
  name: card.data.name,
  fileName,
  spec: `${card.spec}@${card.specVersion}`,
  creator: card.data.creator,
  tags: card.data.tags,
  description: card.data.description,
  personality: card.data.personality,
  scenario: card.data.scenario,
  firstMes: card.data.firstMes,
  alternateGreetings: card.data.alternateGreetings,
  systemPrompt: card.data.systemPrompt,
  postHistoryInstructions: card.data.postHistoryInstructions,
})

export const toWorldView = (summary: WorldSummary): WorldView => ({
  name: summary.name,
  fileName: summary.fileName,
  entryCount: summary.entryCount,
})

export const toPresetView = (summary: PresetSummary): PresetView => ({
  name: summary.name,
  fileName: summary.fileName,
  promptCount: summary.promptCount,
})

export const toChatView = (character: string, chatId: string, log: ChatLogIR): ChatView => ({
  character,
  chatId,
  userName: log.header.user_name,
  messages: log.messages.map<ChatMessageView>((message, index) => ({
    index,
    name: message.name,
    isUser: message.is_user,
    isSystem: message.is_system,
    sendDate: message.send_date,
    text: message.mes,
    swipes: message.swipes ?? [message.mes],
    swipeId: message.swipe_id ?? 0,
  })),
})

export const toCharacterViewFromSummary = (
  summary: CharacterSummary,
  card: CharacterCardIR
): CharacterView => toCharacterView(card, summary.fileName)