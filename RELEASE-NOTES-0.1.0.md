## Character sheet approval request feedback and campaign action

- Character sheet submissions now wait for an explicit `character.profile.pending` acknowledgement from the GM host after the proposal has been persisted. A successful socket send alone is no longer shown as a successful submission.
- GM-host rejections are correlated to the submission request and displayed to the player; timeouts and connection changes are also surfaced instead of silently rerendering the Session/Rest view.
- Session and Rest approval panels retain preparing, pending and error states across view rerenders, preventing duplicate submissions while the GM review is pending.
- The player sees an explicit waiting-for-GM-approval state after the host confirms receipt. The status changes to an approval confirmation when the matching approved profile arrives.
- Moved `Use campaign for next session` to the top of the Campaign settings panel and styled it as a full-width primary action for better visibility.
- Added regression tests for acknowledgement, rejection, persistent submission status and campaign button placement.

# Dice Roll Together 0.1.0

## Player roll waiting screen
- Player-originated manual dice-pool rolls, approved Dice Field rolls and direct rolls from Forge character sheets now show a blocking loading screen while waiting for the GM.
- The screen prevents repeated clicks and explains that the result will appear automatically.
- It closes on the matching GM result, a GM-only acceptance acknowledgement, rejection, disconnection or timeout. GM-only results remain hidden from the player.
- The overlay restores focus to the control that initiated the roll and supports reduced-motion preferences.

- Custom dice-pool rolls now display their authoritative result to the requesting player using the same Statblock Forge result dialog as statblock rolls; non-Forge aliases fall back to an in-app notification. GM-only visibility remains respected.

- Promoted the alpha feature set to the 0.1.0 release line.
- Includes online and LAN sessions, campaigns, return codes, GM-authoritative rolls and Rest, manual dice pools, Set Dice handling, and Statblock Forge integration.
- Includes the guided Supabase setup assistant and the faster online roll-delivery path.

## Atlas formula compilation
- Resolved Forge Dice Field formulas are normalized before reaching the Atlas DiceTool, including calculated dice counts and arithmetic inside keep/drop, reroll, explosion and success/failure modifier parameters.
- Written advantage/disadvantage is preserved and GM Set Dice completion remains applied before Atlas execution.
- Formula references are resolved by the Forge character integration; the DRT host validates the GM-selected Template contract and the declared reference snapshot.
- Atlas is called only once. A rejected/incomplete Atlas result is reported as a failed request rather than triggering a second local roll. When no presented Atlas scene is available, the DRT's own engine remains the execution path.

## Shared advantage/disadvantage clicks
- Roll-with-advantage and roll-with-disadvantage actions from Forge now use the DRT session bridge instead of bypassing the GM.
- The selected side is sent as a separate, validated request property and applied by the GM to the GM-owned Template formula after its approved Field references are resolved.
- Existing written `adv`/`dis` markers are combined consistently; opposing explicit and written sides cancel. Atlas is still called once, with no local second-roll fallback after an Atlas attempt.

## Roll Log formula disclosure
- Roll entries continue to show the originating Field label as their primary heading.
- The formula remains available in a collapsed `Show formula` disclosure, so it can be inspected on demand without cluttering the log.
- The disclosure label is localized in English and Brazilian Portuguese.

## Dedicated player dice-pool tab
- Moved the manual `Build a dice pool` builder into its own top-level tab, shown only while connected to a GM as a player.
- Character verification and GM-approved Dice Fields remain in the Session tab; disconnecting automatically returns the view to Session.

## Roll Log participant and time filters
- Added a participant filter for all participants, the GM, or an individual player.
- Added chronological sorting with newest-first and oldest-first options.
- Filters apply to both roll and Rest entries in the active session or campaign log.
- Participant and time controls are localized in English and Brazilian Portuguese.


## Custom-roll advantage availability
- Disabled manual-roll advantage and disadvantage until the player loads the GM-approved Set Dice profile.
- Each option is enabled independently only when that profile explicitly defines its rule.
- Changing character or GM session clears the loaded capabilities; unsupported selections are stripped before building the roll request.

