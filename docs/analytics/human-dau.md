# Human DAU

How many people use DXRating on a day, counted per surface: the web app, the iOS app and the MCP server. Judge growth
work by this number, never by PostHog's raw daily persons.

## Why raw persons mislead

From 2026-11-20 to 2026-12-02, raw daily web persons swung between 668 and 2,097. Most of the swing is automated
traffic: desktop Chrome sessions with one `$pageview`, no referrer and no other event, in two fleets that take turns (one
with `$screen_width` equal to `$viewport_width`, one at 1920x1080 with `en-US`). The fleets spoof their user agent,
change their screen size and rotate residential IPs, so a fingerprint rule breaks every time they change. A rule based
on what a visitor does caught both fleets without change: over the same days it stays between 438 and 617.

A scraper that switches off would look like a 60% loss in raw persons and changes human DAU by nothing.

## Definitions

All three count person-days in the project time zone (Asia/Singapore), PostHog project 65078.

| Surface | Events | A person-day counts when |
|---|---|---|
| Web | `$lib = 'web'` and `$host = 'dxrating.net'` | the person has 2 or more `$pageview`s that day, or any event whose name does not start with `$`, or any event from a `Mobile` or `Tablet` `$device_type` |
| iOS | `$lib = 'posthog-ios'` and `deployment = 'production'` | any event. TestFlight (`deployment = 'preview'`) is reported beside it, not added. Simulator and debug builds send `development` and are left out. |
| MCP | `event = 'mcp_tool_called'` | the caller called a tool that day. The MCP server's other events are mostly probes from directories and crawlers. |

Human DAU is the sum of the three. A person who uses two surfaces on one day counts twice; the overlap is a handful at
most, because the iOS app and the MCP server never identify their users.

### The `engaged` event

The web app captures `engaged` once per page load, on the first `pointerdown`, `keydown`, `wheel` or `touchstart`
(`watchFirstEngagement` in `apps/web/src/lib/analytics.ts`). It never fires on load alone: it doesn't listen to
`scroll`, because the router's scroll restoration and anchor jumps fire `scroll` with nobody there. Touch scrolling
starts with `touchstart`, keyboard scrolling with `keydown` and scrollbar dragging with `pointerdown`.

`engaged` doesn't start with `$`, so the web rule above counts it with no change to the query. It adds the desktop
readers who open one page, read it and leave, such as visitors from a search result for one song. Before it shipped,
the web rule dropped them, so the web count rises a little once it is live. Read the first week after the release
against the week before with that in mind.

Two limits:

- A scripted browser can send real-looking input. `engaged` makes the rule harder to meet by loading a page, not
  impossible.
- Other custom events can fire without input: `song_hub_viewed` fires when a song page mounts. Such an event still
  separates people from the fleets, which leave before PostHog's queue runs, but it is not proof of interaction.

## Query

Run it in PostHog's SQL editor or through the API. Change the two dates; the end date is exclusive.

```sql
SELECT
  day,
  countIf(surface = 'web') AS web_raw,
  countIf(surface = 'web' AND (pageviews >= 2 OR custom_events > 0 OR mobile)) AS web_human,
  countIf(surface = 'ios') AS ios_production,
  countIf(surface = 'ios_preview') AS ios_testflight,
  countIf(surface = 'mcp') AS mcp_callers,
  web_human + ios_production + mcp_callers AS human_dau
FROM (
  SELECT
    toDate(timestamp) AS day,
    multiIf(
      event = 'mcp_tool_called', 'mcp',
      properties.$lib = 'posthog-ios' AND properties.deployment = 'production', 'ios',
      properties.$lib = 'posthog-ios' AND properties.deployment = 'preview', 'ios_preview',
      properties.$lib = 'web', 'web',
      'other'
    ) AS surface,
    person_id,
    countIf(event = '$pageview') AS pageviews,
    countIf(NOT startsWith(event, '$')) AS custom_events,
    max(properties.$device_type IN ('Mobile', 'Tablet')) AS mobile
  FROM events
  WHERE timestamp >= toDateTime('2026-11-20')
    AND timestamp < toDateTime('2026-12-03')
    AND (
      event = 'mcp_tool_called'
      OR (properties.$lib = 'posthog-ios' AND properties.deployment IN ('production', 'preview'))
      OR (properties.$lib = 'web' AND properties.$host = 'dxrating.net')
    )
  GROUP BY day, surface, person_id
)
GROUP BY day
ORDER BY day
```

To see what `engaged` adds once it is live, count the web person-days that only it makes human:

```sql
SELECT day, countIf(engaged AND pageviews < 2 AND other_custom = 0 AND NOT mobile) AS human_only_by_engaged
FROM (
  SELECT
    toDate(timestamp) AS day,
    person_id,
    countIf(event = '$pageview') AS pageviews,
    max(event = 'engaged') AS engaged,
    countIf(NOT startsWith(event, '$') AND event != 'engaged') AS other_custom,
    max(properties.$device_type IN ('Mobile', 'Tablet')) AS mobile
  FROM events
  WHERE timestamp >= now() - INTERVAL 14 DAY
    AND properties.$lib = 'web'
    AND properties.$host = 'dxrating.net'
  GROUP BY day, person_id
)
GROUP BY day
ORDER BY day
```

## Baseline, 2026-11-20 to 2026-12-02

Read from project 65078 on 2026-12-03 with the query above. `engaged` had not shipped yet.

| Day | Web raw | Web human | iOS production | iOS TestFlight | MCP callers | Human DAU |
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

## Notes

- Web analytics loads after hydration, in the first idle period, and a visitor who leaves before it loads is not
  counted. Ad blockers hide some people too: in the week to 2026-12-02, PostHog saw 105 identified web persons and the
  database had 106 signed-in web users, so for signed-in users the gap is small.
- The project's test-account filter is not used here. It excludes the owner's accounts, localhost and 127.0.0.1; the
  query already keeps only `dxrating.net`, and the owner's own visits are one person-day at most.
- `person_id` on anonymous web events is derived from the device's distinct ID (`person_profiles: 'identified_only'`),
  so a person who clears storage or switches browsers counts again. This affects raw and human counts alike.
