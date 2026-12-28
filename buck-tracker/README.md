# Buck Tracker

A private whitetail tracker that runs on your own computer. Photos, profiles and notes never leave it, unless you switch on the optional enhanced recognition described below.

## Install (once)

1. Unzip this folder somewhere permanent, such as `C:\BuckTracker`.
2. Install Python if you don't have it: open PowerShell and run `winget install Python.Python.3.13`
3. Copy your original `tactacam-reveal-export.zip` into the `source` folder. (You can also import it later from anywhere.)
4. Double-click **Start Buck Tracker**. The first start needs the internet for a minute to fetch its free components (about 40 MB). After that it works offline.
5. That first start puts a **Buck Tracker** icon on your Desktop and in the Start menu. From then on open it from there: it starts in a window of its own, with no black window behind it. Right-click the icon to pin it to the taskbar. It keeps running quietly after you shut its window so sorting can finish; to stop it, use **Close Buck Tracker** at the bottom of Settings. If it won't start, the reason is in `%LOCALAPPDATA%\BuckTracker\buck-tracker.log`, and **Start Buck Tracker** still works as before. If you move the BuckTracker folder, run **Start Buck Tracker** once to point the icons at the new place.

If Windows shows "Windows protected your PC", choose **More info**, then **Run anyway**. It appears because the launcher isn't signed.

**To stop:** close the black Buck Tracker window. Everything is already saved.

**Updating from an earlier version:** close Buck Tracker and unzip the new version over the old folder (or anywhere else). Your photos and work live in a separate folder. The first start saves a copy of your data in `backups` (its name starts with `before-upgrade`), then upgrades it and compares every value with the copy. If anything differs, your data is put back as it was and the app says so.

## The four pages

- **My Bucks**: every buck you've named, and below them the new bucks the app found. Open one for his growth timeline: one column per season, the same angle in each, with the age, points and score you've recorded and what changed since the season before. Seasons without photos stay visible as gaps. Orange is measured or confirmed; dashed is estimated or only probably him.
- **Identify**: what the app filed by itself, and the questions it couldn't settle, most useful first.
- **Activity**: charts, a calendar, every sighting, and camera statistics, for all bucks or one.
- **Photos**: everything, by date, with filters for buck, season and month.

Backup, cameras, history and the rest are behind the settings button at the top right.

## What happens when you add photos

You can walk away. The app finds the animals, picks out the bucks, follows each one through his visit, compares his antlers with every other visit that season, and files the matches it is confident about. Then it asks about the rest.

- Everything it files is marked **AI-identified**. It is never shown as confirmed, and never counted as your answer.
- Visits that match each other but none of your bucks become a new profile, **New buck 1** and so on. Open one and choose **Name him**. Only the photo beside the name becomes confirmed.
- If some photos of a visit already have a name, the others of the same deer in that visit follow.
- **Take it all back**, in Identify or Settings, removes everything it filed and leaves your answers alone. **Settings → History** takes back one run at a time. Visits you take back are not filed again unless you ask.
- Small racks (spikes, small forks, distant deer) are too alike to tell apart from the photos. The app neither files them nor asks about them. They're listed at the bottom of Identify.
- It never joins bucks across seasons. Antlers change every year, so it only asks **Same buck, another year?**

## Answering questions

- **Is this him?** and **One new buck?** open a page with one row for each visit. Tick the photos you're sure of. The rest are filed as probable, never confirmed. **Different deer** takes a visit out for good.
- **One buck or two?** puts two profiles side by side. **Same buck** joins them, **Different bucks** keeps them apart for good.
- Skip anything you can't tell. Every answer, yes or no, teaches the app about your deer, and it looks again right after.

## Comparing one deer at a time

- **Original / Whole deer / Antlers** changes how both photos are framed. The photos themselves are never altered.
- **Zoom together** moves both photos at once. Tap it to zoom each one separately.
- **Front / Side / Rear** picks the same angle for both. If a buck has no photo from that angle, the app says so and shows the nearest thing it has.
- The angle is worked out by the app and is sometimes wrong. Change it in the small menu beside the photo, or in the full-screen view on a phone.

## Nothing is confirmed for you

- When a visit has several photos, saying **Yes** asks which ones you're sure of. Only the ones you tick are confirmed. The rest are filed as probable.
- **Not him** is remembered. That buck isn't offered again for that deer, and the app learns from it.
- **Skip** and **Not sure** put a deer under **Set aside**, linked from My Bucks and Identify, until you decide.

