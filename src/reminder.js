// One report, one week, two ways to build the reminder. `down` holds the day
// offsets (0 is the due date) on which Airtable is out for the whole day.
//
// 'today' is the rule as the write-up words it, built on the trigger "When a
// record matches conditions". That trigger fires when a record changes into the
// matching state, so each report gets one firing, on its due date. This assumes
// a firing lost to an outage is not made up later.
//
// 'scan' is the fix: a trigger "At a scheduled time" every morning, a Find
// records step for reports due by today, not submitted and not yet reminded,
// then the email, then a Reminded checkbox. The checkbox is the last step, so
// a failed email leaves the report in the next morning's scan.
export function playReminder(rule, offsets, down, emailFails = new Set()) {
  let reminded = false, sent = null;
  for (const o of offsets) {
    if (down.has(o)) continue;
    const fires = rule === 'scan' ? o >= 0 && !reminded : o === 0;
    if (!fires || emailFails.has(o)) continue;
    sent = o;
    reminded = true;
  }
  return { sent, reminded };
}
