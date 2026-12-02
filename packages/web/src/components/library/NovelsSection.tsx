import { useEffect, useState } from 'react'
import type { NovelDetailView, NovelRunStatus, NovelSummaryView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate } from '../../i18n/index.js'
import { useChatStore } from '../../services/chat/store.js'
import { toAgentProvider, useActiveProvider } from '../../services/provider.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import { showToast } from '../base/toastState.js'
import { Button } from '../base/Button.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { NumberField } from '../base/NumberField.js'
import { TextArea } from '../base/TextArea.js'
import { TextField } from '../base/TextField.js'
import styles from './NovelsSection.module.css'

const statusKey = (status: NovelSummaryView['status']) =>
  status === 'completed' ? 'novelCompleted' : status === 'planning' ? 'novelPlanning' : 'novelWriting'

const runKey = (status: NovelRunStatus) =>
  status === 'running'
    ? 'novelRunRunning'
    : status === 'paused'
      ? 'novelRunPaused'
      : status === 'completed'
        ? 'novelRunCompleted'
        : status === 'failed'
          ? 'novelRunFailed'
          : 'novelRunIdle'

/** AgentNovel library: plan a novel, write one scene at a time, read committed prose. */
export const NovelsSection = () => {
  const t = useTranslate()
  const active = useActiveProvider()
  const provider = active === null ? null : toAgentProvider(active)
  const settings = useChatStore((state) => state.settings)
  const novels = useAsyncValue(() => tavernRpc.call('novel.list', null), 'novel.list')
  const [detail, setDetail] = useState<NovelDetailView | null>(null)
  const [title, setTitle] = useState('')
  const [premise, setPremise] = useState('')
  const [style, setStyle] = useState('')
  const [source, setSource] = useState('')
  const [chapterCount, setChapterCount] = useState(6)
  const [revisionNote, setRevisionNote] = useState('')
  const [canonSource, setCanonSource] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<NovelSummaryView | null>(null)

  const maxTokens = settings?.defaultResponseTokens ?? 2048
  const items: readonly NovelSummaryView[] = novels.value ?? []
  const detailId = detail?.id ?? null
  const detailRunStatus = detail?.run.status ?? null
  const reloadNovels = novels.reload

  useEffect(() => {
    if (detailId === null || detailRunStatus !== 'running') {
      return
    }
    let cancelled = false
    const timer = setInterval(() => {
      void tavernRpc
        .call('novel.read', { id: detailId })
        .then((next) => {
          if (!cancelled) {
            setDetail(next)
            reloadNovels()
          }
        })
        .catch((cause: unknown) => {
          if (!cancelled) {
            setError(cause instanceof Error ? cause.message : String(cause))
          }
        })
    }, 1200)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [detailId, detailRunStatus, reloadNovels])

  const act = async (operation: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await operation()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const create = (): void => {
    if (provider === null || title.trim() === '' || premise.trim() === '') {
      return
    }
    void act(async () => {
      const created = await tavernRpc.call('novel.create', {
        title: title.trim(),
        premise: premise.trim(),
        style: style.trim(),
        chapterCount,
        provider,
        maxResponseTokens: maxTokens,
      })
      setDetail(created)
      setTitle('')
      setPremise('')
      setStyle('')
      setSource('')
      novels.reload()
      showToast({ key: 'novelCreated', params: { title: created.title } })
    })
  }

  const importSource = (): void => {
    if (provider === null || title.trim() === '' || source.trim() === '') {
      return
    }
    void act(async () => {
      const created = await tavernRpc.call('novel.importSource', {
        title: title.trim(),
        sourceText: source.trim(),
        style: style.trim(),
        provider,
        maxResponseTokens: maxTokens,
      })
      setDetail(created)
      setTitle('')
      setPremise('')
      setStyle('')
      setSource('')
      novels.reload()
      showToast({ key: 'novelCreated', params: { title: created.title } })
    })
  }

  const revise = (sceneId: string): void => {
    if (provider === null || detail === null || revisionNote.trim() === '') {
      return
    }
    void act(async () => {
      setDetail(
        await tavernRpc.call('novel.reviseScene', {
          id: detail.id,
          sceneId,
          instructions: revisionNote.trim(),
          provider,
          maxResponseTokens: maxTokens,
        })
      )
    })
  }

  const decideRevision = (apply: boolean): void => {
    if (detail === null) {
      return
    }
    void act(async () => {
      setDetail(
        await tavernRpc.call(apply ? 'novel.applyRevision' : 'novel.discardRevision', {
          id: detail.id,
        })
      )
      setRevisionNote('')
      novels.reload()
    })
  }

  const writeNext = (): void => {
    if (provider === null || detail === null) {
      return
    }
    void act(async () => {
      const updated = await tavernRpc.call('novel.writeNext', {
        id: detail.id,
        provider,
        maxResponseTokens: maxTokens,
      })
      setDetail(updated)
      novels.reload()
      showToast({ key: 'novelNextDone' })
    })
  }

  const schedule = (): void => {
    if (provider === null || detail === null) {
      return
    }
    void act(async () => {
      setDetail(
        await tavernRpc.call('novel.schedule', {
          id: detail.id,
          provider,
          maxResponseTokens: maxTokens,
        })
      )
      novels.reload()
    })
  }

  const pause = (): void => {
    if (detail === null) {
      return
    }
    void act(async () => {
      setDetail(await tavernRpc.call('novel.pause', { id: detail.id }))
      novels.reload()
    })
  }

  const resume = (): void => {
    if (provider === null || detail === null) {
      return
    }
    void act(async () => {
      setDetail(
        await tavernRpc.call('novel.resume', {
          id: detail.id,
          provider,
          maxResponseTokens: maxTokens,
        })
      )
      novels.reload()
    })
  }

  const stop = (): void => {
    if (detail === null) {
      return
    }
    void act(async () => {
      setDetail(await tavernRpc.call('novel.stop', { id: detail.id }))
      novels.reload()
    })
  }

  const setConcurrency = (concurrency: number): void => {
    if (detail === null) {
      return
    }
    void act(async () => {
      setDetail(await tavernRpc.call('novel.setConcurrency', { id: detail.id, concurrency }))
    })
  }

  const mergeCanon = (): void => {
    if (detail === null || canonSource === '') {
      return
    }
    void act(async () => {
      setDetail(await tavernRpc.call('novel.canonMerge', { id: detail.id, sourceId: canonSource }))
      setCanonSource('')
      showToast({ key: 'novelCanonMerged' })
    })
  }

  const removeCanon = (entryId: string): void => {
    if (detail === null) {
      return
    }
    void act(async () => {
      setDetail(await tavernRpc.call('novel.canonRemove', { id: detail.id, entryId }))
    })
  }

  const extractCanon = (): void => {
    if (detail === null || provider === null) {
      return
    }
    void act(async () => {
      setDetail(
        await tavernRpc.call('novel.canonExtract', {
          id: detail.id,
          provider,
          maxResponseTokens: maxTokens,
        })
      )
    })
  }

  const applySafeCanon = (): void => {
    if (detail === null || detail.pendingCanon === null) {
      return
    }
    const factIds = detail.pendingCanon.facts
      .filter((fact) => fact.conflicts.length === 0)
      .map((fact) => fact.id)
    if (factIds.length === 0) {
      return
    }
    void act(async () => {
      setDetail(await tavernRpc.call('novel.canonApply', { id: detail.id, factIds }))
    })
  }

  const discardCanon = (): void => {
    if (detail === null) {
      return
    }
    void act(async () => {
      setDetail(await tavernRpc.call('novel.canonDiscard', { id: detail.id }))
    })
  }

  const open = (summary: NovelSummaryView): void => {
    void act(async () => {
      setDetail(await tavernRpc.call('novel.read', { id: summary.id }))
    })
  }

  const remove = (summary: NovelSummaryView): void => {
    void act(async () => {
      await tavernRpc.call('novel.delete', { id: summary.id })
      if (detail?.id === summary.id) {
        setDetail(null)
      }
      novels.reload()
    })
  }

  return (
    <div className={styles.stack}>
      <p className={styles.hint}>{t('novelHint')}</p>
      <section className={styles.create}>
        <h3 className={styles.title}>{t('novelCreate')}</h3>
        <TextField
          value={title}
          onChange={setTitle}
          label={t('novelTitle')}
          hint={null}
          error={null}
          placeholder={t('novelTitle')}
          type="text"
          name="novel-title"
          autoComplete="off"
          disabled={busy}
          testId="novel-title"
          maxLength={200}
        />
        <TextArea
          value={premise}
          onChange={setPremise}
          label={t('novelPremise')}
          ariaLabel={t('novelPremise')}
          hint={null}
          error={null}
          placeholder={t('novelPremise')}
          rows={3}
          minRows={3}
          maxRows={8}
          monospace={false}
          disabled={busy}
          testId="novel-premise"
          spellCheck={false}
        />
        <TextField
          value={style}
          onChange={setStyle}
          label={t('novelStyle')}
          hint={null}
          error={null}
          placeholder="例如：克制的第三人称，冷幽默"
          type="text"
          name="novel-style"
          autoComplete="off"
          disabled={busy}
          testId="novel-style"
          maxLength={400}
        />
        <TextArea
          value={source}
          onChange={setSource}
          label={t('novelSource')}
          ariaLabel={t('novelSource')}
          hint={t('novelSourceHint')}
          error={null}
          placeholder={t('novelSourcePlaceholder')}
          rows={4}
          minRows={4}
          maxRows={12}
          monospace={false}
          disabled={busy}
          testId="novel-source"
          spellCheck={false}
        />
        <NumberField
          value={chapterCount}
          onChange={(value) => setChapterCount(value ?? chapterCount)}
          label={t('novelChapters')}
          hint={null}
          error={null}
          min={1}
          max={50}
          step={1}
          disabled={busy}
          testId="novel-chapters"
        />
        <div className={styles.actions}>
          <Button
            size="s"
            disabled={busy || title.trim() === '' || premise.trim() === '' || provider === null}
            data-testid="novel-create"
            onClick={create}
          >
            {t('novelCreate')}
          </Button>
          <Button
            size="s"
            variant="outlined"
            disabled={busy || title.trim() === '' || source.trim() === '' || provider === null}
            data-testid="novel-import-source"
            onClick={importSource}
          >
            {t('novelImportSource')}
          </Button>
        </div>
        {provider === null ? <p className={styles.muted}>{t('novelNoProvider')}</p> : null}
      </section>
      {error === null ? null : (
        <p className={styles.error} data-testid="novel-error">
          {t('novelFailed', { message: error })}
        </p>
      )}
      {items.length === 0 ? (
        <p className={styles.empty}>{t('novelEmpty')}</p>
      ) : (
        <ul className={styles.list} data-testid="novel-list">
          {items.map((novel) => (
            <li key={novel.id} className={styles.row}>
              <button type="button" className={styles.rowMain} onClick={() => open(novel)}>
                <span className={styles.name}>{novel.title}</span>
                <span className={styles.meta}>
                  {t(statusKey(novel.status))} · {t('novelProgress', { committed: novel.committedScenes, total: novel.sceneCount })}
                </span>
              </button>
              <Button
                size="s"
                variant="dangerOutlined"
                disabled={busy}
                onClick={() => setDeleting(novel)}
              >
                {t('novelDelete')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {detail === null ? null : (
        <section className={styles.detail} data-testid="novel-detail">
          <div className={styles.detailHead}>
            <h3 className={styles.title}>{detail.title}</h3>
            <span className={styles.meta}>
              {t(statusKey(detail.status))} · {t('novelProgress', { committed: detail.committedScenes, total: detail.sceneCount })}
            </span>
            <span className={styles.meta}>
              {t('novelRun')}: {t(runKey(detail.run.status))} ·{' '}
              {t('novelUnitsProgress', {
                completed: detail.units.filter((unit) => unit.state === 'completed').length,
                total: detail.units.length,
              })}
            </span>
            {detail.run.currentUnitId === null ? null : (
              <span className={styles.meta}>
                {t('novelCurrentUnit', { unit: detail.run.currentUnitId })}
              </span>
            )}
            <label className={styles.meta}>
              {t('novelConcurrency')}{' '}
              <select
                className={styles.concurrency}
                data-testid="novel-concurrency"
                value={detail.writerConcurrency}
                onChange={(event) => setConcurrency(Number(event.currentTarget.value))}
              >
                {[1, 2, 3, 4].map((value) => (
                  <option key={value} value={value}>{value}</option>
                ))}
              </select>
            </label>
            <span className={styles.spacer} />
            {detail.run.status === 'running' ? (
              <>
                <Button size="s" variant="outlined" disabled={busy} data-testid="novel-pause" onClick={pause}>
                  {t('novelPause')}
                </Button>
                <Button size="s" variant="dangerOutlined" disabled={busy} data-testid="novel-stop" onClick={stop}>
                  {t('novelStop')}
                </Button>
              </>
            ) : detail.run.status === 'paused' || detail.run.status === 'failed' ? (
              <>
                <Button size="s" disabled={busy || provider === null} data-testid="novel-resume" onClick={resume}>
                  {t('novelResume')}
                </Button>
                <Button size="s" variant="outlined" disabled={busy} data-testid="novel-stop" onClick={stop}>
                  {t('novelStop')}
                </Button>
              </>
            ) : (
              <Button
                size="s"
                disabled={busy || provider === null || detail.units.every((unit) => unit.state === 'completed')}
                data-testid="novel-schedule"
                onClick={schedule}
              >
                {t('novelSchedule')}
              </Button>
            )}
            <Button
              size="s"
              variant="outlined"
              disabled={busy || provider === null || detail.status === 'completed' || detail.run.status === 'running'}
              data-testid="novel-write-next"
              onClick={writeNext}
            >
              {busy ? t('novelWritingBusy') : t('novelWriteNext')}
            </Button>
          </div>
          <p className={styles.premise}>{detail.premise}</p>
          {detail.run.error === null ? null : (
            <p className={styles.error} data-testid="novel-run-error">
              {detail.run.error}
            </p>
          )}
          <h4 className={styles.subtitle}>{t('novelOutline')}</h4>
          <ol className={styles.outline}>
            {detail.outline.chapters.map((chapter) => (
              <li key={chapter.chapterId}>
                <strong>{t('novelChapter', { order: chapter.order })}：{chapter.title}</strong>
                <span className={styles.meta}>{chapter.purpose}</span>
                <ol className={styles.scenes}>
                  {chapter.scenes.map((scene, index) => (
                    <li key={scene.sceneId}>
                      {t('novelScene', { index: index + 1 })}：{scene.goal}
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
          <section className={styles.canon} data-testid="novel-canon">
            <h4 className={styles.subtitle}>{t('novelCanon')}</h4>
            {detail.canon.length === 0 ? (
              <p className={styles.muted}>{t('novelCanonEmpty')}</p>
            ) : (
              <ul className={styles.canonList}>
                {detail.canon.map((entry) => (
                  <li key={entry.id} className={styles.canonEntry}>
                    <div>
                      <span className={styles.meta}>{entry.sourceTitle}</span>
                      <p>{entry.text}</p>
                    </div>
                    <Button
                      size="s"
                      variant="outlined"
                      disabled={busy}
                      data-testid={`novel-canon-remove-${entry.id}`}
                      onClick={() => removeCanon(entry.id)}
                    >
                      {t('novelCanonRemove')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className={styles.actions}>
              <select
                className={styles.select}
                aria-label={t('novelCanonSource')}
                data-testid="novel-canon-source"
                value={canonSource}
                onChange={(event) => setCanonSource(event.currentTarget.value)}
              >
                <option value="">{t('novelCanonSource')}</option>
                {items.filter((novel) => novel.id !== detail.id).map((novel) => (
                  <option key={novel.id} value={novel.id}>{novel.title}</option>
                ))}
              </select>
              <Button
                size="s"
                disabled={busy || canonSource === ''}
                data-testid="novel-canon-merge"
                onClick={mergeCanon}
              >
                {t('novelCanonMerge')}
              </Button>
            </div>
            <div className={styles.actions}>
              <Button
                size="s"
                variant="outlined"
                disabled={busy || provider === null}
                data-testid="novel-canon-extract"
                onClick={extractCanon}
              >
                {busy ? t('novelCanonExtracting') : t('novelCanonExtract')}
              </Button>
            </div>
            {detail.pendingCanon === null ? null : (
              <section className={styles.canonProposal} data-testid="novel-canon-pending">
                <h4 className={styles.subtitle}>{t('novelCanonPending')}</h4>
                <ul className={styles.canonList}>
                  {detail.pendingCanon.facts.map((fact) => (
                    <li key={fact.id} className={styles.canonFact}>
                      <p>{fact.text}</p>
                      {fact.sources.length === 0 ? null : (
                        <span className={styles.meta}>
                          {t('novelCanonSources')}: {fact.sources.join(', ')}
                        </span>
                      )}
                      {fact.conflicts.map((conflict) => (
                        <p key={`${fact.id}-${conflict.entryId}`} className={styles.canonConflict}>
                          {t('novelCanonConflict')} · {conflict.sourceTitle}: {conflict.reason} {conflict.text}
                        </p>
                      ))}
                    </li>
                  ))}
                </ul>
                <div className={styles.actions}>
                  <Button
                    size="s"
                    variant="outlined"
                    disabled={busy}
                    data-testid="novel-canon-discard"
                    onClick={discardCanon}
                  >
                    {t('novelCanonDiscard')}
                  </Button>
                  <Button
                    size="s"
                    disabled={
                      busy ||
                      !detail.pendingCanon.facts.some((fact) => fact.conflicts.length === 0)
                    }
                    data-testid="novel-canon-apply-safe"
                    onClick={applySafeCanon}
                  >
                    {t('novelCanonApplySafe')}
                  </Button>
                </div>
              </section>
            )}
            <p className={styles.meta}>{t('novelConcurrencyHint')}</p>
          </section>
          {detail.pendingRevision === null ? null : (
            <section className={styles.revision} data-testid="novel-pending-revision">
              <h4 className={styles.subtitle}>
                {t('novelRevision')} · {t('novelRevisionFor', { sceneId: detail.pendingRevision.sceneId })}
              </h4>
              {detail.pendingRevision.paragraphs.map((paragraph, index) => (
                <p key={`revision-${String(index)}`}>{paragraph}</p>
              ))}
              <div className={styles.actions}>
                <Button
                  size="s"
                  variant="outlined"
                  disabled={busy || detail.run.status === 'running'}
                  data-testid="novel-discard-revision"
                  onClick={() => decideRevision(false)}
                >
                  {t('novelDiscardRevision')}
                </Button>
                <Button
                  size="s"
                  disabled={busy || detail.run.status === 'running'}
                  data-testid="novel-apply-revision"
                  onClick={() => decideRevision(true)}
                >
                  {t('novelApplyRevision')}
                </Button>
              </div>
            </section>
          )}
          <TextField
            value={revisionNote}
            onChange={setRevisionNote}
            label={t('novelRevisionNote')}
            hint={null}
            error={null}
            placeholder={t('novelRevisionPlaceholder')}
            type="text"
            name="novel-revision-note"
            autoComplete="off"
            disabled={busy}
            testId="novel-revision-note"
            maxLength={500}
          />
          {detail.commits.map((commit) => (
            <article key={commit.commitId} className={styles.commit}>
              <div className={styles.commitHead}>
                <h4 className={styles.subtitle}>
                  {commit.chapterId} / {commit.sceneId}
                </h4>
                <Button
                  size="s"
                  variant="outlined"
                  disabled={busy || revisionNote.trim() === '' || provider === null || detail.run.status === 'running'}
                  data-testid={`novel-revise-${commit.sceneId}`}
                  onClick={() => revise(commit.sceneId)}
                >
                  {t('novelRevise')}
                </Button>
              </div>
              {commit.paragraphs.map((paragraph, index) => (
                <p key={`${commit.commitId}-${String(index)}`}>{paragraph}</p>
              ))}
            </article>
          ))}
        </section>
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t('novelDelete')}
        description={t('novelDeleteBody')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={busy}
        onConfirm={() => {
          if (deleting !== null) {
            remove(deleting)
            setDeleting(null)
          }
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}