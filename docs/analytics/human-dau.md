# Human DAU

How many people use DXRating on a day, counted per surface: the web app, the iOS app and the MCP server. Judge growth
work by this number, never by PostHog's raw daily persons.

The daily growth review in gekichumai/meta (`docs/research/growth-daily-review.md`, meta#99) reads this number every
day and runs the same queries.

For [chart lookup, repeat score updates and shared practice lists](practice.md) (gekichumai/meta#127), count the
actions directly. A daily visitor can read a chart without changing a score.

## Why raw persons mislead

From 2026-11-20 to 2026-12-02, raw daily web persons swung between 668 and 2,097. Most of the swing is automated
traffic: desktop Chrome sessions with one `$pageview`, no referrer and no other event, in two fleets that take turns (one
with `$screen_width` equal to `$viewport_width`, one at 1920x1080 with `en-US`). The fleets spoof their user agent,
change their screen size and rotate residential IPs, so a fingerprint rule breaks every time they change. A rule based
on what a visitor does caught both of those fleets without change: over the same days it stays between 438 and 617.

A scraper that switches off would look like a 60% loss in raw persons and changes human DAU by nothing.

Behaviour rules leak too (see [Where the v1 rule leaks](#where-the-v1-rule-leaks)), and a fleet that imitates input
passes any of them. So the web count also excludes the known fleets by fingerprint, and the
[daily fingerprint check](#daily-fingerprint-check) looks for new ones.

## Definitions

All three count person-days in the project time zone (Asia/Singapore), PostHog project 65078.

| Surface | Events | A person-day counts when |
|---|---|---|
| Web | `$lib = 'web'` and `$host = 'dxrating.net'` | the web rule below holds (v2 for the headline; from the review of 12-25, posted 12-26, only `web_v1_nofleet` as a one-line check), and the person-day matches no fleet exclusion clause |
| iOS | `$lib = 'posthog-ios'` and `deployment = 'production'`, on an app version that is on the App Store | any event. TestFlight (`deployment = 'preview'`, and `production` on a version not yet on the App Store) is reported beside it, not added. Simulator and debug builds send `development` and are left out. |
| MCP | `event = 'mcp_tool_called'` | the caller called a tool that day. The MCP server's other events are mostly probes from directories and crawlers. |

**iOS versions not yet on the App Store.** The app picks `deployment` at launch from the receipt's file name
(`AnalyticsDeployment.resolve` in dxrating-ios `Core/Analytics/AnalyticsStore.swift`): `sandboxReceipt` sends
`preview` and anything else sends `production`. Some TestFlight installs or App Review devices still send
`production`: on 2026-12-27, 0.7.2 had 8 persons on `production` while it was WAITING_FOR_REVIEW (meta#154). So the
query counts a version's `production` events from before its App Store release as `ios_testflight`. Each version
has one `(version, release time)` entry in the `NOT ifNull(...)` on the `'ios'` line. A version gets its entry,
with the release time `2099-01-01 00:00:00`, when its first TestFlight build sends events. On the day it is
READY_FOR_SALE (meta#111 records each state), that time becomes its release time in SGT. Entries are never taken
out, so a rerun over earlier days gives the same numbers. Change them here and in the growth review's Q1 together.
If a version is clearly on sale but meta#111 has no READY_FOR_SALE time for it, its entry may be set from PostHog
adoption and marked as an estimate in the query: 0.7.2's `2026-12-29 00:00:00` is when new 0.7.2 `production`
persons went from 0-3 an hour to 1-5 almost every hour while 0.7.1 fell. Replace it once meta#111 has the time.
Before 2026-12-27 these person-days were inside `ios_prod`, at most 7 a day (about 1% of the headline). Earlier days
and the baselines are not restated.

Human DAU is the sum of the three: **web v2 + iOS production + MCP callers** (from 2026-12-19; before that, web v1
without the Linux fleet). A person who uses
two surfaces on one day counts twice; the overlap is a handful at most, because the iOS app and the MCP server never
identify their users.

### Web rules

| Rule | A web person-day counts when | Status |
|---|---|---|
| v1 | 2 or more `$pageview`s, or any event whose name does not start with `$`, or any event from a `Mobile` or `Tablet` `$device_type` | The headline until 2026-12-18; reported beside v2 up to the review of 12-24; from the review of 12-25 (posted 12-26), only `web_v1_nofleet` as a one-line check |
| v2 | `engaged`, or 2 or more `$pageview`s, or a custom event outside the [short exclusion list](#events-that-fire-with-no-input). No `Mobile` or `Tablet` clause. | The headline from 2026-12-19 |

Both rules then drop the person-days that match a fleet exclusion clause in [Known fleets](#known-fleets).

v2 became the headline on 2026-12-19, by the decision rule set before `engaged` shipped: over the 14 full days 12-04 to
12-17 its day-to-day SD was 43.7 (9.3% of its 467.9 mean), against 72.4 (12.3% of 588.3) for v1 without the Linux fleet
(growth daily review of 12-17, meta#99). v2 gets there by behaviour alone: it drops the Android CN fingerprint and the
375 × 812 single-page visits without a fingerprint or screen-size rule. v2 reads 13-23% below v1, so the switch moved the
reported number down by about 100 a day without any change in people; compare each rule only with itself, and compare
the headline only with the v2 baseline (see [Baseline](#v2-headline-baseline-2026-12-04-to-2026-12-10)). The v1 columns
stay in the queries so the daily review's Q1 matches this file; from the review of 12-25 (posted 12-26) the review
reports only `web_v1_nofleet`, as a one-line check below its table.

### The `engaged` event

The web app captures `engaged` once per page load, on the first `pointerdown`, `keydown`, `wheel` or `touchstart`
(`watchFirstEngagement` in `apps/web/src/lib/analytics.ts`). It never fires on load alone: it doesn't listen to
`scroll`, because the router's scroll restoration and anchor jumps fire `scroll` with nobody there. Touch scrolling
starts with `touchstart`, keyboard scrolling with `keydown` and scrollbar dragging with `pointerdown`.

It marks the desktop reader who opens one page, reads it and leaves, such as a visitor from a search result for one
song, whom a single `$pageview` cannot tell from a scraper. On a phone the first touch fires it, which is why v2 needs
no `Mobile` clause. `engaged` doesn't start with `$`, so v1 counts it as a custom event too.

A scripted browser can send real-looking input: the [Linux desktop fleet](#known-fleets) does. `engaged` makes a rule
harder to meet by loading a page, not impossible, so the fingerprint exclusions stay.

### Events that fire with no input

v2 does not count these as signs of a person, because a page load alone can send them:

| Event | When it fires |
|---|---|
| `song_hub_viewed` | when a song page's chart table mounts (`SongChartsTable`) |
| `storage_persist_requested` | after load, when the browser answers the storage persistence request |
| `session_recap_viewed` | after an import, including the automatic import on open |
| `auto_import_skipped` | on open, when an automatic import is skipped |
| `chart_entry_exposed` | on an eligible chart view in either arm of the optional holdout |

Other view events also fire once their page's data is ready, with no input: `plate_viewed`, `toplist_viewed`,
`recommend_viewed`, `daily_puzzle_viewed` and `level_progress_viewed`. v2 still counts them. Excluding them as well
lowers v2 by 1-7 person-days a day (2026-11-28 to 12-05), within the day-to-day noise, so v2 keeps the shorter list. If
the fingerprint check finds a fleet that loads those pages, add them to the list in the query below.

The same caveat applies to a valid practice link. Its preview can emit `practice_share` with `action = 'opened'`
on load. The v2 query counts custom events outside the exclusions above, including automatic
import events. Keep that definition fixed when comparing periods. The [practice queries](practice.md)
separate those events from deliberate score updates.

## Where the v1 rule leaks

The v1 rule counts two kinds of page loads whether or not anybody touched them:

1. **The `Mobile` clause.** Any device that reports `Mobile` or `Tablet` counts, even with one `$pageview` and nothing
   else. A fleet with the fingerprint `Android|mob|1600x1200` from CN passed v1 on 29 person-days on 2026-12-05: every
   one a single `$pageview`, 0.1 seconds on the site on average, and none fired `engaged`. It passed v1 on 0-37
   person-days a day from 2026-11-20 on (7.9 a day on average over 11-20 to 12-03), so the v1 baseline includes it.
   v2 drops the clause and so drops this fleet with no fingerprint rule.
2. **Mount-fired `song_hub_viewed`.** A desktop load of a song page with one `$pageview` sends `song_hub_viewed` when
   the page mounts, and v1 counts any custom event. Such person-days, whose only custom event is `song_hub_viewed`,
   numbered 11-77 a day from 2026-11-20 to 12-05, mostly with no referrer. They were 77 on both 11-21 and 11-27, against
   11-49 on the other days, which makes those two days look high in the v1 baseline. None of them fired `engaged` before
   it shipped; on 12-04 and 12-05, 10 of 33 and 4 of 41 did, and v2 keeps those. v2 removes the rest.

### Mobile spike on 10 and 11 December 2026

The 2026-12-16 review found **349 person-days** on iOS or Android at 375 × 812 with exactly one pageview,
no `engaged` and no other qualifying v2 event. These accounted for much of the v1 spike. Some could be real readers.
Never block a screen size or drop every visit at that size. Check the whole person-day before classifying it.

| Singapore day | Web v1 without Linux | Of those, single page with no input signal at 375 × 812 | v1 sensitivity check | Web v2 |
|---|---:|---:|---:|---:|
| 2026-12-10 | 750 | 223 | 517 | 456 |
| 2026-12-11 | 676 | 126 | 542 | 480 |

To reproduce the table, run the human DAU query below from `2026-12-10 00:00:00` through the exclusive end
`2026-12-12 00:00:00`. The sensitivity column removes both known fingerprints and just the 375 × 812 person-days
described above. v2 already excludes those single-page visits by behaviour. Keep the sensitivity check separate
from the headline. Compare v2 on matched weekdays from 2026-12-04 onward, when `engaged` was available.

## Known fleets

Both web rules drop the person-days that match an exclusion clause. A person-day matches when any of the person's events
that day matches.

| Fleet | First seen | Exclusion clause | Why the behaviour rules miss it |
|---|---|---|---|
| Linux desktop, 1920 wide, US | 2026-12-05: 32 person-days passing v1, 83 raw (4 passing on 12-04) | `properties.$os = 'Linux' AND properties.$device_type = 'Desktop' AND properties.$screen_width = 1920 AND properties.$geoip_country_code = 'US'` | It claims a `www.google.com` referrer (or none), loads song pages, `/zh-hans` and `/zh-hans/rating`, and fires `engaged` with a `keydown` or `pointerdown` about 1 second after PostHog's `$pageview` (median 1.0 s, 22 people on 12-05). Its row in the fingerprint check on 12-05: 31 person-days, all with one `$pageview`, 23 with `engaged`, 2.4 seconds on average between the first and last event. |
| `Android\|mob\|1600x1200`, CN | 2026-11-20 or earlier: 0-37 person-days a day passing v1, 7.9 on average over 11-20 to 12-03, 29 on 12-05 | none in v1 (see below). Reported as `android_cn_passing`, matched by `properties.$os = 'Android' AND properties.$screen_width = 1600 AND properties.$screen_height = 1200 AND properties.$geoip_country_code = 'CN'`. v2 drops it without the clause. | It passes v1 through the `Mobile` clause only (see [Where the v1 rule leaks](#where-the-v1-rule-leaks)). Every person-day is one direct (no referrer) `$pageview` in Chrome, 0.1 seconds on the site and no `engaged`; 122 of its 143 person-days from 11-20 to 12-05 loaded a song page, most of the rest `/zh-hans` version pages; 7 also sent the mount-fired `song_hub_viewed`. |

From 2026-11-20 to 12-03 the Linux clause matched 0-1 person-days a day, so excluding it costs almost no real people. The
fleet also inflates organic-search counts, because of the referrer; subtract it there as well.

The Android CN fingerprint has no clause in v1, because it was in the v1 baseline too: it adds day-to-day noise of up to
±5% of a day's v1 count (29 of 544 on 12-05), not a bias. The headline is v2 from 2026-12-19, and v2 drops it by
behaviour, so it no longer touches the headline. On 12-17, `web_v1_nofleets` was no steadier than `web_v1_nofleet`
(13.2% against 12.3% of the mean over 12-04 to 12-17), so v1 keeps no clause for it either. The queries still report it
as `android_cn_passing`.

### Daily fingerprint check

A fingerprint rule breaks when a fleet changes, so check the top fingerprints among the day's v1 person-days every day
with the second query below. A row is an automated fleet when it has 15 or more person-days, 90% or more of them with a
single `$pageview`, and an average time on site under 10 seconds. Real devices average thousands of seconds: on
2026-12-05 the largest real row, `iOS|mob|402x874`, had 32 person-days and 5,324 seconds on average.

When a new fleet persists for 3 days, add its exclusion to [Known fleets](#known-fleets) and to the queries here and in
the growth daily review, by PR.

Every day, also read `android_cn_passing` from the human DAU query. It is outside the v2 headline; report its size in the
fleet row of the growth daily review (up to the review of 12-24, posted 12-25, also beside the v1 columns). When
the fingerprint check shows its row changing (a new screen size, another country, `engaged` events, more than one
`$pageview`), update the clause here and in the growth daily review.

## Queries

Run them in PostHog's SQL editor or through the API. End dates are exclusive. `toDate(timestamp)` and
`toDateTime(...)` are already in the project time zone. The original queries ran against project 65078 on 2026-12-05.
The Android CN check dates from 2026-12-06 and the 375 × 812 sensitivity check from 2026-12-16.

### Human DAU per surface

- `web_v1`: the v1 rule.
- `web_v1_nofleet`: v1 without the Linux fleet. It was the headline web count until 2026-12-18 and reported beside the
  headline up to the review of 12-24. From the review of 12-25 (posted 12-26) it is a one-line check.
- `web_v1_nofleets`: v1 without both fleets, Linux and Android CN. Reported beside the headline up to the review of
  12-24; kept in the query only.
- `web_v2`: the v2 rule, Linux fleet excluded. **The headline is `web_v2 + ios_prod + mcp`** from 2026-12-19.
- `linux_fleet_passing`: the Linux fleet's person-days that pass v1.
- `android_cn_passing`: the Android CN fingerprint's person-days that pass v1. They are inside `web_v1_nofleet`.
- `single_pv_375` counts the person-days behind the December spike within `web_v1_nofleet`.
  `web_v1_sensitivity` drops those person-days from `web_v1_nofleets` only for the sensitivity check.
- The `*_cut` columns count only events before minute 1270 (21:10). Use them only to compare a partial day with the same
  time on earlier days, and change 1270 to the current minute minus 10. The partial-day headline is
  `web_v2_cut + ios_cut + mcp_cut`; `web_v1_nofleet_cut` stays in the query so it matches the daily review, which no
  longer reports it from the review of 12-25 (posted 12-26). A full day ends 16-20% above its 21:00 count on v1, and
  13-23% above its 21:10 count on the v2 headline (2026-12-13 to 12-19).

```sql
SELECT d,
  uniqExactIf(pid, s = 'web' AND (pv >= 2 OR cust > 0 OR mob)) AS web_v1,
  uniqExactIf(pid, s = 'web' AND (pv >= 2 OR cust > 0 OR mob) AND NOT lf) AS web_v1_nofleet,
  uniqExactIf(pid, s = 'web' AND (pv >= 2 OR cust > 0 OR mob) AND NOT lf AND NOT af) AS web_v1_nofleets,
  uniqExactIf(pid, s = 'web' AND (pv >= 2 OR cust > 0 OR mob) AND NOT lf AND quiet_375) AS single_pv_375,
  uniqExactIf(pid, s = 'web' AND (pv >= 2 OR cust > 0 OR mob) AND NOT lf AND NOT af AND NOT quiet_375) AS web_v1_sensitivity,
  uniqExactIf(pid, s = 'web' AND (eng OR pv >= 2 OR oc_nomount > 0) AND NOT lf) AS web_v2,
  uniqExactIf(pid, s = 'web' AND (eng_c OR pv_c >= 2 OR oc_nomount_c > 0) AND NOT lf) AS web_v2_cut,
  uniqExactIf(pid, s = 'web' AND (pv_c >= 2 OR cust_c > 0 OR mob_c) AND NOT lf) AS web_v1_nofleet_cut,
  uniqExactIf(pid, s = 'web' AND (pv >= 2 OR cust > 0 OR mob) AND lf) AS linux_fleet_passing,
  uniqExactIf(pid, s = 'web' AND (pv >= 2 OR cust > 0 OR mob) AND af) AS android_cn_passing,
  uniqExactIf(pid, s = 'ios') AS ios_prod,
  uniqExactIf(pid, s = 'ios' AND any_c) AS ios_cut,
  uniqExactIf(pid, s = 'ios_tf') AS ios_testflight,
  uniqExactIf(pid, s = 'mcp') AS mcp,
  uniqExactIf(pid, s = 'mcp' AND any_c) AS mcp_cut
FROM (
  SELECT toDate(timestamp) AS d, person_id AS pid,
    multiIf(event = 'mcp_tool_called', 'mcp',
      properties.$lib = 'posthog-ios' AND properties.deployment = 'production'
        AND NOT ifNull(
          (properties.$app_version = '0.7.2' AND timestamp < toDateTime('2026-12-29 00:00:00')) -- estimated from PostHog adoption; replace with the meta#111 READY_FOR_SALE time if it is posted
          OR (properties.$app_version = '0.7.3' AND timestamp < toDateTime('2099-01-01 00:00:00')), 0), 'ios',
      properties.$lib = 'posthog-ios' AND properties.deployment IN ('preview', 'production'), 'ios_tf',
      properties.$lib = 'web' AND properties.$host = 'dxrating.net', 'web', 'x') AS s,
    sum(event = '$pageview') AS pv,
    sum(NOT startsWith(event, '$')) AS cust,
    max(event = 'engaged') AS eng,
    sum(NOT startsWith(event, '$') AND event NOT IN ('engaged','song_hub_viewed','storage_persist_requested','session_recap_viewed','auto_import_skipped','chart_entry_exposed')) AS oc_nomount,
    max(properties.$device_type IN ('Mobile','Tablet')) AS mob,
    max(properties.$os = 'Linux' AND properties.$device_type = 'Desktop' AND properties.$screen_width = 1920 AND properties.$geoip_country_code = 'US') AS lf,
    max(properties.$os = 'Android' AND properties.$screen_width = 1600 AND properties.$screen_height = 1200 AND properties.$geoip_country_code = 'CN') AS af,
    max(properties.$screen_width = 375 AND properties.$screen_height = 812 AND properties.$os IN ('iOS','Android'))
      AND pv = 1 AND NOT eng AND oc_nomount = 0 AS quiet_375,
    sumIf(1, event = '$pageview' AND toHour(timestamp)*60 + toMinute(timestamp) < 1270) AS pv_c,
    sumIf(1, NOT startsWith(event, '$') AND toHour(timestamp)*60 + toMinute(timestamp) < 1270) AS cust_c,
    maxIf(properties.$device_type IN ('Mobile','Tablet'), toHour(timestamp)*60 + toMinute(timestamp) < 1270) AS mob_c,
    maxIf(event = 'engaged', toHour(timestamp)*60 + toMinute(timestamp) < 1270) AS eng_c,
    sumIf(1, NOT startsWith(event, '$') AND event NOT IN ('engaged','song_hub_viewed','storage_persist_requested','session_recap_viewed','auto_import_skipped','chart_entry_exposed')
      AND toHour(timestamp)*60 + toMinute(timestamp) < 1270) AS oc_nomount_c,
    max(toHour(timestamp)*60 + toMinute(timestamp) < 1270) AS any_c
  FROM events
  WHERE timestamp >= toDateTime('2026-11-20 00:00:00') AND timestamp < toDateTime('2026-12-06 00:00:00')
    AND (event = 'mcp_tool_called' OR properties.$lib IN ('web','posthog-ios'))
  GROUP BY d, pid, s)
WHERE s != 'x'
GROUP BY d ORDER BY d
```

### Top fingerprints among v1 person-days

Run it for one day. `Linux|desk|1920x1080` and `Android|mob|1600x1200` are the [known fleets](#known-fleets).

```sql
SELECT fp, count() AS human_v1_persondays, countIf(eng) AS with_engaged, countIf(pv < 2) AS single_pv,
  round(avg(dur), 1) AS avg_secs, topK(3)(cc) AS countries
FROM (
  SELECT person_id,
    concat(coalesce(argMin(properties.$os, timestamp), ''), '|',
      if(max(properties.$device_type IN ('Mobile','Tablet')), 'mob', 'desk'), '|',
      toString(argMin(properties.$screen_width, timestamp)), 'x', toString(argMin(properties.$screen_height, timestamp))) AS fp,
    argMin(properties.$geoip_country_code, timestamp) AS cc,
    sum(event = '$pageview') AS pv,
    sum(NOT startsWith(event, '$')) AS cust,
    max(properties.$device_type IN ('Mobile','Tablet')) AS mob,
    max(event = 'engaged') AS eng,
    dateDiff('second', min(timestamp), max(timestamp)) AS dur
  FROM events
  WHERE timestamp >= toDateTime('2026-12-05 00:00:00') AND timestamp < toDateTime('2026-12-06 00:00:00')
    AND properties.$lib = 'web' AND properties.$host = 'dxrating.net'
  GROUP BY person_id
  HAVING pv >= 2 OR cust > 0 OR mob)
GROUP BY fp ORDER BY human_v1_persondays DESC LIMIT 10
```

### Desktop single-page loads counted only by `song_hub_viewed`

Sizes the second v1 leak.

```sql
SELECT d, count() AS hub_only_desktop_1pv, countIf(eng) AS of_which_engaged, countIf(ref = '$direct') AS direct,
  topK(4)(scr) AS screens, topK(4)(cc) AS countries
FROM (
  SELECT toDate(timestamp) AS d, person_id, max(event = 'engaged') AS eng, sum(event = '$pageview') AS pv,
    groupUniqArrayIf(event, NOT startsWith(event, '$') AND event != 'engaged') AS oc,
    max(properties.$device_type IN ('Mobile','Tablet')) AS mob,
    coalesce(argMinIf(properties.$referring_domain, timestamp, event = '$pageview'), '') AS ref,
    concat(toString(argMin(properties.$screen_width, timestamp)), 'x', toString(argMin(properties.$screen_height, timestamp))) AS scr,
    argMin(properties.$geoip_country_code, timestamp) AS cc
  FROM events
  WHERE timestamp >= toDateTime('2026-11-20 00:00:00') AND timestamp < toDateTime('2026-12-06 00:00:00')
    AND properties.$lib = 'web' AND properties.$host = 'dxrating.net'
  GROUP BY d, person_id
  HAVING pv < 2 AND NOT mob AND oc = ['song_hub_viewed'])
GROUP BY d ORDER BY d
```

## Baseline, 2026-11-20 to 2026-12-02

Read from project 65078 on 2026-12-03 with the v1 rule. `engaged` had not shipped yet, and the Linux fleet matched 0-1
person-days a day, so these web numbers are also v1 without the fleet to within one.

| Day | Web raw | Web human (v1) | iOS production | iOS TestFlight | MCP callers | Human DAU |
|---|---:|---:|---:|---:|---:|---:|
| 11-20 | 668 | 438 | 0 | 1 | 7 | 445 |
| 11-21 | 894 | 558 | 0 | 1 | 11 | 569 |
| 11-22 | 1,013 | 536 | 3 | 1 | 9 | 548 |
| 11-23 | 742 | 465 | 0 | 1 | 6 | 471 |
| 11-24 | 1,161 | 541 | 8 | 2 | 9 | 558 |
| 11-25 | 1,535 | 473 | 5 | 6 | 10 | 488 |
| 11-26 | 699 | 533 | 1 | 4 | 5 | 539 |
| 11-27 | 980 | 617 | 8 | 1 | 7 | 632 |
| 11-28 | 1,300 | 535 | 14 | 2 | 5 | 554 |
| 11-29 | 2,072 | 562 | 15 | 1 | 10 | 587 |
| 11-30 | 2,097 | 580 | 13 | 3 | 9 | 602 |
| 12-01 | 1,829 | 491 | 14 | 3 | 7 | 512 |
| 12-02 | 1,553 | 521 | 14 | 3 | 8 | 543 |

Human DAU was 445-632 a day, about 550, while raw web persons were 668-2,097. The App Store build has had 13-15 people
a day since 11-28. Web is about 97% of the total.

The growth review's baseline for the v1 headline (until 2026-12-18), web v1 without the fleet + iOS production + MCP,
is 540 a day (445-632) over 11-20 to 12-03. The v2 baseline is the 7 full days from 12-04 to 12-10 (below). On 12-04,
the first full day with `engaged`, web v1 was 541, v1 without the fleet 537 and v2 467.

Over 11-20 to 12-03, web v1 without the Linux fleet averaged 524 a day (SD 49), and v1 without both fleets 516 (SD 45,
433-602). The Android CN fingerprint added 0-37 a day, 7.9 on average, and 29 on 12-05.

## v2 headline baseline, 2026-12-04 to 2026-12-10

The headline from 2026-12-19, web v2 + iOS production + MCP, compared with the first 7 full days of `engaged`. Read from
project 65078 on 2026-12-19 with the human DAU query above.

| Day | Web v2 | iOS production | MCP callers | Human DAU (v2) |
|---|---:|---:|---:|---:|
| 12-04 | 466 | 21 | 8 | 495 |
| 12-05 | 420 | 17 | 5 | 442 |
| 12-06 | 474 | 27 | 11 | 512 |
| 12-07 | 453 | 28 | 8 | 489 |
| 12-08 | 418 | 25 | 10 | 453 |
| 12-09 | 419 | 19 | 11 | 449 |
| 12-10 | 456 | 26 | 10 | 492 |

The baseline is 476.0 a day (442-512, SD 27.4); web v2 alone averaged 443.7, iOS production 23.3 and MCP 9.0. The v1
headline's baseline (540, above) is kept for reference; the review does not report it from the review of 12-25.

## Notes

- Web analytics loads after hydration, in the first idle period, and a visitor who leaves before it loads is not
  counted. Ad blockers hide some people too: in the week to 2026-12-02, PostHog saw 105 identified web persons and the
  database had 106 signed-in web users, so for signed-in users the gap is small.
- The project's test-account filter is not used here. It excludes the owner's accounts, localhost and 127.0.0.1; the
  queries already keep only `dxrating.net`, and the owner's own visits are one person-day at most.
- `person_id` on anonymous web events is derived from the device's distinct ID (`person_profiles: 'identified_only'`),
  so a person who clears storage or switches browsers counts again. This affects raw and human counts alike.
