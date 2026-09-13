/**
 * Build-pipeline tests.
 *
 * The CSS minifier is the one piece of the build that can silently change the
 * meaning of hand-authored source. An earlier regex implementation turned
 * `calc(100% + 8px)` into `calc(100%+8px)` — invalid CSS, dropped at parse
 * time, and invisible in every check we had: the build succeeded, the bundle
 * was smaller, and two z-indexes and one popover offset quietly stopped
 * working. These tests pin the cases that broke.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

// @ts-expect-error — the build pipeline is plain .mjs with no type declarations.
import { minifyCss } from '../tools/build.mjs'

const minify = minifyCss as (css: string) => string

describe('CSS minifier', () => {
  test('keeps the whitespace calc() requires around + and −', () => {
    assert.equal(minify('.a { top: calc(100% + 8px); }'), '.a{top:calc(100% + 8px)}')
    assert.equal(minify('.a { width: calc(100% - var(--x)); }'), '.a{width:calc(100% - var(--x))}')
    assert.equal(
      minify('.a { z-index: calc(var(--z-modal) + 1); }'),
      '.a{z-index:calc(var(--z-modal) + 1)}',
    )
  })

  test('nested calc() survives', () => {
    assert.equal(
      minify('.a { margin: calc(var(--s) * -1) calc(var(--t) + 2px); }'),
      '.a{margin:calc(var(--s) * -1) calc(var(--t) + 2px)}',
    )
  })

  test('does not touch the inside of a quoted string', () => {
    assert.equal(minify('.a::after { content: "a; b : c"; }'), '.a::after{content:"a; b : c"}')
    assert.equal(minify(".a::after { content: 'x  y'; }"), ".a::after{content:'x  y'}")
    assert.equal(minify('.a::after { content: "\\"; }"; }'), '.a::after{content:"\\"; }"}')
  })

  test('collapses whitespace around structural characters in selectors', () => {
    assert.equal(minify('.a > .b , .c ~ .d { color : red ; }'), '.a>.b,.c~.d{color:red}')
    assert.equal(minify('.a + .b { color: red; }'), '.a+.b{color:red}')
  })

  test('preserves descendant combinators, which are whitespace', () => {
    assert.equal(minify('.a  .b { color: red; }'), '.a .b{color:red}')
    assert.equal(minify('.a { border: 1px  solid  var(--x); }'), '.a{border:1px solid var(--x)}')
  })

  test('strips comments but not comment-like text inside strings', () => {
    assert.equal(minify('/* hello */ .a { color: red; }'), '.a{color:red}')
    assert.equal(
      minify('.a { content: "/* not a comment */"; }'),
      '.a{content:"/* not a comment */"}',
    )
  })

  test('drops the final semicolon in a block', () => {
    assert.equal(minify('.a { color: red; background: blue; }'), '.a{color:red;background:blue}')
  })

  test('leaves media queries parseable', () => {
    assert.equal(
      minify('@media (max-width: 720px) { .a { color: red; } }'),
      '@media (max-width: 720px){.a{color:red}}',
    )
  })

  test('handles url() and data URIs', () => {
    assert.equal(
      minify('.a { background: url(data:image/svg+xml;utf8,<svg/>); }'),
      '.a{background:url(data:image/svg+xml;utf8,<svg/>)}',
    )
  })
})
