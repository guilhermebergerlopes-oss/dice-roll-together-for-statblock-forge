# Dice Roll Together 0.2.5

Shared dice, Rest and campaign tools for Statblock Forge.

See [Release Notes 0.2.5](RELEASE-NOTES-0.2.5.md) for this update.

## Features
- GM-hosted LAN and online sessions (Supabase BYOS; optional self-hosted WSS relay).
- GM-authoritative rolls, Rest, Resources and Counters.
- Shared roll log and campaign-specific player rosters, allowed Templates and dice logs. The Roll Log shows GM-evaluated Post-Roll Rule successes for approved Forge Dice Fields.
- Campaign return codes that identify returning players.
- Manual dice pools for connected players and the active GM host, Set Dice rules, supported advantage/disadvantage and queued Add to Next Roll modifiers. GM rolls can be shared publicly or kept GM-only.
- Keep/Drop applies once across the selected dice group, including same-sided named Set Dice such as Hope and Fear, while preserving each die's label and colour in the result.
- Optional Statblock Forge integration with Atlas DiceTool/Local Player View support.
- Embedded **My character** view for connected players, mounting the selected local Forge statblock through the Forge API v3; GM approval remains required only for session rolls and Rest.

## Forge Dice Field Post-Roll Rules

For Dice Fields in the GM-selected Forge Template, the GM host runs configured post-roll rules against the individual final dice results after Atlas or the local roller completes the roll. Supported rules include success counting, success/failure cancellation, matching sets, disjoint sum combinations, total thresholds/raises, highest/lowest checks and number sequences. The rules are taken only from the GM's trusted Template contract, not from the player's roll request. Results and per-rule details are included in the shared Roll Log.

The Atlas-native roll display continues to show the raw roll; the Post-Roll success total is presented in Dice Roll Together's Roll Log.

## Formula and Atlas compatibility
- Forge resolves character Field references first, including Number/Rating formulas and Checkbox, Selection, Counter and Table values.
- The GM host checks the formula and reference keys against the GM-selected Template, applies the submitted numeric reference snapshot, then compiles dynamic dice counts and arithmetic inside dice modifiers into canonical dice notation before calling Atlas. The existing character-value verification model is unchanged.
- Atlas performs the roll once when a scene is presented. Without a presented scene, the DRT engine rolls locally. If Atlas attempts and rejects a formula, the request is rejected; it is never rolled again locally.
- Dice Field formulas support pre-roll ternary groups (`condition ? diceFormulaA : diceFormulaB`). The condition accepts arithmetic, comparisons, equality, logical operators and the safe numeric functions `floor`, `ceil`, `round`, `abs`, `min` and `max`; these functions are supported in the condition only, while each selected dice branch must use normal Forge dice notation.
- The GM resolves the condition only after applying its approved Template definition and host-confirmed character values, and validates both branches before trusting the Template.

## Online setup
Online sessions require a Supabase project. Use the in-plugin setup assistant, provide the project URL and public client key, then apply the generated SQL in the project's SQL Editor. Never use a service-role or secret key in client code. LAN and local features do not require Supabase.

## Build from source
Requires Node.js 22 or later.

```sh
npm install
npm run check
npm run build
```

The build creates `main.js`; include it with `manifest.json` and `styles.css` in the plugin folder for installation.

## Mobile compatibility

Dice Roll Together supports the **player role** on supported mobile host applications for online sessions using the configured Supabase transport. Hosting, LAN server mode, direct TLS connections, and custom relay hosting remain Desktop-only. Mobile session credentials are kept in memory in this release, so reconnecting after unloading/restarting the plugin may require joining again with the session invitation.

The Mobile workspace reserves 440px of scrollable space plus the device safe-area inset below every tab, and uses fixed field-control metrics to keep the controls aligned with the Desktop layout.

## Session Template downloads — Supabase schema 7

Session Template downloads require the schema 7 database contract. If the existing Supabase project was configured before Template downloads were added, run `SUPABASE-MIGRATION-SCHEMA-7-TEMPLATE-DOWNLOAD.sql` in the Supabase Dashboard SQL Editor. This idempotent migration updates the player inbox constraint and `drt_send_player_message` allowlist for `template.package.request`; it preserves existing campaigns, rooms, members and history.