## Rest Template matching correction
- Rest profile synchronization now uses a dedicated Rest fingerprint based on the Template ID, Fields, Rest definitions, Resource layout and hit-point header configuration.
- Dice Set differences no longer cause a false Rest Template mismatch; the complete execution fingerprint remains unchanged for verified Dice Field rolls.
- The host now reports separately when a Template is absent from the active session catalog versus when its Rest rules or Fields differ.


## Rest profile size and privacy correction
- The GM now stores only the same Rest-relevant Field properties and Resource track layout used by the player-side profile, instead of replacing them with full Forge Field/UI definitions and the entire statblock layout.
- This prevents host-side sanitization from expanding an otherwise valid profile beyond the 8 KB privacy limit.
- Counter preset projection retains only the name, maximum and regain formula needed by Rest calculations; unrelated Field appearance, layout and character data remain excluded.

## Rest formula reference diagnostics
- Failed Rest calculations now include the exact unresolved formula reference next to the affected Resource, e.g. `hit_points: missing-reference (missing_field)`.
- A Number/Rating Field that exists but has no resolvable displayed formula value is reported as an invalid reference value, rather than incorrectly as a missing Field.
- Number/Rating Fields without their own formula may use their stored numeric value when the resolved-value snapshot is unavailable; formula-backed Fields never fall back to stale raw input.

## Rest formula references

- Rest consumes Forge's displayed Number/Rating snapshot values, including formula-backed dependencies such as Daggerheart Tier.
- Limited the post-Rest fallback to non-formula Number/Rating Fields; formula-backed Fields remain unavailable if Forge cannot resolve their displayed values, rather than silently using stale inputs.
- Added a regression test proving that Rest uses the resolved displayed Tier rather than the raw stored value.

## Self-tracked Rest Resource commit correction

- Remote Rest application now follows Forge's tracked-Resource storage contract: when a Number Field has no valid external `tracks.max`, its Field value remains the maximum and its current value is stored in `__forgeResourceValues`.
- This fixes Daggerheart HP and Stress commits, where the previous validation compared the prepared current value against the top-level maximum (`hit_points: 6`, `stress: 6`).
- Resources whose `tracks.max` references a different valid Number Field continue to store their current value directly on the Resource Field.
- Added regression tests for both self-tracked and externally maxed Resources.

## Campaign character and Rest approval enforcement

- The online Rest selector now lists a character only after both independent approvals are present: the GM-approved character Template/Fields profile and the GM-approved Rest profile for current Resources, Counters and Rest references.
- Characters awaiting approval are kept outside the Rest selector. The Rest tab can submit an unapproved character sheet for GM review, then request the separate Rest-state review after the character sheet is approved.
- Campaign entry codes authorize admission to the campaign roster only; they never approve a character sheet. Players joining through either direct campaign entry or the post-join campaign return-code flow are prompted to submit a character for GM review.
- The post-join campaign return-code flow now attaches the active session player to the campaign roster and applies the same approval gate as direct campaign entry.
- Campaign players cannot submit a Rest profile or prepare a Rest operation until the corresponding character sheet is GM-approved. For Others lists and target checks also honor campaign sheet approval.
- Campaign roster identity is persisted in recoverable host state, so a reconnect after host recovery does not silently remove the campaign approval requirement. Older host snapshots without this optional field remain valid.

## Campaign first-entry versus returning-member approval correction

- A valid campaign entry code still admits the GM-rostered player automatically; that admission does not approve the character sheet.
- On the first entry for a campaign roster slot, character review is explicitly required even if the host has an older approved profile from an ordinary session.
- The campaign approval marker is written only after the GM approves a character profile while the player is attached to that roster slot. Later returns preserve that approval; a missing or revoked profile still requires review.
- Existing campaign approvals from older plugin versions are migrated only when the saved host state proves both that the same player ID was linked to the exact campaign roster entry and that the player still had a GM-approved profile. Ordinary-session approvals without that roster link do not migrate.
- The approval-required flag is now derived explicitly from campaign membership, first-entry status and approved-profile count, rather than relying only on the approved-profile list having been emptied.
- Added regression coverage for first campaign entry with an unrelated prior approval, approved campaign re-entry, revoked/missing approvals and migration of legacy campaign approval state.
- Updated campaign-entry help text to make the distinction explicit: first-time campaign entry requires a sheet review; approved campaign returns do not request another review unless the approval is missing or revoked.

