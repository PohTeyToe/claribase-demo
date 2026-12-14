# Preflight

A handoff check for Airtable bases, run on Claribase's own public Grant Tracker template. This is the second version.

It found one thing to fix before handoff. The `Days Until Deadline` formula on the Grant Years table waits for a stage called `Prospect`, and the Stage field has no such option. The countdown is blank on all 15 rows and Airtable shows no error. Two applications still in the first stage never get a countdown, one of them a $30,000 ask.

The page shows that working, lets the visitor fix it with one switch, and then shows the rest of the check.

## What is on the page

1. **The desk.** A tear-off calendar runs through the weeks before the first deadline. Two folders hold the two applications. Each has a split-flap counter that rests on dashes and reads "no countdown" until the visitor flips the switch from `Prospect` to `Researching`. A folder opens to show the row behind it.
2. **Any formula.** The template's formulas, editable, run in the browser on the template's rows. The visitor can type their own. A name that is not an option gets underlined.
3. **The reminder rule.** Claribase's write-up gives the report reminder as "due today, not submitted, email the assignee". The visitor takes Airtable down on any day of the week around the next open report and sees whether the email goes out, under that rule and under a scheduled daily scan that emails any report due and not yet reminded.
4. **Rename an option.** Pick a Stage or Report Status option, type a new name, and see which computed cells change and which formulas hold the old name in their text.
5. **The whole check.** 18 checks, four outcomes: holds, fix before handoff, worth a look, not verified. The script that does the option check prints its output beside it and can be copied.

## Run it

```bash
npm install
npm run dev      # local server
npm test         # engine, checks, first-screen numbers and the script
npm run build    # static site in dist/
```

Node 20 or newer. No environment variables and no secrets. Deploys to Vercel as a static Vite site.

## How it works

- `src/data/template.json` is a snapshot of the public template: every table, field, formula, option list and record, in the shape Airtable's "Get base schema" endpoint returns.
- `src/formula.js` turns formula text into a tree. `src/engine.js` evaluates it, with roll-ups and lookups across linked records. 44 functions are supported, each with its argument count checked before any row runs. Anything else is refused with a plain message.
- `src/deadOptions.js` is the check that generalises. It parses every formula and finds comparisons between a single-select field and text that is not one of its options. `= 'Old name'` is reported as never true, `!= 'Old name'` as true on every row. Text inside a quoted string is never read as code. A formula that does not parse is listed as unread.
- `src/checks.js` is the test run. A check is green only when every item it looked at was verified. What a share link does not expose is reported as not verified.
- `src/facts.js` works out every number on the first screen, including the $30,000 in the headline and the dates the calendar runs between.
- `src/reminder.js` plays one report through a week under the reminder as written and under the daily scan.
- `src/script.js` builds the copyable script from `formula.js` and `deadOptions.js`, the same two files the page runs.
- `test/engine.test.mjs` recomputes all 161 formula and roll-up cells in the snapshot and fails if any differs from the value Airtable returned. It also checks rounding and timestamps against Airtable's formula reference, the argument count of every function, both reminder builds, and runs the copyable script as written.

## Real and not real

Real:

- The template's structure: tables, fields, formulas, option lists, field notes, and the values Airtable computed. Read on 2026-12-14 from the public share link `https://airtable.com/app8FVjcKLimBe4HK/shrVYhVtMF3PrBt9C`. No login was used.
- The finding, and every number on the page. Each is computed from the snapshot at load. `npm test` asserts them.
- The reminder rule's wording, from Claribase's write-up of the template.

Sample data, labelled on the page:

- The template's records. Claribase wrote them for a fictional nonprofit, so the "$30,000 ask", the grants, the reports and the staff names are sample records. The page says so beside the folders, the formula rows and the reminder.

Changed or left out:

- One option in the template's Assignee dropdown is a real person's name. It is replaced with "Staff member 4" in the snapshot. The other three names are fictional, as the template's own field note says.
- Long AI field answers and funder notes are trimmed. The "How to Apply" answers are dropped because one quotes a third party's name. The AI demo table has no rows in the snapshot. Its six fields are kept and counted.

Simulated:

- The calendar. It pretends the date and reads nothing live from Airtable. It opens 30 days before the first of the two deadlines, 30 being the "due soon" window in the template's own Urgency formula, and ends on the day the template was read.
- The fix. It changes the formula on this page only. `Researching` as the replacement for `Prospect` is a best guess: it is the first stage on the list, and the Stage field note still says "Prospect through Renewal".
- The reminder. The automation is not in a share link. The page plays the rule as the write-up words it, and "open" means the template's own Is Open field. "Never sent" assumes the rule runs on Airtable's "When a record matches conditions" trigger and that a firing lost to an outage is not made up later. The page says so beside the verdict. The daily scan is a suggestion, not something in the template: a scheduled trigger, a Find records step for reports due by today, not submitted and not yet reminded, the email, then a Reminded checkbox ticked last. It has not been built in Airtable.
- The rename section. It works on a copy in memory and assumes Airtable's documented behaviour: renaming an option updates records, and formula text that names the option is left as written.

Not tested:

- The copyable script has not been run inside Airtable. I have no Airtable account. `npm test` runs the script text as written against the snapshot with stand-ins for Airtable's `input`, `output` and `remoteFetchAsync`.
- Automations and interfaces. A share link does not include them.

About the snapshot: the share page loads its data from an endpoint Airtable does not document. Nothing on this page calls it. The snapshot was read once, on 2026-12-14, and is kept in the repo so the page never depends on that endpoint.

## Sources

- Template: https://airtable.com/app8FVjcKLimBe4HK/shrVYhVtMF3PrBt9C
- Claribase's write-up of the template, with the reminder rule: https://claribase.com/grant-tracking-in-airtable-for-nonprofits/
- Claribase on outages and rerunning missed automations: https://claribase.com/what-to-do-when-airtable-is-down/
- Airtable on the "When a record matches conditions" trigger: https://support.airtable.com/articles/7369519794-airtable-automation-trigger-when-record-matches-conditions
- Airtable formula reference: https://support.airtable.com/docs/formula-field-reference
- Airtable field model (formula text and select options in the schema API): https://airtable.com/developers/web/api/field-model
- Airtable Scripting API: https://airtable.com/developers/scripting/api

## About

Made independently from public material. Claribase didn't ask for this and isn't involved.

Built by Abdallah Safi, an undergraduate Computer Engineering student at Toronto Metropolitan University who builds full-stack web apps and AI agent features. GitHub: https://github.com/PohTeyToe. Portfolio: https://abdallah-safi.vercel.app
