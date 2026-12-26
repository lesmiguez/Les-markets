# Recognition review, 4.2

An independent test of the recognition engine on the owner's complete database: 3,010 photos, 264 visits, two seasons.
No photos, names or labels are kept in this repository. Only the counts are.

## The answer key

Two readings were made by eye, separately, from the full-size head crops of all 177 open visits. Neither saw any
engine output or the catalogue that came with the photos. Only what both agree on is scored.

| | Visits |
|---|---|
| Open visits read | 177 |
| Both say buck | 95 (38 with a rack clear enough to describe, 57 spikes, forks or unclear racks) |
| Both say not a buck (does, fawns, raccoons) | 55 |
| Readers differ or can't tell | 25 |
| Already marked "not a buck" by the owner | 87 |
| Rack visits where both readers name the same individual | 18 of 38 |

The last row is the main limit. Photos are 640 x 480 and a rack is about 77 dots wide. Two careful readers agree on
which buck it is for under half of the clear racks, and the catalogue that came with the photos disagrees with both
on five more. Pairs nobody can settle are not scored either way.

Scored pairs within a season: 47 same buck, 36 different bucks.

## Which matcher

Every candidate was scored on the same pairs. "Clean" is how many same-buck pairs rank above every different-buck pair.

| Matcher | Separation (AUC) | Clean pairs | Safe to file with? |
|---|---|---|---|
| 4.1 engine: best 3 photo pairs of 6 photos | 0.71 | 10 of 47 | Yes: 0 wrong joins at its level |
| Every photo pair of up to 16 photos, averaged | 0.84 | 14 of 47 | No: joins a disputed visit to the main buck unless the level is raised, and then files less |
| Blend of the two, or both must agree | 0.81 to 0.84 | 10 to 13 | No gain at a level that is safe on both labelled sets |
| Same, without traced antler lines | 0.88 | 7 | No: files almost nothing at a safe level |
| Racks compared only against other racks | 0.70 | 9 | Same groups, shifted scale |
| Lesson with names confirmed on earlier visits, scored on later visits only | 0.93, against 0.92 without | | A small gain: this is what the owner's answers buy |
| MiewID (wildlife re-identification, 206 MB) | 0.55 | | No. Also has no licence |
| Earlier tests: MegaDescriptor, DINOv2-base, LightGlue, face and ears | 0.50 to 0.68 | | No |

Averaging over a whole visit ranks pairs better, but ranking is not what filing needs. Filing needs no wrong join at
the level it uses, on both labelled sets (this one and the earlier 289-photo sample). Nothing beat the 4.1 matcher
on that test, so it stays. The time between visits was tried as evidence and rejected: bucks travel together.

## What changed in 4.2

A visit used to count as a buck visit if one photo looked antlered. It now takes the average of its three most
antlered photos. On the 237 visits with a known answer:

| Threshold on the three best photos | Non-bucks set aside | Bucks lost |
|---|---|---|
| The "likely" level (used) | 114 of 142 | 0 of 95 |
| A little higher | 123 of 142 | 1 |

Nothing was trained for this. On visits from January 2025 onward, which the buck classifier never saw: 57 of 74 non-bucks set aside, 0 of 38 bucks lost.

On the database as the owner has it:

| | 4.1.2 | 4.2.0 |
|---|---|---|
| Visits listed as bucks | 158 | 129 |
| Known does and raccoons among them | 48 | 27 |
| Bucks dropped from the list | | 0 of 94 |
| Visits filed without asking | 18 (147 photos) | 22 (189 photos) |
| Rack visits among those | 5 | 9 |
| Scored pairs among filings: right, wrong | 0, 0 | 10, 0 |
| Questions asked | 8 | 8 |
| Racks left as "no match yet" | 16 | 18 |

Taking does out of the pool also helps the matcher: each rack is judged against how alike it looks to everybody
else, and does made every pair of racks look unusually alike. Separation rose from 0.71 to 0.74, and the lowest
level with no wrong join fell from 1.0 to 0.6 or below, so the filing level of 1.25 has more room under it.

With no names at all in the database, both versions file 21 of 37 comparable rack visits with no wrong join.

## What the photos don't allow

- Ten scored right and none wrong is not proof of 95%. With so few checkable pairs the honest floor is about 74%.
- 57 visits are spikes, forks or racks seen only head-down. Both readers said they could not tell them apart. The app does not try.
- Year to year cannot be tested here: no buck is confirmed in two seasons. The app only asks.
- 27 does and raccoons are still listed as bucks. Five raccoons score as antlered because of eye shine.
- Some visits hold two animals (a buck and a doe followed as one). Naming such a visit names both.
- Only 4 of 3,010 photos are full resolution (1920 x 1440, nine times the dots). Settings lists the photos worth requesting.