## Putting matches right

Open a buck:

- **Remove wrong photos**: tap the ones that aren't him, then **Take off**. You don't need to know who he is. If you do, choose **Move to another buck**.
- **Add his photos**: the deer most like him come first. Tap the ones that are him. **Under another buck** shows photos filed under a different name.
- **More**: split him into two bucks, join him with another buck, or hide him. Two bucks in the same photo can't be joined.

Looking at any photo, **Not him** does the same for that photo, or for every photo of him from that visit. Taking a photo off a name never deletes it.

Every change has an **Undo**, and **Settings → History** can take back older ones.

## How the recognition works

- **Antlers, piece by piece.** Each head is compared as 32 small pieces around the antlers, so the feeder and trees count for little. The app teaches itself which details stay the same for one deer and which only come from light and angle. It learns from facts it can't get wrong (photos of one deer minutes apart are the same deer, two deer in one photo aren't) and from your answers. It never learns from its own filings.
- **An antler fingerprint.** The visible lines of beams and tines are traced and laid over each other, allowing for angle, distance and tilt. That covers beam curve, and the number, length, spacing and direction of tines. Nothing is filled in: what the camera missed isn't there.
- **Judged against the rest.** Each result is compared with how alike that deer looks to every other deer on your property. A visit is filed only if it agrees with the whole group, and no other named buck comes close.
- **No drift.** Every run starts again from your answers alone, so one mistake can't grow into the next.
- **Settings → How accurate is it on my bucks?** tests this on your own deer. It forgets each confirmed buck completely, sorts his visits again, and compares the result with your answers.
- **Three photos, not one.** A visit counts as a buck visit when its three most antlered photos say so on average. One frame of a doe with her ears up used to be enough. The rest go to the unlikely deer list, where one tap brings a visit back. Does also made racks look more alike than they are, so fewer of them means more is filed. The measurements are in `benchmark/RECOGNITION.md`.
- **Careful** is the default for finding bucks: a deer whose head is hidden goes to the unlikely deer list instead of being dropped.
- It doesn't estimate age, points or score. Tested on small night photos, a rack is about 77 dots wide, too few to count points or measure tines honestly. Tap Age, Points or Score on a season to add yours.
- **Settings → Photos worth getting in full resolution** lists the small photos whose HD originals would help most. Request them in REVEAL, then import the files. Each joins its small copy.

## Enhanced recognition (optional, off by default)

The app matches bucks by itself, on this computer. For the matches it can't settle, **Settings → Enhanced recognition** can also ask Claude, an AI model from Anthropic, to compare the antlers. Nothing is sent until you add your own Anthropic API key, set a monthly limit and tick the box that says you agree.

- **What is sent:** small black-and-white close-ups of antlers. No whole photos, file names, camera names, places, dates or times.
- **What it costs:** Anthropic bills your own account, about 5 or 6 cents a comparison. Settings shows an estimate before you switch it on, what has been spent this month, and your limit ($10 unless you change it). At the limit it stops asking until the next month.
- **Nothing is paid for twice.** Every answer is saved in your data and travels with your backups. The API key is kept in a separate file, `enhanced.key`, which is never put in a backup.
- **Whole profiles are checked, not one look-alike at a time.** Visits that look the same are grouped, the group is audited together, each visit is checked against many photos of the buck, and a visit added later is audited again beside his best visits. Two profiles are joined only when a many-photo comparison and an audit of both together agree.
- **Your answers always win.** Photos you confirmed are the reference photos, and a buck you ruled out is never offered again. What it files is marked **AI-identified**, never confirmed, and **Take it all back** undoes it.
- **Without a key, a connection or budget** the app carries on with its own matching, and seasons already answered keep their results. Uncertain matches are left for you.
- **Across seasons it only suggests.** Antlers change every year, so a match between seasons is never filed by the app.
- To turn it on from a new install, start Buck Tracker once with the internet connected so its small add-on is fetched.

### Trying it safely first

Double-click **Live Test (uses a copy)**. It copies your data to `BuckTrackerLiveTest` beside your data folder, asks for your API key (or uses the one saved in Settings), and runs the whole workflow on the copy with real questions to Anthropic: connection, the spending limit, saved answers, filing, your corrections, working without a connection, backup and take-back. It stops a little under $10 and cannot spend more. Your real data is only read. The result is saved as `live-test-report.txt` in the copy; it contains no names, places or photos. Delete the `BuckTrackerLiveTest` folder when you're done.

