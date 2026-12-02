# Body operations in the browser: swipes are the ledger

> Status: accepted (2026-12-02). Scope: the P0 "body ledger" decision from the
> DSH-SoulMojito gap audit. This is an architecture decision, not a claim that
> DSH's native `body/*` API exists in the browser.

## Context

DSH-SoulMojito keeps AgentTavern body operations in an append-only session
plugin-record ledger (`packages/plugin/src/agent-tavern/body-*.ts`, about 13.6k
lines). The ledger owns candidate bodies, edit/select events, MVU receipt
swaps, turn-level write rollback and crash recovery. Its input is the DSH
session event stream and `appendPluginRecord`; neither exists in the browser
worker.

DSC-SoulMojito already has a different durable body model:

- one JSONL floor per message, with `swipes` and `swipeId` (`store/chat.ts`);
- `message.edit`, `message.move`, `message.setHidden`, `chat.swipe`,
  `chat.regenerate` and `chat.continue` through typed RPC;
- MVU receipts stored in `chat_metadata.mvu` and undo/retry operations;
- CAS writes and a single JSONL writer per chat.

Copying DSH's ledger would therefore require inventing a second session event
stream inside the browser and would duplicate the JSONL writer. That is more
risk than the feature is worth.

## Decision

1. **The JSONL floor list and its swipes are the body ledger.** A body candidate
   is a swipe; selecting a candidate is `chat.swipe`; editing one is
   `message.edit` with a swipe index; regeneration is `chat.regenerate` with the
   existing MVU store path.
2. **No `body/*` RPC is added to the browser contract.** The DSH names
   (`body`, `body/regenerate`, `body/select`) remain host-only. The browser UI
   uses the transcript swipe bar and message actions.
3. **MVU rollback is turn-level, not candidate-level.** The existing receipt
   ring is the authority. A failed regenerate or edit restores the last
   committed receipt through the normal CAS path; there is no silent fallback
   to an in-memory draft.
4. **A future candidate-level receipt, if demanded, is a local extension of
   `chat_metadata.mvu.receipts` keyed by `messageId + swipeId`.** It must reuse
   the same receipt ring, not introduce a plugin-record store. The migration
   must be additive and readable by older builds.

## Consequences

- The browser exposes fewer mutation entry points than DSH; behavior is
  intentionally narrower and visible in the UI.
- `host-unsupported`, `candidate-switch-disabled` and the DSH body crash windows
  do not exist here. The equivalent failures are explicit typed RPC errors and a
  chat re-read after a failed generation.
- Candidate-aware regenerate remains a future feature. Until then a regenerate
  follows the selected swipe and the existing turn receipt.
- The parity test for prompts and stored chat shape stays the release gate; the
  body mutation surface is documented as a deliberate host difference, not a
  missing silent feature.

## Evidence

- DSH ledger: `../DSH-SoulMojito/packages/plugin/src/agent-tavern/body-runtime.ts`,
  `body-view.ts`, `body-rollback.ts` (relative to this repository's parent).
- DSC swipes and edits: `packages/browser-runtime/src/tavern/chat-actions.ts`,
  `handlers/message.ts`, `handlers/chat.ts`.
- MVU receipts: `packages/browser-runtime/src/tavern/mvu.ts`,
  `handlers/chat.ts` (`chat.mvuUndo`, `chat.mvuRetry`).
- Chat CAS: `packages/browser-runtime/src/tavern/store.ts`,
  `fs/atomic.ts`.