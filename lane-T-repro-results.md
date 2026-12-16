# Lane T results: `installedVersion is not defined` at 94eb6cd1

| Field | Value |
|---|---|
| Question | Does the lane N failure (base `c29b69c9`) reproduce at coordinator HEAD `94eb6cd1`, or is it fixed by a merged lane? |
| Repro | **YES** |
| Exit code | **1** |
| Pass / fail | **5 passed, 1 failed** |
| Suites run | only `mac/mesh/test/phones.test.js` |

## Exact error

```
FAILED: the Mac phone stack starts with all its close listeners within the route cap
ReferenceError: installedVersion is not defined
    at /Users/AleksandrSlobodanyuk/orca/tmp/t3-n-repro/mac/mesh/main.js:1509:14
    at /Users/AleksandrSlobodanyuk/orca/tmp/t3-n-repro/mac/mesh/test/phones.test.js:111:5
    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
    at async runTests (/Users/AleksandrSlobodanyuk/orca/tmp/t3-n-repro/mac/mesh/test/lib/run.js:9:7)
```

## Passing tests

- two phones: a stack each, routed by id, what each says about itself stays with it
- a phone copy reported for the phone reaches the bus as that phone's message
- a hook set on the views proxy reaches every phone stack, later ones too
- the Phone pages show the phone that just connected, then the one picked or selected
- a phone driven through another computer: the relay is found among the sessions

## Where it comes from

`mac/mesh/main.js:1509` constructs `Updates` with
`current: installedVersion(app.getVersion(), forkBuild())`. At `94eb6cd1` the name
`installedVersion` is not defined or imported in that file, so the reference throws as soon as the
update block runs. Full log: `~/orca/tmp/t3-n-repro-run.log`.
