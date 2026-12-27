---
paths:
  - '**/*.{mts,ts}'
---

# Names, lint and tests

The record is `.claude/decisions/code-style.md`.

- The code adapts to the rules. Add no disable, inline or through an
  option: refactor until the rule passes. The exception is a shape where
  every compliant form reads worse; its disable says why. Remove one when
  you touch the code it guards, and never copy it.
- A metric cap holds a stated bound. Past it, extract; never raise it.
- A comment states an intent or a constraint the code cannot show, never
  its history. A name says what a thing is, never what it was.
- Static markup and styles live in `.html` and `.css`. Code builds DOM only
  for what is computed, through `createElement`.
- A value that another task may change across an `await`, such as
  `signal.aborted`, is read through a call (`signal.throwIfAborted()`):
  TypeScript has narrowed the property for good.
- Hoist the keyword when every export is a type (`export type { A, B }`),
  and keep it inline in a mixed export. No rule holds this.
- A suite that moves the clock stubs `Temporal.Now`. A faked `Date` alone
  never reaches it on a runtime that ships `Temporal`: the suite passes
  here and fails on the latest Node.
- A new test is seen failing without the behaviour it pins.
