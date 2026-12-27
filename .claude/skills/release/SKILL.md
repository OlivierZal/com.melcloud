---
name: release
description: Release com.melcloud to the Homey App Store, from the changelog entry to the page of the build.
disable-model-invocation: true
---

# Release to the Homey App Store

1. Choose the version. A number the store has rejected cannot be used
   again: take the next patch.
2. Write its entry in `.homeychangelog.json`, under the new version, in the
   13 languages: what a user will notice, in their words, without listing
   everything. `npm run lint:fix` writes the narrow no-break space that
   French puts before some punctuation, as `\u202F`.
3. Bump `version` in `.homeycompose/app.json`, then align `package.json`
   with `npm version X.Y.Z --no-git-tag-version`.
4. Run `npm run homey:validate`, which generates `app.json` again, then the
   full suite.
5. Open the pull request, and have it merged.
6. Publish the GitHub release `vX.Y.Z` on that commit of `main`.
   `publish.yml` uploads the app to the store.
7. Follow that run to its end. Its second job prints the page of the build
   in the run's summary: the version goes public from there, by hand.

Never bring back `update-version.yml`, which pushed to `main` by itself.
