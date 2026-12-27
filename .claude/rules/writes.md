---
paths:
  - '/app.mts'
  - 'drivers/{base,classic,home}-device.mts'
  - 'drivers/base-report.mts'
  - 'lib/unwrap-result.mts'
  - 'tests/transport-failure.ts'
  - 'tests/unit/{app,classic-device,home-base-device,unwrap-result}.test.ts'
---

# Writes, read-backs and failure lines

The record is `.claude/decisions/writes.md`. Read it before diagnosing "the
temperature reverts".

## Read-backs

- A landed write is watched for 15 minutes, on the value the model holds
  once it has resolved. A sync that reads another value after the first
  minute writes one line and ends the watch:
  `target_temperature written as 20, read back as 19 after 6 min`.
  com.heatzy writes the same words, so that one search reads both apps.
- An equal read-back confirms nothing, and a difference within the first
  minute is no finding.
- Every sync writes a capability through `setSyncedCapabilityValue`, on
  both accounts.
- A write that makes a watch stale ends it before the library syncs the
  devices: `forgetWrites` for the members of a group write.
- Rounding a setpoint to the half degree is melcloud-api's. A request it
  makes useless is folded, and the log says that it changed nothing.

## Failure lines

- A failure that came from a cloud call goes through the SDK's
  `logFailure`: one line, the label then the chain of causes, with no stack
  and no payload. A programming error keeps its object, whose stack locates
  it.
- `failureCause` hands that line the error of a failed `Result`.
- A combined write logs one line per failure (`flattenFailures`) and shows
  its user one message (`joinFailures`).