After a correction the app checks the affected profile again, which asks a few new questions. In rehearsal two corrections cost about $1.50 together. The monthly limit covers this too.

## Weather, pressure and moon (optional, off by default)

**Activity → Conditions** shows how buck visits line up with temperature, barometric pressure and its 3-hour and 24-hour change, wind, rain, cloud, humidity, moon phase, whether the moon was up, and light. The Buck, Season and Camera filters apply, and you can count confirmed sightings only. Each sighting's page also shows its weather, sunrise, sunset, moonrise and moonset.

- **Set it up** in Settings → Cameras → *Weather, pressure and moon*: give the camera's latitude and longitude.
- **Sun and moon** are worked out on your computer. Nothing is sent for them.
- **Weather history** comes from Open-Meteo, a free archive, only when you turn it on. What is sent: the camera's place rounded to two decimal places (about a kilometre) and the dates. Never photos, bucks, camera names or the exact spot. Each day is fetched once and kept in your data, so it is in your backups too.
- **Visits are counted, not photos.** One buck at one camera is one visit, however many pictures.
- **Bars are visits per 100 camera-hours** in that condition. A camera counts as working on every day it took a photo, and on gaps of up to three days between photos.
- **"More" or "less than usual"** compares with what the time of day alone predicts, and allows for visits bunching on consecutive days. With few visits it says so instead of guessing. These describe the past; there is no forecast yet.
- Confirmed, AI-identified and probable sightings are drawn differently everywhere.

## Adding photos

Use **Add photos**, or drag any REVEAL ZIP, folder or photos onto the app. Photos you already have are skipped. Add as many ZIPs as you like at once. If the app or computer stops part way, it carries on from the same place next time. A new camera gets its own entry, which you can rename in Settings.

Keyboard, in Identify: `1`–`4` choose a buck, then `Y` yes, `P` probably, `N` not him. `B` new buck, `U` not sure, `X` not a buck, `S` skip.

## What the words mean

- **Confirmed**: you said so. **Probable**: you said likely, or it came with your earlier catalogue. **AI-identified**: the app filed it and nobody has checked.
- On screen: confirmed is a solid olive badge with a tick, AI-identified a blue outline with a star, probable a dashed amber outline with a question mark.
- **Season**: starts in July by default, so January 2025 is in 2024–25. Change it in Settings.
- **Age**: yours to estimate. If you mark a season as the one to count from, other seasons follow it, but only where you have confirmed him in both.
- **At least 8**: 8 points are visible. **About** marks an estimate.

## Your data

Everything is in `BuckTrackerData` in your user folder (for example `C:\Users\You\BuckTrackerData`), apart from the app so updates can't touch it, and outside Documents so OneDrive doesn't upload it.

- Original photos are stored byte for byte under `originals` and are never edited. **Settings → Check originals** proves it.
- **Back up now** writes one ZIP with everything and checks it. Keep a copy on a USB drive.
- **Going back to the version before an upgrade:** move `BuckTrackerData` aside as a spare, run the older version once so it makes a new folder, then use the backup ZIP you made with the older version (**Settings → Restore from a file**). The `before-upgrade` file is a full copy of your bucks and decisions if anything ever needs to be recovered.
- **Moving to another Surface:** install there, then **Settings → Restore from a file** and choose the backup.
- Restoring saves your current data first and never deletes photos.

Backups and the JSON export contain full file names, which include the camera's serial number. Share them with care.

## For developers

Python, Flask, SQLite and plain JavaScript. There is no build step. The two bundled typefaces, Inter and Newsreader, are under the SIL Open Font License (`bucktracker/static/fonts`).

    pip install -r requirements.txt -r requirements-enhanced.txt pytest pytest-xdist
    python -m bucktracker
    python -m pytest -n 4 tests

`BUCK_TRACKER_DATA` changes the data folder and `BUCK_TRACKER_PORT` the port. Private starter data belongs in `seed/`, `source/` and `models/`, which git ignores. `models/` holds `detector.onnx` (MegaDetector 1000 spruce, AGPL-3.0), `describer.onnx` (DINOv2-small, Apache-2.0) and `recognition.npz` (classifiers trained on private photos). Without them the app works as a manual catalogue. Enhanced recognition is in `bucktracker/enhanced.py`; its tests use a stand-in for Anthropic and never go online.
