/** @jsxImportSource preact */
import type { InputProps } from 'orca'
import type { JSX, RefObject } from 'preact'
import { useId, useLayoutEffect, useState } from 'preact/hooks'

const presets = ['blocked', 'bug', 'follow-up', 'idea', 'in-progress', 'review', 'testing', 'urgent']

type Props = {
  field: InputProps
  options: string[]
  keys: {
    ref: RefObject<HTMLInputElement>
    onKeyDown: (event: JSX.TargetedKeyboardEvent<HTMLInputElement>) => void
  }
}

function matches(value: string, caret: number, options: string[]) {
  const start = value.slice(0, caret).lastIndexOf(',') + 1
  const comma = value.indexOf(',', caret)
  const end = comma < 0 ? value.length : comma
  const normalize = (s: string) => s.trim().replace(/^#+/, '').trim().toLowerCase()
  const prefix = normalize(value.slice(start, end))
  const otherTags = value.slice(0, start) + value.slice(end)
  const used = new Set(otherTags.split(',').map(normalize).filter(Boolean))
  const choices: string[] = []
  if (used.size >= 16) return { start, end, choices }
  used.add(prefix)
  for (const tag of options) {
    const key = normalize(tag)
    if (!key.startsWith(prefix) || used.has(key)) continue
    used.add(key)
    choices.push(tag)
  }
  // Prefer the user's saved spelling and keep their tags ahead of presets.
  choices.sort((a, b) => a.localeCompare(b))
  for (const tag of presets) {
    if (tag.startsWith(prefix) && !used.has(tag)) choices.push(tag)
  }
  return { start, end, choices }
}

export function TagInput({ field, options, keys }: Props) {
  const id = useId()
  const [caret, setCaret] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [index, setIndex] = useState(-1)
  const [above, setAbove] = useState(false)
  const value = field.value ?? ''
  const { start, end, choices } = matches(value, caret, options)
  const open = expanded && !field.disabled && choices.length > 0
  const active = open && choices[index]
  function show(input: HTMLInputElement) {
    setIndex(-1)
    setExpanded(true)
    setCaret(input.selectionStart ?? input.value.length)
    const rect = input.getBoundingClientRect()
    const region = input.closest('footer, #panel')?.getBoundingClientRect()
    const below = (region?.bottom ?? window.innerHeight) - rect.bottom
    setAbove(below < 165 && below < rect.top - (region?.top ?? 0))
  }
  function hide() {
    setExpanded(false)
    setIndex(-1)
  }
  useLayoutEffect(() => {
    if (active) document.getElementById(id + '-' + index)?.scrollIntoView({ block: 'nearest' })
  }, [active, index, id])
  function accept(tag: string) {
    const left = value.slice(0, start) + (start ? ' ' : '') + tag
    const next = left + value.slice(end)
    hide()
    setCaret(left.length)
    field.onChange?.(next)
    const input = keys.ref.current
    if (input) {
      input.value = next
      input.setSelectionRange(left.length, left.length)
    }
  }
  return (
    <div class="field tag-input">
      <label for={id}>{field.label}</label>
      <input
        id={id}
        ref={keys.ref}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? id + '-list' : undefined}
        aria-activedescendant={active ? id + '-' + index : undefined}
        autoComplete="off"
        value={value}
        disabled={field.disabled}
        placeholder={field.placeholder}
        onFocus={(e) => show(e.currentTarget)}
        onClick={(e) => show(e.currentTarget)}
        onBlur={hide}
        onInput={(e) => {
          field.onChange?.(e.currentTarget.value)
          show(e.currentTarget)
        }}
        onKeyUp={(e) => {
          if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) show(e.currentTarget)
        }}
        onKeyDown={(e) => {
          if (e.isComposing) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (!open) show(e.currentTarget)
            const count = open
              ? choices.length
              : matches(value, e.currentTarget.selectionStart ?? value.length, options).choices
                  .length
            if (count)
              setIndex(
                e.key === 'ArrowDown' ? (index + 1) % count : index <= 0 ? count - 1 : index - 1,
              )
          } else if (active && (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey))) {
            e.preventDefault()
            accept(active)
          } else if (open && e.key === 'Escape') {
            e.preventDefault()
            hide()
          } else keys.onKeyDown(e)
        }}
      />
      {open && (
        <div
          role="listbox"
          id={id + '-list'}
          aria-label="Tag suggestions"
          class={'tag-options' + (above ? ' above' : '')}
        >
          {choices.map((tag, i) => (
            <div
              role="option"
              aria-label={tag}
              id={id + '-' + i}
              aria-selected={index === i}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => accept(tag)}
            >
              {tag}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
