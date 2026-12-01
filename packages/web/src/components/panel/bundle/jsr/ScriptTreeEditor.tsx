/** Recursive editor for one JSR script tree. The tree is a pure draft until the caller saves it. */
import { useTranslate } from '../../../../i18n/index.js'
import { Button } from '../../../base/Button.js'
import { IconButton } from '../../../base/IconButton.js'
import { IconPlus16, IconTrash16 } from '../../../base/icons-extra.js'
import { TextArea } from '../../../base/TextArea.js'
import { TextField } from '../../../base/TextField.js'
import { Toggle } from '../../../base/Toggle.js'
import {
  appendScriptNode,
  removeScriptNode,
  updateScriptNode,
  type ScriptNodeDraft,
} from './tree.js'
import styles from './ScriptTreeEditor.module.css'

interface ScriptTreeEditorProps {
  readonly nodes: readonly ScriptNodeDraft[]
  readonly onChange: (nodes: readonly ScriptNodeDraft[]) => void
  readonly testIdPrefix: string
}

const newNode = (kind: 'script' | 'folder'): ScriptNodeDraft => ({
  id: crypto.randomUUID(),
  name: kind === 'folder' ? 'Folder' : 'Script',
  kind,
  enabled: true,
  content: '',
  children: [],
  rest: {},
})

interface NodeEditorProps extends ScriptTreeEditorProps {
  readonly node: ScriptNodeDraft
  readonly depth: number
}

const NodeEditor = ({ nodes, onChange, node, depth, testIdPrefix }: NodeEditorProps) => {
  const t = useTranslate()
  const update = (patch: Partial<ScriptNodeDraft>): void =>
    onChange(updateScriptNode(nodes, node.id, (current) => ({ ...current, ...patch })))
  const addChild = (kind: 'script' | 'folder'): void =>
    onChange(appendScriptNode(nodes, node.id, newNode(kind)))
  return (
    <li className={styles.node}>
      <div className={styles.nodeHead}>
        <span className={styles.kind}>
          {node.kind === 'folder' ? t('jsrFolder') : t('jsrScript')}
        </span>
        <div className={styles.nameField}>
          <TextField
            value={node.name}
            onChange={(name) => update({ name })}
            label={null}
            ariaLabel={t('jsrNodeName')}
            hint={null}
            error={null}
            placeholder={t('jsrNodeName')}
            type="text"
            name=""
            autoComplete="off"
            disabled={false}
            testId={`${testIdPrefix}-name-${node.id}`}
            maxLength={null}
          />
        </div>
        <Toggle
          checked={node.enabled}
          onChange={(enabled) => update({ enabled })}
          label={t('jsrNodeEnabled')}
          description={null}
          disabled={false}
          testId={`${testIdPrefix}-enabled-${node.id}`}
        />
        {node.kind === 'folder' ? (
          <>
            <Button variant="outlined" size="s" onClick={() => addChild('script')}>
              <IconPlus16 />
              {t('jsrAddScript')}
            </Button>
            <Button variant="outlined" size="s" onClick={() => addChild('folder')}>
              <IconPlus16 />
              {t('jsrAddFolder')}
            </Button>
          </>
        ) : null}
        <IconButton
          size="xs"
          tone="tertiary"
          icon={<IconTrash16 />}
          tooltip={t('jsrDeleteNode')}
          onClick={() => onChange(removeScriptNode(nodes, node.id))}
        />
      </div>
      {node.kind === 'script' ? (
        <details className={styles.content}>
          <summary>{t('jsrNodeContent')}</summary>
          <TextArea
            value={node.content}
            onChange={(content) => update({ content })}
            label={null}
            ariaLabel={t('jsrNodeContent')}
            hint={null}
            error={null}
            placeholder=""
            rows={6}
            minRows={4}
            maxRows={24}
            monospace
            disabled={false}
            testId={`${testIdPrefix}-content-${node.id}`}
            spellCheck={false}
          />
        </details>
      ) : null}
      {node.children.length === 0 ? null : (
        <ul className={styles.children}>
          {node.children.map((child) => (
            <NodeEditor
              key={child.id}
              nodes={nodes}
              onChange={onChange}
              node={child}
              depth={depth + 1}
              testIdPrefix={testIdPrefix}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

/** Root list plus the add controls for one tree. */
export const ScriptTreeEditor = ({ nodes, onChange, testIdPrefix }: ScriptTreeEditorProps) => {
  const t = useTranslate()
  return (
    <div className={styles.editor}>
      <div className={styles.toolbar}>
        <Button
          variant="outlined"
          size="s"
          data-testid={`${testIdPrefix}-add-script`}
          onClick={() => onChange([...nodes, newNode('script')])}
        >
          <IconPlus16 />
          {t('jsrAddScript')}
        </Button>
        <Button
          variant="outlined"
          size="s"
          data-testid={`${testIdPrefix}-add-folder`}
          onClick={() => onChange([...nodes, newNode('folder')])}
        >
          <IconPlus16 />
          {t('jsrAddFolder')}
        </Button>
      </div>
      {nodes.length === 0 ? (
        <p className={styles.empty}>{t('jsrEmpty')}</p>
      ) : (
        <ul className={styles.roots}>
          {nodes.map((node) => (
            <NodeEditor
              key={node.id}
              nodes={nodes}
              onChange={onChange}
              node={node}
              depth={0}
              testIdPrefix={testIdPrefix}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
