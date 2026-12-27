# Drivers and devices: the record

The dated record behind `.claude/rules/devices.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

- A device line names the unit by its MELCLOUD ID, never by its name
  (2026-11-23). `BaseMELCloudDevice` overrides `log` and `error` to
  prefix every line with `this.id`, the id the SDK's own lines carry
  (`ATA unit 123 …`, the `DeviceID` of a request), so the two read
  together and Homey's own `[Device:<uuid>]` prefix is mapped to it on
  every line. The prefix was `getName()` until then: the name is what
  its owner typed, and a diagnostic report pasted into a public issue
  reproduces every device line (a report of that day carried one beside
  the account holder's own name, which the SDK blanked in 62.3.0).
  Nothing a user typed goes into a log line: a name is for a message
  shown to that user (`errors.shutdownDisabled` lists the units it
  refuses by name, in the widget), never for the log.
- Driver ids are a store compat contract: Home drivers are namespaced
  `home-*`, Classic ids are bare — and that prefix IS the API
  membership rule. `app.mts` (`toApi`, behind `#getPairedDevices` —
  the session-lost gate and the unit-count log line) and the settings
  page (its own `toApi`) both derive an id's API from it; no list of
  driver ids per API exists anywhere, so a new driver joins its API by
  its id alone. Only the extension link keeps an explicit pair
  (`ATA_DRIVER_IDS`), because it targets the two air-to-air drivers
  specifically.
- Each API side has an intermediate driver/device base under `drivers/`
  (`classic-driver`/`classic-device`, `home-driver`/`home-device`):
  shared behavior lives there (or in the `base-*` classes when both
  sides share it); type-specific classes hold only converters,
  capability policies, and manifests.
- The power-gated `thermostat_mode` read converters stay per-driver by
  verdict (2026-08): two lines each, the destructured fields and enum
  hops differ per dialect, and the inverse off-handling lives in the
  base listener — a shared factory would outweigh the duplication.
- The Home ATA read tables' composed bijections stay as written, by
  verdict (2026-08): the four double-hop reads
  (`horizontalFromDevice[horizontalToClassic[…]]` and kin) compose ONLY
  published bijections with the app's `invertEnum` tables. Routing them
  through `toClassicAtaGroupState` would trade the enum hops for null
  handling of the group sentinels (its fields are nullable by group
  semantics), and a Classic-numbered read surface on the Home facades
  would mint a second neutral vocabulary — the exact move the
  ClassicGroupState precedent forbids. The ATW side already needs no
  conversion at all (the facades speak the normalized vocabularies).
- Zone types come from the library: `types/zone.mts` keeps only the
  app's routing shapes (`DeviceGroup`, `DeviceOrZoneData`, `ZoneData`);
  `HomeBuildingZone`/`HomeDeviceZone` — and the cross-dialect
  `FlatZone` union — are melcloud-api's, imported type-only (erased,
  so webview bundles never touch the barrel). A second ATW zone is a
  nullable read (`facade.zone2`), never a type guard: `hasClassicZone2`
  died with melcloud-api 51.0.0.
- Home drivers only ship surfaces the MELCloud Home app itself exposes,
  even when the API facade can read more — no outdoor temperature on
  Home ATW (not in the app UI). A temperature the wire does not carry
  reads `null` since melcloud-api 64.0.0, which clears the Homey value; it
  read 0 °C until then.
  Forced hot water IS app-exposed (the DHW tab's auto/heat-now toggle,
  write path live-verified), and so are the per-zone states: the app
  displays them as a projection of the top-level `OperationMode`
  (live-observed: a legionella cycle shows the zone idle), which is
  exactly what `operationalStateZone1/2` derive API-side — the Classic
  flag refinements do not exist on the Home wire.
- Home drivers compute capabilities per device from the facade — at
  pairing (`toDeviceDetails`) and again at device init
  (`getRequiredCapabilities`). `isOwner` gates NOTHING, on any driver:
  the MELCloud Home app hides the ATW power toggle and precise zone
  modes from guests, but the BFF enforces no owner/guest distinction —
  guest `curve` write and a full guest power round-trip were both
  `/context`-readback-verified (2026-07-14, via local
  probe scripts under melcloud-api's gitignored `scripts/` — research
  artifacts, not in any clone),
  as were the guest ATA writes earlier. App-UI narrowing is NOT a
  permission: only server-verified behavior gates capabilities.
- New FTC vocabulary must never crash a sync — and that tolerance lives
  in melcloud-api, not here, on BOTH dialects since 55.2.0: the ATW
  facade getters normalize the wire dialect (`HomeAtwZoneMode`,
  `operationalState` — Classic's derives the same vocabulary from its
  numeric `OperationMode`), degrading unknown zone modes to the room
  modes and an out-of-vocabulary top-level state to `null`, which the
  drivers pass through to CLEAR the Homey value (the tile shows no
  state) rather than crash. The app-side converters are plain field
  picks; the last wire-number table (`operationModeStateFromDevice`)
  died with the 55.2.0 adoption. The state stored as `defrost` is the
  FREEZE STAT, the frost protection of the installation (melcloud-api
  64.0.0 names it so, its record holds the proofs): the id stays, flows
  have it stored, and its title says "Freeze protection" in the thirteen
  languages, the history charts' own word
  (`tests/unit/operational-state-labels.test.ts`). It said "Defrost" until
  #1803 waited there, on a MELCloud Home Ecodan, for a defrost that no
  unit shows. A defrost cycle is `alarm_generic.defrost`, MELCloud
  Classic's `DefrostMode`; MELCloud Home reports none. The same boundary
  rule covers the
  other library-anchored instants the drivers read off the facades —
  `hotWater.lastLegionellaActivationEpochMs` (the year-1 "never ran"
  sentinel and garbage read `null`, shown as the shared em-dash
  marker) and the error log's `atEpochMs`/`clearedAtEpochMs` — and the
  Home energy decode (`getEnergySeries`: hour buckets, their starts as
  epoch-ms instants, kWh whatever the type): the app never re-derives
  an instant or a unit from a wall-clock wire string.
