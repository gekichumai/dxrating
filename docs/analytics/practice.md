# Chart lookup and repeat score updates

[gekichumai/meta#127](https://github.com/gekichumai/meta/issues/127) asks whether people who look up charts
come back to keep scores. Use read-only HogQL in PostHog project 65078. All windows use Asia/Singapore time,
inclusive starts and exclusive ends. Publish only the aggregates. The queries count observed web identities
on `dxrating.net`. Clearing storage, using more than one browser and identity merges can change the counts.

The [human DAU rules](human-dau.md#web-rules) measure reach. These queries use the same production web scope
as the December chart lookup review, without either DAU filter. Report v1 and v2 alongside these results.
Keep the [December mobile sensitivity check](human-dau.md#mobile-spike-on-10-and-11-december-2026)
separate. A phone's screen dimensions tell us nothing about whether its owner saved a score.

## Weekly repeat updates and sharing

Count a person once in a week if they **typed a score or completed a manual import on at least two distinct
Singapore dates**. The two days may use different methods. Ten entries and one import on Tuesday count as one
day. Report `two_day_updaters`, `updaters` and the former divided by the latter when the denominator is positive.
Use the same Wednesday through Tuesday weeks as the 2026-12-16 review. The example compares 2–8 and 9–15 December.
For a launch read, replace both dates with Wednesdays bounding complete weeks after deployment.

- `rating_calculator_entry_saved` covers adds and updates. Both entry points send it. Keep older events with no
  `source` in the total. `source = 'chart'` isolates the new shortcut. A save followed by undo still records intent.
  Report people who undid a chart entry separately.
- `rating_import_succeeded` counts only with `trigger = 'manual'`. A successful refresh can leave the best score
  unchanged. Ignore automatic imports, missing triggers, starts, failures, background jobs and recap views.
- `practice_goal_changed` with `action = 'add'` includes accepting new targets from a shared list. Neither pinning
  nor accepting a target counts as a score update.

The [event definitions](../../apps/web/src/lib/analytics.ts) and [sharing component](../../apps/web/src/components/practice/SharePractice.tsx)
distinguish three actions on `practice_share`.

| Action | What the event establishes |
|---|---|
| `copied` | The clipboard write succeeded. Copying the fallback text by hand is unobserved. |
| `opened` | A valid preview loaded. The sender can open their own link. |
| `accepted` | The visitor chose to add at least one missing chart. Existing goals stay in place. |

The last three columns count distinct people per action. A link can reach several people, and the events carry
no shared link identifier. Dividing acceptances by copies would mix different populations. Mark the chart,
goal and sharing columns **unavailable** for weeks before those events shipped.

```sql
SELECT week_start,
  countIf(update_days >= 1) AS updaters,
  countIf(update_days >= 2) AS two_day_updaters,
  countIf(chart_save) AS chart_savers,
  countIf(undid) AS chart_undoers,
  countIf(added) AS goal_adders,
  countIf(copied) AS copiers,
  countIf(opened) AS openers,
  countIf(accepted) AS accepters
FROM (
  SELECT toStartOfWeek(toDate(timestamp) - 2, 1) + 2 AS week_start, person_id,
    uniqExactIf(toDate(timestamp), event = 'rating_calculator_entry_saved'
      OR (event = 'rating_import_succeeded' AND properties.trigger = 'manual')) AS update_days,
    max(event = 'rating_calculator_entry_saved' AND properties.source = 'chart') AS chart_save,
    max(event = 'chart_score_undone') AS undid,
    max(event = 'practice_goal_changed' AND properties.action = 'add') AS added,
    max(event = 'practice_share' AND properties.action = 'copied') AS copied,
    max(event = 'practice_share' AND properties.action = 'opened') AS opened,
    max(event = 'practice_share' AND properties.action = 'accepted') AS accepted
  FROM events
  WHERE timestamp >= toDateTime('2026-12-02 00:00:00') AND timestamp < toDateTime('2026-12-16 00:00:00')
    AND properties.$lib = 'web' AND properties.$host = 'dxrating.net'
    AND event IN ('rating_calculator_entry_saved','rating_import_succeeded','chart_score_undone',
                  'practice_goal_changed','practice_share')
  GROUP BY week_start, person_id)
GROUP BY week_start ORDER BY week_start
```

## Chart openers with a complete 14-day follow-up

1. Take each person's first `sheet_content_viewed` in the intake window, 2026-11-18 through 2026-12-01.
   This captures chart opens from lists and tiles. Direct visits can be missed.
2. Exclude anyone with a typed score or **any** successful import, including automatic, in the 28 days immediately
   before that view. Keep the timestamp precision to catch earlier activity on the same day. This establishes a gap
   in observed updates. A local save can still exist.
3. Require 14 full calendar days after the opening day. Count each person once per outcome on D1–D14.
   `score_later_day / eligible` is the share who returned to update a score deliberately.
   `revisit / eligible` tracks repeat lookup, including searches triggered by filter changes.
   `saved_24h / eligible` measures typed entry in the first 24 hours. The outcomes can overlap.

For a new run, start reading events 28 days before intake. Stop intake at least 14 days before the exclusive
data cutoff. Keep incomplete cohorts out of both numerator and denominator. The Monday labels below group
the first views, so the outer two intake weeks are partial. Sum counts before dividing across weeks.

```sql
SELECT toStartOfWeek(toDate(landing), 1) AS given_week, count() AS eligible,
  countIf(arrayExists(t -> t >= landing AND t < landing + INTERVAL 1 DAY, saves)) AS saved_24h,
  countIf(arrayExists(d -> d > toDate(landing) AND d <= toDate(landing) + 14, browse_dates)) AS revisit,
  countIf(arrayExists(d -> d > toDate(landing) AND d <= toDate(landing) + 14, score_dates)) AS score_later_day
FROM (
  SELECT person_id,
    minIf(timestamp, event = 'sheet_content_viewed'
      AND timestamp >= toDateTime('2026-11-18 00:00:00')) AS landing,
    groupArrayIf(timestamp, event IN ('rating_calculator_entry_saved','rating_import_succeeded')) AS records,
    groupArrayIf(timestamp, event = 'rating_calculator_entry_saved') AS saves,
    groupUniqArrayIf(toDate(timestamp), event IN ('sheet_content_viewed','sheet_search_performed')) AS browse_dates,
    groupUniqArrayIf(toDate(timestamp), event = 'rating_calculator_entry_saved'
      OR (event = 'rating_import_succeeded' AND properties.trigger = 'manual')) AS score_dates
  FROM events
  WHERE timestamp >= toDateTime('2026-10-21 00:00:00') AND timestamp < toDateTime('2026-12-16 00:00:00')
    AND properties.$lib = 'web' AND properties.$host = 'dxrating.net'
    AND event IN ('sheet_content_viewed','sheet_search_performed','rating_calculator_entry_saved','rating_import_succeeded')
  GROUP BY person_id)
WHERE landing >= toDateTime('2026-11-18 00:00:00') AND landing < toDateTime('2026-12-02 00:00:00')
  AND NOT arrayExists(t -> t >= landing - INTERVAL 28 DAY AND t < landing, records)
GROUP BY given_week ORDER BY given_week
```

The 2026-12-16 review recorded the following baseline. Compare like windows and report sample sizes. A change
between cohorts alone cannot establish the effect of the shortcut.

| Intake week starting | Eligible | Typed within 24h | Returned to lookup D1–14 | Updated a score D1–14 |
|---|---:|---:|---:|---:|
| 2026-11-16 | 548 | 7 | 312 | 31 |
| 2026-11-23 | 540 | 3 | 238 | 20 |
| 2026-11-30 | 146 | 0 | 53 | 4 |
| Total | 1,234 | 10 (0.8%) | 603 (48.9%) | 55 (4.5%) |

## Optional control for chart entry

Build with `VITE_CHART_ENTRY_EXPERIMENT=1` for a 50/50 holdout. Without the flag, eligible charts show the
entry panel and send no experiment exposure. The control hides the whole chart panel, including its pin action.
Both arms have access to the calculator, plates, recommendations and shared lists. No PostHog project change is
required. Run this before broad exposure if you need an estimate of first-time impact.

Use the browser's first observed assignment. Include every assigned browser with 14 complete days of follow-up,
even if it never clicks or has saved before. Use the built-in device property for grouping and export counts only.
A browser that blocks persistence or analytics can be absent. Clearing storage and switching devices can change
assignment. Report crossovers and check for an unexpected arm imbalance before interpreting results.

Compare `returning_updaters / assigned` between arms. A planning example uses a 4.5% reference rate and a two
percentage point lift. At 80% power with a two-sided 5% significance level the normal approximation requires
about 2,040 browsers per arm. The historical cohort excluded active savers, so revisit this assumption with the
eligible population before fixing the sample size. Set the intake end before reading the result, then wait 14 more
full days. Report the difference and its confidence interval alongside typed entry in 24 hours, lookup return and
undo. A typed save with an undo still counts as intent.

Replace 18 November with the launch date, 2 December with the exclusive intake end and 16 December with the
exclusive observation end. The example dates predate the event and return no assignments.

```sql
SELECT arm, count() AS assigned,
  countIf(arrayExists(d -> d > toDate(first_seen) AND d <= toDate(first_seen) + 14, updates)) AS returning_updaters,
  countIf(arrayExists(t -> t >= first_seen AND t < first_seen + INTERVAL 1 DAY, saves)) AS early_savers,
  countIf(arrayExists(d -> d > toDate(first_seen) AND d <= toDate(first_seen) + 14, lookups)) AS returning_lookups,
  countIf(arrayExists(t -> t >= first_seen AND toDate(t) <= toDate(first_seen) + 14, undos)) AS undoers, countIf(arms > 1) AS crossed_over
FROM (
  SELECT properties.$device_id AS device,
    minIf(timestamp, event = 'chart_entry_exposed') AS first_seen,
    argMinIf(properties.variant, timestamp, event = 'chart_entry_exposed') AS arm,
    uniqExactIf(properties.variant, event = 'chart_entry_exposed') AS arms,
    groupArrayIf(timestamp, event = 'rating_calculator_entry_saved') AS saves,
    groupUniqArrayIf(toDate(timestamp), event = 'rating_calculator_entry_saved'
      OR (event = 'rating_import_succeeded' AND properties.trigger = 'manual')) AS updates,
    groupUniqArrayIf(toDate(timestamp), event IN ('sheet_search_performed','sheet_content_viewed')) AS lookups,
    groupArrayIf(timestamp, event = 'chart_score_undone') AS undos
  FROM events
  WHERE timestamp >= toDateTime('2026-11-18 00:00:00') AND timestamp < toDateTime('2026-12-16 00:00:00')
    AND properties.$lib = 'web' AND properties.$host = 'dxrating.net' AND coalesce(properties.$device_id,'') != ''
    AND event IN ('chart_entry_exposed','rating_calculator_entry_saved','rating_import_succeeded',
      'sheet_search_performed','sheet_content_viewed','chart_score_undone')
  GROUP BY device)
WHERE arm IN ('control','entry') AND first_seen >= toDateTime('2026-11-18 00:00:00')
  AND first_seen < toDateTime('2026-12-02 00:00:00')
GROUP BY arm ORDER BY arm
```

## Recovering a missed read

If PostHog rejects authorization, record the failed run's project, date bounds, timezone and query revision.
Mark the affected cells unavailable and leave the last successful run dated. Once access returns, verify that
the scheduled connection can read project 65078. Replay the original fixed dates, including lookback and
follow-up, and compare one overlapping complete day with the previous report. A successful interactive query
can recover the figures while the scheduler still lacks access. Record the recovery date and replace the missing
aggregates in place. If collection itself was interrupted, flag the affected weeks and cohorts as incomplete.
