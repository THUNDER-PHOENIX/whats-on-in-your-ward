# What's on in your ward

A community event and festival board for a town or ward, with the college campus
as part of the same community. Plain HTML, CSS and JavaScript: no build step, no
framework, and nothing to install.

## What it does

- Upcoming events as cards, sorted by date, with a live "next up" countdown.
- Search, category filter and area filter.
- "Add to calendar" on every event downloads a standard `.ics` file.
- Anyone can add an event. It goes to a pending queue, not straight onto the board.
- `admin.html` approves or removes events. Approved events appear for everyone.

## Two ways it runs

1. **Shared mode.** With Supabase credentials in `config.js`, events and
   submissions live in a Postgres table, so every visitor sees the same board.
2. **Fallback mode.** With `config.js` left empty, the board reads the bundled
   `events.json` and keeps submissions in the browser. The link still works with
   no backend at all, but submissions stay on that one device.

The site checks which mode it is in at load, so nothing else changes.

## Setting up Supabase (free tier)

1. Go to supabase.com, choose **Start your project**, and sign in with GitHub.
2. **New project**: give it a name, let it generate a database password, pick the
   region closest to you, and stay on the **Free** plan.
3. Open **SQL Editor**, choose **New query**, paste the whole of
   `supabase-setup.sql`, change the passcode inside it to your own word, and run it.
   That creates the table, the access rules and the starter events.
4. Open **Project Settings -> API**, copy the **Project URL** and the
   **anon public** key into `config.js`.

The anon key is meant to sit in page source; the access rules in
`supabase-setup.sql` only let it read published events and add pending ones.

## Approving events

Open `/admin.html`, enter the passcode you set in `supabase-setup.sql`, and the
pending queue loads. Approve publishes an event to the board; Delete removes it.
In fallback mode there is no passcode, because there is no server to check one.

## Publishing

Push to `main`, then **Settings -> Pages -> Deploy from a branch -> main / (root)**.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | The board |
| `styles.css` | All styling and animation |
| `app.js` | Data loading, filters, countdown, submit form, calendar files |
| `admin.html` | Moderation queue |
| `config.js` | Supabase URL and anon key (empty means fallback mode) |
| `events.json` | Starter events used in fallback mode |
| `supabase-setup.sql` | Table, access rules, passcode functions and starter events |

## Views and sharing

- **List / Calendar** toggle above the board. The calendar opens on the month of
  the next event; tap a day to see that day's events.
- **Map** on an event: looks the venue up with a free, key-less geocoder and shows
  an OpenStreetMap embed, labelled "Approximate area". If the place cannot be
  found it says so and links out instead. Nothing breaks when it fails.
- **Share** gives a direct link (`?event=<id>`) that opens the board focused on
  that event, using the phone's share sheet when there is one.
- **Poster** draws a 1080x1350 image on a canvas (title, date, time, venue,
  organiser and the link) and shares or downloads it as a PNG.

## Your own submission

After submitting, the event appears on your device as a "Waiting for approval"
card, and the same row waits in the admin page. Once approved it moves onto the
public board and the waiting card disappears. Nobody else sees it while pending.

## Clearing the board

`admin.html` has **Clear all events** behind the passcode, with a confirm step.
It deletes the published events from the database.
