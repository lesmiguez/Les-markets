/**
 * A tiny DOM construction layer on top of the signal core.
 *
 * There is no virtual DOM. `h()` builds real elements once; reactive bindings
 * update exactly the attribute or text node that changed. For a terminal that
 * repaints prices on a timer, that is both simpler and faster than diffing.
 */

import { effect, untrack, type Dispose } from './signal.ts'

export type Child = Node | string | number | null | undefined | false | Child[] | (() => Child)

type StyleMap = Partial<Record<string, string | number | null | undefined>>

export interface Props {
  class?: string | (() => string)
  id?: string
  style?: StyleMap | (() => StyleMap)
  /** Plain attributes. A function value becomes a reactive binding. */
  attr?: Record<
    string,
    | string
    | number
    | boolean
    | null
    | undefined
    | (() => string | number | boolean | null | undefined)
  >
  data?: Record<string, string | number | (() => string | number)>
  aria?: Record<string, string | number | boolean | (() => string | number | boolean)>
  on?: Partial<{
    [K in keyof HTMLElementEventMap]: (ev: HTMLElementEventMap[K]) => void
  }> &
    Record<string, ((ev: Event) => void) | undefined>
  /** Imperative escape hatch, called once with the created element. */
  ref?: (el: HTMLElement) => void
  title?: string | (() => string)
  role?: string
  tabIndex?: number
  text?: string | number | (() => string | number)
  html?: string
}

const SVG_NS = 'http://www.w3.org/2000/svg'

function applyStyle(el: HTMLElement | SVGElement, style: StyleMap): void {
  for (const [key, value] of Object.entries(style)) {
    if (value === null || value === undefined || value === '') {
      el.style.removeProperty(key)
    } else if (key.startsWith('--')) {
      el.style.setProperty(key, String(value))
    } else {
      // @ts-expect-error — indexed style assignment is intentional here
      el.style[key] = typeof value === 'number' ? `${value}px` : value
    }
  }
}

function setAttr(
  el: Element,
  name: string,
  value: string | number | boolean | null | undefined,
): void {
  if (value === null || value === undefined || value === false) el.removeAttribute(name)
  else if (value === true) el.setAttribute(name, '')
  else el.setAttribute(name, String(value))
}

export function appendChild(parent: Node, child: Child): void {
  if (child === null || child === undefined || child === false || child === '') return

  if (Array.isArray(child)) {
    for (const c of child) appendChild(parent, c)
    return
  }

  if (typeof child === 'function') {
    // Reactive region delimited by two comment anchors so siblings stay put.
    const start = document.createComment('')
    const end = document.createComment('')
    parent.appendChild(start)
    parent.appendChild(end)

    effect(() => {
      const value = child()
      // Clear the previous region.
      let node = start.nextSibling
      while (node && node !== end) {
        const next = node.nextSibling
        node.remove()
        node = next
      }
      const frag = document.createDocumentFragment()
      untrack(() => appendChild(frag, value))
      end.parentNode?.insertBefore(frag, end)
    })
    return
  }

  if (child instanceof Node) {
    parent.appendChild(child)
    return
  }

  parent.appendChild(document.createTextNode(String(child)))
}

function applyProps(el: HTMLElement | SVGElement, props: Props): void {
  if (props.class !== undefined) {
    const cls = props.class
    if (typeof cls === 'function') effect(() => setAttr(el, 'class', cls()))
    else setAttr(el, 'class', cls)
  }

  if (props.id) el.id = props.id
  if (props.role) setAttr(el, 'role', props.role)
  if (props.tabIndex !== undefined) setAttr(el, 'tabindex', props.tabIndex)

  if (props.title !== undefined) {
    const t = props.title
    if (typeof t === 'function') effect(() => setAttr(el, 'title', t()))
    else setAttr(el, 'title', t)
  }

  if (props.style) {
    const s = props.style
    if (typeof s === 'function') effect(() => applyStyle(el, s()))
    else applyStyle(el, s)
  }

  if (props.attr) {
    for (const [name, value] of Object.entries(props.attr)) {
      if (typeof value === 'function') effect(() => setAttr(el, name, value()))
      else setAttr(el, name, value)
    }
  }

  if (props.data) {
    for (const [name, value] of Object.entries(props.data)) {
      if (typeof value === 'function') effect(() => setAttr(el, `data-${name}`, value()))
      else setAttr(el, `data-${name}`, value)
    }
  }

  if (props.aria) {
    for (const [name, value] of Object.entries(props.aria)) {
      const attrName =
        name === 'label' || name.startsWith('aria-')
          ? name.startsWith('aria-')
            ? name
            : `aria-${name}`
          : `aria-${name}`
      if (typeof value === 'function') effect(() => setAttr(el, attrName, value()))
      else setAttr(el, attrName, value)
    }
  }

  if (props.on) {
    for (const [name, handler] of Object.entries(props.on)) {
      if (!handler) continue
      el.addEventListener(name, handler as EventListener)
    }
  }

  if (props.html !== undefined) el.innerHTML = props.html

  if (props.text !== undefined) {
    const t = props.text
    if (typeof t === 'function') {
      const node = document.createTextNode('')
      el.appendChild(node)
      effect(() => {
        node.data = String(t())
      })
    } else {
      el.appendChild(document.createTextNode(String(t)))
    }
  }
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (props) applyProps(el, props)
  for (const child of children) appendChild(el, child)
  return el
}