## Join screen usability feedback

- The Join a session page now uses separate selectable modes for Campaign code and Standard invitation, so campaign-entry codes and ordinary invite/server fields are never displayed together.
- Standard invitation mode displays only the inputs required by the selected transport: Supabase invitation, direct host, or remote relay.
- Once the player is connected, the join form and session-mode navigation are hidden. The Session tab shows connection status, host address, TLS fingerprint, player ID and the Disconnect action; the player's roll controls remain available below.
- The two required Supabase dashboard settings now have unique numbered labels and are expanded by default. The encrypted online-identity vault remains clearly labelled optional and collapsed.
- Updated English and Brazilian Portuguese UI strings and added regression checks for the four usability changes.

## Active-session trusted Template catalog refresh

- The GM can now refresh the active session's trusted Template catalog without stopping the host. Refresh the Vault's Template list, select the exact `.forgetemplate` IDs to trust, then apply the catalog.
- Character profile approval now distinguishes a Template missing from the active trusted session catalog from a Template missing from the GM Vault. An installed Template that was not selected is identified as such, with actionable instructions.
- Existing approvals are retained when the Template ID and execution fingerprint are unchanged. Changed or removed Templates continue to revoke only the affected character and Rest approvals.

## GM-authoritative custom Set Dice identity

- Template execution fingerprints now include the selected Dice Set ID from the `.forgetemplate`, but not the contents of the separate custom Set Dice JSON file. Players therefore need the same `.forgetemplate` and Dice Set ID, not a local copy of the GM's custom JSON.
- The GM remains authoritative: session Template selection still strictly requires a valid custom Set Dice JSON in the GM Vault, the host stores its separate integrity digest, and all shared rolls use the GM-resolved Dice Set configuration.
- Player-side character verification and Dice Field preparation can build a Template-only contract when the player's Vault does not contain that custom JSON. The placeholder is explicitly marked unavailable and cannot enter the GM trusted catalog or execute a roll.
- Refreshing a GM catalog after changing only its custom Set Dice JSON updates the host's authoritative roller configuration without revoking character approval for an unchanged `.forgetemplate`. Changing the selected Dice Set ID in the Template still changes its fingerprint and revokes affected approvals.
- Added safe migration for persisted GM trusted Template catalogs and character approvals created with the previous fingerprint format.

## GM-authoritative custom Set Dice identity (integration API v3)

- Template execution identity now includes the selected Dice Set ID from the `.forgetemplate`, but excludes the contents of the separate custom Set Dice JSON. Players therefore need the same `.forgetemplate` and Dice Set ID, not a local copy of the GM's custom JSON.
- The GM remains authoritative: session Template selection requires a valid custom Set Dice JSON in the GM Vault, the host stores its separate integrity digest, and shared rolls use the GM-resolved Dice Set configuration.
- Player-side character verification and Dice Field preparation can build a Template-only contract when the player's Vault does not contain that custom JSON. The placeholder is explicitly marked unavailable and cannot enter the GM trusted catalog or execute a roll.
- Refreshing a GM catalog after changing only its custom Set Dice JSON updates the host's authoritative roller configuration without revoking character approval for an unchanged `.forgetemplate`. Changing the selected Dice Set ID in the Template still changes its fingerprint and revokes affected approvals.
- Persisted GM trusted Template catalogs and character approvals created with the previous API v2 fingerprint format migrate after their old digest is verified.
- The public Forge integration API and Template execution contract are now version 3. Plugin versions remain DRT `0.1.0` and Forge `0.6.0`.

## Campaign deletion confirmation
- Deleting a campaign now requires an explicit confirmation that names the selected campaign.
- The prompt explains that the campaign's player roster, preconfigured Templates and campaign Roll Log will be permanently removed from the current Vault.
- Cancelling the prompt leaves the campaign and its active selection unchanged.
- Deletion remains blocked while the GM host is running.
- Added English and Brazilian Portuguese confirmation text and regression coverage.
