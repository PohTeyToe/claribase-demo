# Preflight: product notes

## The outcome

The reader runs an Airtable consultancy and hires the intern herself. In 30 seconds she should see that the applicant opened her public template, checked it the way a build is checked before handoff, found something real, and put the fix one tap away. The reply this page is after is "how did you find that?"

The page is a sample of the work I want to do: test a build before handoff, keep an automation reliable as the data under it changes, write a script for Airtable, and leave a check that can be reused. It does that on Claribase's own material.

## The finding

`Days Until Deadline` on Grant Years reads:

```
IF(AND({Application Deadline}, {Stage} = 'Prospect'), DATETIME_DIFF({Application Deadline}, TODAY(), 'days'))
```

The Stage options are Researching, Applied, Awarded, Reporting, Renewal, Declined, Closed. No Prospect. The field is blank on 15 of 15 rows. Two applications in the first stage get no countdown, and one of them asks for $30,000. Those are the template's sample records.

The headline carries the dollar figure because a blank formula field is easy to shrug at and a $30,000 deadline is not. `src/facts.js` computes it: the sum of Amount Requested over the rows the corrected formula gives a countdown to.

## Tone

It is a bug in a template its author presented, so the page treats it as a handoff check and not a callout. The headline says what one word does. The line under it says how it was found. The fix is a switch on the first screen. The closing line is what the applicant would do with this on the team: run it before every build goes to a client.

## Second check

The write-up gives the reminder as one rule: a report due today, not submitted, email the assignee. A rule that waits for "today" gets one chance per report. Four open reports in the template are already past due and that rule cannot reach them. Claribase's outage post tells clients to rerun missed automations by hand. The page lets the visitor take Airtable down for a day and see the email not go out. "Never sent" rests on an assumption, stated in small type beside it: the rule is built on Airtable's "When a record matches conditions" trigger, which fires when a record changes into the matching state, and a firing lost to an outage is not made up later. The automation itself is not in a share link, and the page says that beside the control.

The fix on the page is a different build, not a different condition: a scheduled scan every morning that finds reports due by today, not submitted and not yet reminded, emails the assignee, then ticks a Reminded checkbox as its last step. A morning lost to an outage is picked up by the next one, and a failed email leaves the box unticked. Airtable's own article on the trigger suggests a scheduled trigger with Find records for the same reason. `src/reminder.js` plays both builds and `npm test` checks them.

## Moments

1. **The calendar and the blank counter.** Sheets peel off, the flaps rest on dashes beside a red "no countdown" light, a "Passed unseen" stamp lands the day after the deadline.
2. **The switch.** Flap counters rattle and land on the real number, light crosses the desk, the calendar runs the same weeks again with the countdown showing. The red stamp on the test sheet becomes a green one.
3. **Open a folder.** The row behind it, with its field names, one click down.
4. **Any formula.** Whatever the visitor types runs on the template's rows.
5. **Take Airtable down for a day.** The envelope does not leave. Under the daily scan it leaves the next morning and the Reminded box ticks.
6. **The stamped sheet.** 18 checks stamp in, and the script's output prints beside them.

## Choices

- **One object per idea.** A calendar for time, a folder for an application, a switch for the fix.
- **Honest outcomes.** A check is green only when every row was verified. A disagreement never sits under a green stamp. Every grant and every field is counted, and the count says its scope.
- **Changed cells are reported as changed.** The rename section does not call a change wrong. It lists which formulas name the option separately.
- **Under 500 words.** Field names, formulas and evidence sit one click down.

## What I chose not to do

- **No fetch of arbitrary share links.** It would need Airtable's private share endpoint on a server.
- **No account, no token box.** The visitor is never asked for a personal access token on this page.
- **No AI call.** The page checks the template's AI field output against typed dates with plain code and says the rest needs a person.
- **No guess at how the automation is built.** The page plays the rule as written and marks the automation itself as not verified.
- **No claim about how the bug happened.** The page says what the formula asks for and what the list contains.
