/** @jsxImportSource preact */
import type * as UI from 'orca'
import { type ComponentChildren, type JSX } from 'preact'
import { useState, useLayoutEffect, useRef } from 'preact/hooks'
export { atom, read, set, on, plugin } from './state'
import { TagInput } from './tag-input'
export { Markdown } from './markdown'

type Props<T> = Omit<T, 'children'> & { children?: ComponentChildren }
const gap = { none: 0, xs: 4, sm: 8, md: 12, lg: 16 }
export function Box({
  children,
  className,
  direction = 'column',
  align,
  justify,
  wrap,
  grow,
  shrink,
  gap: spacing = 'none',
  padding = 'none',
  paddingX = padding,
  background,
  border,
  radius,
  width,
  height,
  scroll,
}: Props<UI.BoxProps> & { className?: string }) {
  const style: JSX.CSSProperties = {
    flexDirection: direction,
    alignItems: align,
    justifyContent: justify === 'between' ? 'space-between' : justify,
    flexWrap: wrap ? 'wrap' : undefined,
    flexGrow: grow ? 1 : 0,
    flexShrink: shrink === false ? 0 : 1,
    width,
    height,
    gap: gap[spacing],
    padding: gap[padding] + 'px ' + gap[paddingX] + 'px',
    overflowY: scroll === 'y' ? 'auto' : undefined,
  }
  return (
    <div
      class={[
        'box',
        className,
        background && 'bg-' + background,
        border && 'border',
        border === 'accent' && 'accent',
        radius && 'radius-' + radius,
      ]
        .filter(Boolean)
        .join(' ')}
      style={style}
    >
      {children}
    </div>
  )
}
export function Stack(p: Props<UI.StackProps>) {
  return <Box gap="sm" {...p} />
}
export function Row(p: Props<UI.RowProps>) {
  return <Box direction="row" align="center" gap="sm" {...p} />
}
export function Grid(p: Props<UI.GridProps>) {
  return <div class="grid">{p.children}</div>
}
export function Text({
  children,
  tone = 'neutral',
  size = 'md',
  weight,
  muted,
  truncate,
  icon,
}: Props<UI.TextProps> & { icon?: string }) {
  return (
    <span
      class={['text', tone, size, weight, muted && 'muted', truncate && 'truncate']
        .filter(Boolean)
        .join(' ')}
    >
      {icon && <Icon name={icon} />}
      {children}
    </span>
  )
}
export function Heading({ level = 1, children }: Props<UI.HeadingProps>) {
  const Tag = level === 1 ? 'h1' : level === 2 ? 'h2' : 'h3'
  return <Tag>{children}</Tag>
}
export function Badge({ children, tone = 'neutral' }: Props<UI.BadgeProps>) {
  return <span class={'badge ' + tone}>{children}</span>
}
export function Separator() {
  return <hr />
}
const paths: Record<string, string> = {
  refresh: 'M3 12a9 9 0 0 1 15-6.7L21 8m0-5v5h-5M21 12a9 9 0 0 1-15 6.7L3 16m0 5v-5h5',
  folder: 'M2 6Q2 4 4 4H9L12 7H20Q22 7 22 9V18Q22 20 20 20H4Q2 20 2 18Z',
  activity: 'M2 12H7L10 3L14 21L17 12H22',
  bell: 'M4 17H20L18 14V9A6 6 0 0 0 6 9V14ZM10 20Q12 23 14 20',
  edit: 'M3 4H12L21 13L13 21L3 11ZM8 8a1 1 0 1 0 .1 0',
  check: 'M4 12L9 17L20 6',
  add: 'M4 12H20M12 4V20',
  flag: 'M5 21V3L19 8L5 13',
  branch: 'M6 3V17M6 17Q18 17 18 7M6 17a2 2 0 1 0 .1 0M18 7a2 2 0 1 0 -.1 0',
  search: 'M17 10A7 7 0 1 0 3 10A7 7 0 1 0 17 10M15 15L21 21',
  book: 'M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20',
  'file-text': 'M5 2H14L19 7V22H5ZM9 11H15M9 15H15',
  lightbulb: 'M9 17Q9 15 7 13A7 7 0 1 1 17 13Q15 15 15 17ZM10 21H14',
  link: 'M8 16L16 8M7 11L5 13A4 4 0 1 0 11 19L13 17M11 7L13 5A4 4 0 1 1 19 11L17 13',
  pin: 'M14 3l7 7-2 2-2-1-5 5v3l-1 1-7-7 1-1h3l5-5-1-2zM8 16l-5 5',
  star: 'M12 2L15 9L22 10L17 15L18 22L12 18L6 22L7 15L2 10L9 9Z',
}
function Icon({ name }: { name?: string }) {
  return name && paths[name] ? (
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  ) : null
}
export function Button({
  children,
  variant = 'outline',
  tone = 'neutral',
  size = 'md',
  icon,
  tooltip,
  disabled,
  onPress,
  label,
  compactIcon,
  pressed,
}: Props<UI.ButtonProps> & { label?: string; compactIcon?: string; pressed?: boolean }) {
  return (
    <button
      class={['action', variant, size, tone, (label || compactIcon) && 'icon-only'].filter(Boolean).join(' ')}
      disabled={disabled}
      title={tooltip || label}
      aria-label={compactIcon ? tooltip : label}
      aria-pressed={pressed}
      onClick={() => onPress?.()}
    >
      <Icon name={compactIcon ?? icon} />
      {compactIcon ? null : typeof children === 'string' ? <span>{children}</span> : children}
    </button>
  )
}
export const IconButton = Button
export function Spinner({ label }: UI.SpinnerProps) {
  return (
    <span role="status" aria-label={label} class="spinner">
      <Icon name="refresh" />
    </span>
  )
}
export function Card({ title, description, children }: Props<UI.CardProps>) {
  return (
    <section class="card">
      {title && <strong>{title}</strong>}
      {description && <small>{description}</small>}
      {children}
    </section>
  )
}
export function Callout({ tone, title, children }: Props<UI.CalloutProps>) {
  return (
    <section role="status" class={'card ' + tone}>
      {title && <strong>{title}</strong>}
      {children}
    </section>
  )
}
export function List({ label, children }: Props<UI.ListProps>) {
  return (
    <div aria-label={label} class="list">
      {children}
    </div>
  )
}
export function ListItem({
  title,
  description,
  icon,
  onPress,
  children,
  disabled,
  current,
  sessionStatus,
}: Props<UI.ListItemProps> & { sessionStatus?: string }) {
  const content = (
    <>
      <Icon name={icon} />
      <span class="entry-copy">
        {title}
        {description && (
          <small>
            {description}
            {sessionStatus && <> · <span class="session-status">{sessionStatus}</span></>}
          </small>
        )}
        {children}
      </span>
    </>
  )
  return onPress ? (
    <button class="entry" aria-current={current} disabled={disabled} onClick={() => onPress()}>
      {content}
    </button>
  ) : (
    <div class="entry">{content}</div>
  )
}
function field(p: UI.InputProps | UI.TextareaProps | UI.SelectProps) {
  return { 'aria-label': p.label, disabled: p.disabled, value: p.value ?? p.defaultValue ?? '' }
}
// A draft may remount when sessions reorder. Only an explicit click should take focus.
const handledFocus = new WeakSet<object>()
type EditorKeys = { focusRequest?: object; onEscape?: () => void }
function useEditorKeys<T extends HTMLInputElement | HTMLTextAreaElement>(
  p: (UI.InputProps | UI.TextareaProps) & EditorKeys,
) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const request = p.focusRequest
    if (!request || handledFocus.has(request)) return
    handledFocus.add(request)
    ref.current?.focus()
  }, [p.focusRequest])
  return {
    ref,
    onKeyDown(e: JSX.TargetedKeyboardEvent<T>) {
      if (e.isComposing) return
      if (e.key === 'Escape' && p.onEscape) {
        e.preventDefault()
        p.onEscape()
      } else if (
        e.key === 'Enter' &&
        p.onSubmit &&
        (e.currentTarget instanceof HTMLInputElement || e.ctrlKey || e.metaKey)
      ) {
        e.preventDefault()
        p.onSubmit(e.currentTarget.value)
      }
    },
  }
}
export function Input(p: UI.InputProps & EditorKeys & { tagOptions?: string[] }) {
  const keys = useEditorKeys<HTMLInputElement>(p)
  if (p.tagOptions) return <TagInput options={p.tagOptions} field={p} keys={keys} />
  return (
    <label class="field">
      {!p.labelHidden && p.label}
      <input
        {...field(p)}
        {...keys}
        type={p.type}
        autoComplete={p.type === 'password' ? 'new-password' : undefined}
        readOnly={!p.onChange}
        placeholder={p.placeholder}
        maxLength={p.maxLength}
        onInput={(e) => p.onChange?.(e.currentTarget.value)}
      />
    </label>
  )
}
export function Textarea(p: UI.TextareaProps & EditorKeys) {
  return (
    <label class="field">
      {!p.labelHidden && p.label}
      <textarea
        {...field(p)}
        {...useEditorKeys<HTMLTextAreaElement>(p)}
        placeholder={p.placeholder}
        rows={p.rows}
        maxLength={p.maxLength}
        onInput={(e) => p.onChange?.(e.currentTarget.value)}
      />
    </label>
  )
}
export function Checkbox(p: UI.CheckboxProps) {
  return (
    <label class="check">
      <input
        type="checkbox"
        checked={p.checked}
        disabled={p.disabled}
        onChange={(e) => p.onChange?.(e.currentTarget.checked)}
      />
      {p.label}
    </label>
  )
}
export function Select(p: UI.SelectProps) {
  return (
    <label class="field">
      {!p.labelHidden && p.label}
      <select {...field(p)} onChange={(e) => p.onChange?.(e.currentTarget.value)}>
        {p.options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}
export function Collapsible(p: Props<UI.CollapsibleProps> & { count?: number }) {
  const [expanded, setExpanded] = useState(p.defaultOpen ?? false)
  const open = p.open ?? expanded
  return (
    <div class="disclosure">
      <button
        class={p.count === undefined ? 'entry' : 'entry section-toggle'}
        aria-expanded={open}
        onClick={() => {
          setExpanded(!open)
          p.onChange?.(!open)
        }}
      >
        {p.count !== undefined ? (
          <>
            <strong>{p.title}</strong>
            <span aria-hidden="true">{open ? '⌄' : '›'}</span>
            <Badge>{p.count}</Badge>
          </>
        ) : (
          <span class="entry-copy">
            <strong>
              {p.title} {open ? '⌄' : '›'}
            </strong>
            {p.description && <small>{p.description}</small>}
          </span>
        )}
      </button>
      {open && p.children}
    </div>
  )
}
export function Tree(p: UI.TreeProps) {
  const [open, change] = useState(new Set(p.defaultExpanded))
  function rows(items: readonly UI.TreeItem[]): ComponentChildren {
    return items.map((item) => {
      const { key, children } = item
      const expanded = open.has(key)
      const branch = !!children?.length
      const group = branch && key.startsWith('group:')
      function toggle() {
        const next = new Set(open)
        if (expanded) next.delete(key)
        else next.add(key)
        change(next)
      }
      function move(e: JSX.TargetedKeyboardEvent<HTMLButtonElement>) {
        const button = e.currentTarget
        const direction = e.key
        if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(direction)) return
        e.preventDefault()
        if (direction === 'ArrowLeft') {
          if (branch && expanded) toggle()
          else
            button
              .closest('ul')
              ?.parentElement?.querySelector<HTMLButtonElement>(':scope > .tree-row > .entry')
              ?.focus()
          return
        }
        if (direction === 'ArrowRight') {
          if (branch && !expanded) toggle()
          else button.closest('li')?.querySelector<HTMLButtonElement>(':scope > ul .entry')?.focus()
          return
        }
        const entries = Array.from(
          button.closest('.tree')!.querySelectorAll<HTMLButtonElement>('.entry'),
        )
        entries[entries.indexOf(button) + (direction === 'ArrowUp' ? -1 : 1)]?.focus()
      }
      return (
        <li key={key}>
          <div class="tree-row">
            {!!children?.length && (
              <button
                aria-label={'Toggle ' + item.label}
                aria-expanded={expanded}
                onClick={toggle}
                tabIndex={-1}
              >
                {expanded ? '⌄' : '›'}
              </button>
            )}
            <button
              class="entry"
              aria-current={p.selected === key}
              aria-expanded={branch ? expanded : undefined}
              onKeyDown={move}
              onClick={() => (group ? toggle() : p.onSelect?.({ key }))}
            >
              <span class="entry-copy">
                {item.label}
                <small>{item.description}</small>
              </span>
            </button>
          </div>
          {expanded && children && <ul>{rows(children)}</ul>}
        </li>
      )
    })
  }
  return (
    <ul class="tree" aria-label={p.label}>
      {rows(p.items)}
    </ul>
  )
}
