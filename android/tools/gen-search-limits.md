# gen-search.js: known limits

`gen-search.js` reads the phone app's Kotlin with a hand-written scanner, not a compiler, so it
can't read every way of writing Kotlin. The forms below are known to give a wrong page or a missing
row. None of them occur in the app's code. If you write one in a page, `shared/test/search.js` may
still pass, so check the row's page in `SearchIndex.kt` by hand, or rewrite the code in a plainer
form.

Accepted at `fce9cdee` (review round 27, 2026-12-05).

## Wrong page or missing row

1. **An anonymous function with an expression body as an `if` branch, followed by `else`.**
   `val retry = if (v > 0) fun() = Unit else { MacRow(tr("…")); null }`. The function's range
   runs into the `else` block, so rows there go to the page that invokes `retry`, or are dropped
   when nothing invokes it. Give the function a block body.
2. **An annotation before grouping parentheses.**
   `val p = @Suppress("…") (if (v > 0) { @Composable fun() { MacRow(…) } } else null)`. The
   parentheses are read as call arguments, so deferred content is listed on the page that declares
   `p`. Drop the parentheses or the annotation.
3. **An annotated `else` block followed by an immediate call.**
   `if (…) { @Composable fun() { MacRow(…) } } else @Suppress("…") { fallback }?.invoke()`. The
   call after the block is missed, so rows go to the page that later reads the value. Move the
   annotation to the declaration.
4. **`movableContentOf` given an expression-bodied anonymous function.**
   `movableContentOf(@Composable fun() = MacRow(…))`. The content is listed where it's declared,
   not where it's invoked. Use a block body or a lambda.
5. **`lazy` with a mode argument and a named initializer.**
   `lazy(LazyThreadSafetyMode.NONE, initializer = { … })`. The initializer is listed where the
   delegate is declared. Use the trailing-lambda form `lazy(LazyThreadSafetyMode.NONE) { … }`.

## Older walk gaps (before this lane, `67f77de9`)

- A row placed directly in `DropPage`, which runs before the routing `when` and has a `Unit`
  routing entry, isn't listed.
- A row inside a default composable parameter of a local function that is never called is still
  listed.
