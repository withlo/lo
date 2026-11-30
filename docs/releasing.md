# Releasing

How a maintainer releases Lo and publishes the overview checker, and the settings outside the
repository that both need. The workflows and the scripts they run say what they check.

## Releasing Lo

1. Pin the language servers and their toolchains again (`pnpm nx run lsp:pin -- <id> <version>`),
   and merge that.
2. Do a dry run on `main`, and try its files. It signs ad hoc, reads no secret and drafts nothing.

   ```sh
   gh workflow run release.yml --repo withlo/lo --ref main
   gh run download <run id> --repo withlo/lo -D <folder>
   ```

3. Push the tag `v<version>`, such as `v0.1.0` or `v0.1.0-rc.1`, on a commit `main` holds. The tag
   is the version: `package.json` stays at `0.0.0`.
4. Approve the run's `mac` job, which signs and notarizes.
5. Read the draft, edit its notes, and publish it. Re-running the workflow replaces a draft's files,
   and never changes a published release.
6. Merge the pull request the `cask` job opens on
   [withlo/homebrew-tap](https://github.com/withlo/homebrew-tap), once the tap's checks pass. A
   prerelease gets none.

A version with a prerelease part is a GitHub prerelease, which only a prerelease of Lo is offered.

### Settings Lo's releases need

GitHub creates a missing environment, without protection, the first time a job uses it, and the
workflow enforces none of this. So set each environment up before the first tag.

- **`release`:** waits for a maintainer's approval, and takes only `v*` tags. It holds the signing
  secrets, which belong here and never on the repository:
  - `MACOS_CERT_P12` and `MACOS_CERT_PASSWORD`: the Developer ID Application certificate, as a
    base64 `.p12`, and its password;
  - `NOTARY_KEY_ID`, `NOTARY_ISSUER_ID` and `NOTARY_KEY_P8`: the App Store Connect key that
    notarizes.
- **`tap`:** takes only `v*` tags, and needs no approval, since a maintainer has just published the
  release. It holds `TAP_TOKEN`, a fine-grained token whose resource owner is `withlo`, for
  `withlo/homebrew-tap` alone, with Contents and Pull requests read and write. A tag pushed with an
  edited workflow could read it, which is why it reaches only the tap, where a maintainer merges.

## Publishing the overview checker

Bump `version` in `skill/checker/package.json` and merge. The `publish` workflow publishes that
version of `@withlo/overview` to npm, with the overview skill in it.

### Settings the checker needs

- **The `npm` environment:** deployment branches and tags set to "Selected branches and tags", with
  `main` alone. "Protected branches only" won't do: while no branch is protected, it lets every
  branch deploy. Set it up before the trusted publisher, so that GitHub doesn't create it
  unprotected.
- **npm's trusted publisher,** in the package's settings on npmjs.com: GitHub Actions, `withlo`,
  `lo`, `publish.yml`, environment `npm`, allowing `npm publish`. One that doesn't publish within
  two days of being added expires, and can then only be deleted and added again, so add it just
  before the next version merges.

npm takes a trusted publisher only for a package it has. For a package it doesn't, the workflow
builds the first version and says how to publish it by hand.
