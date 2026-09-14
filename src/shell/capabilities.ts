/**
 * What this build of the application is allowed to do.
 *
 * There is exactly one capability today and it exists because of a single
 * rule: **the published Artifact must not be able to ingest anyone's positions
 * export.** A public page that can parse a brokerage file is a public page that
 * can be handed one, and no amount of interface copy makes that safe.
 *
 * `accountImport` is therefore a factory rather than a boolean. A boolean would
 * only hide the screen; the parser would still be in the bundle, one mistake
 * away from being reachable. A factory means the only module that imports
 * `views/importAccount.ts` is the entry point that wants it — so the Artifact
 * build, whose entry point does not, genuinely does not contain it. That is a
 * fact the build can assert rather than a rule someone has to remember.
 */
export interface AppCapabilities {
  /** Builds the account-import screen. Omit to leave the route unregistered. */
  accountImport?: () => HTMLElement
}