export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag)
  if (props) applyProps(el, props)
  for (const child of children) appendChild(el, child)
  return el
}

/** A document fragment from a child list — useful for returning sibling nodes. */
export function frag(...children: Child[]): DocumentFragment {
  const f = document.createDocumentFragment()
  for (const c of children) appendChild(f, c)
  return f
}

/** Reactive text node. */
export function text(value: () => string | number): Text {
  const node = document.createTextNode('')
  effect(() => {
    node.data = String(value())
  })
  return node
}

/** Conditional rendering. Both branches are lazy. */
export function when(
  condition: () => boolean,
  render: () => Child,
  fallback?: () => Child,
): () => Child {
  return () => (condition() ? render() : fallback ? fallback() : null)
}

/** Render one of several branches by key. */
export function match<T extends string | number>(
  selector: () => T,
  branches: Record<T, () => Child>,
  fallback?: () => Child,
): () => Child {
  return () => {
    const key = selector()
    const branch = branches[key]
    return branch ? branch() : fallback ? fallback() : null
  }
}

/**
 * Keyed list rendering. Items are rendered once and reused across updates so
 * that row-level DOM state (hover, focus, scroll) survives re-sorting.
 */
export function each<T>(
  items: () => readonly T[],
  key: (item: T, index: number) => string | number,
  render: (item: T, index: number) => Child,
): () => Child {
  const cache = new Map<string | number, { node: Node; dispose: Dispose }>()

  return () => {
    const list = items()
    const nextKeys = new Set<string | number>()
    const out: Node[] = []

    list.forEach((item, index) => {
      const k = key(item, index)
      nextKeys.add(k)
      const existing = cache.get(k)
      if (existing) {
        out.push(existing.node)
        return
      }
      let dispose: Dispose = () => {}
      const node = untrack(() => {
        const fragment = document.createDocumentFragment()
        const stop = effect(() => {})
        dispose = stop
        appendChild(fragment, render(item, index))
        return fragment.childNodes.length === 1 && fragment.firstChild
          ? fragment.firstChild
          : fragment
      })
      cache.set(k, { node, dispose })
      out.push(node)
    })

    for (const [k, entry] of cache) {
      if (!nextKeys.has(k)) {
        entry.dispose()
        cache.delete(k)
      }
    }

    return out
  }
}

/** Replace the contents of a host element with new children. */
export function render(host: Element, ...children: Child[]): void {
  host.replaceChildren()
  for (const child of children) appendChild(host, child)
}

/** Add a listener with automatic teardown inside the current reactive scope. */
export function listen<K extends keyof WindowEventMap>(
  target: Window | Document | Element,
  type: K | string,
  handler: (ev: never) => void,
  options?: AddEventListenerOptions,
): Dispose {
  target.addEventListener(type, handler as EventListener, options)
  return () => target.removeEventListener(type, handler as EventListener, options)
}

/** Convenience: a class list built from conditional parts. */
export function cx(
  ...parts: Array<string | false | null | undefined | Record<string, boolean>>
): string {
  const out: string[] = []
  for (const part of parts) {
    if (!part) continue
    if (typeof part === 'string') out.push(part)
    else for (const [k, v] of Object.entries(part)) if (v) out.push(k)
  }
  return out.join(' ')
}
