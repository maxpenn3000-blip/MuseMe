# Sonic Listener for Windows: step by step

Sonic Listener is a small app that runs on your Windows PC. It listens to the
music your PC plays (YouTube in a browser, any music app), measures tempo, key,
energy, bass, mids, highs and brightness, and sends live measurements to
Sonic Landscape. **It never records or uploads audio.** Everything stays on
your PC. It's a test build: version 0.1.

What it does today:

- Notices when music is playing and tells music apart from talking and silence.
- Measures each song while it plays and keeps a summary of each listening
  session: tempo, key, loudness and brightness, with a confidence for each. It
  keeps no audio.
- Makes the Sonic Landscape page move with the real audio while a song plays.

What it doesn't do yet: name the song (identification comes in a later phase),
or put sessions into your library.

---

## 1. Download it

1. On your PC, sign in to GitHub and open
   **https://github.com/maxpenn3000-blip/MuseMe/actions/workflows/listener.yml**
2. Click the newest run with a green tick.
3. Scroll to **Artifacts** at the bottom and click **Sonic-Listener-windows-x64**.
   A zip of about 160 MB downloads.

## 2. Unzip it

1. Open your Downloads folder.
2. Right-click **Sonic-Listener-windows-x64.zip** → **Extract All…** → **Extract**.
3. Inside there's a second zip, **Sonic Listener-0.1.0-win.zip**. Extract it the
   same way, for example into `Documents\Sonic Listener`.

## 3. Start it

1. In the extracted folder, double-click **Sonic Listener.exe**.
2. Windows may show **"Windows protected your PC"**, because the test build
   isn't signed. Click **More info** → **Run anyway**. You only need to do this
   once.
3. Nothing opens. That's expected. The app runs in the tray: click the **^**
   arrow near the clock and look for a round colourful icon. Hovering over it
   shows its status.

## 4. Check that it hears your music

1. Right-click the tray icon → **Diagnostics**.
2. Play music on your PC, for example a song on YouTube in Chrome or Edge.
3. Within about 5 seconds the window should show:
   - **Live (measured now)**: bars moving with the music.
   - **Is it music?**: Likelihood near 100%.
   - The status pill reads **Analysing music**.
4. After about 20 seconds, **This song so far** shows tempo and key.
5. Pause the music. Within a few seconds the status returns to **Idle**, and
   the song appears under **Recent sessions**.

## 5. Connect it to Sonic Landscape

1. Right-click the tray icon → **Open Sonic Landscape (connect)**. Your browser
   opens the app with a one-time pairing link.
2. Chrome or Edge may ask to let the site **"access other apps and services on
   this device"** or **"devices on your local network"**. Click **Allow**. This
   only lets the page talk to Sonic Listener on your own PC.
3. A small chip appears at the top left: **Listener: analysing music** (or
   *listening* / *idle*).
4. Play a song in Sonic Landscape and open **Immerse**. The note under the
   title reads **"Live: measured from your PC's audio by Sonic Listener"**, and
   the landscape moves with what your PC actually plays.

The chip and **Settings → Sonic Listener (Windows)** show CPU use, memory and
the last song's tempo and key. **Disconnect** forgets the pairing.

## 6. What to send me

After a few songs:

- A screenshot of the Diagnostics window while music plays.
- The **CPU** figure from Diagnostics.
- Did it switch to *Analysing music* for songs and stay *Idle* for videos with
  people talking?
- Were tempo and key roughly right for 2–3 songs you know?
- Anything that broke or felt slow.

## Everyday use

- **Pause**: tray menu → **Pause listening**, or the Pause button in Diagnostics.
- **Start with Windows**: on by default. Turn it off with tray menu →
  **Start when I sign in**.
- **Quit**: tray menu → **Quit Sonic Listener**.
- **Uninstall**: quit it, then delete the folder. Settings and session
  summaries are in `%APPDATA%\Sonic Listener`; delete that folder too.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| Chip says **Listener: not reachable** | Check the tray icon is there; start **Sonic Listener.exe** again. Then click **Try again** in Settings. |
| Chip never appears | Use **Open Sonic Landscape (connect)** from the tray menu again; that link pairs the page. |
| Browser blocked the connection | Click the site settings icon to the left of the address bar → allow **Local network access** → reload. |
| Diagnostics says **Not capturing** | Restart the app. If it continues, send me the message shown. |
| Bars don't move but music plays | Music may play through a device other than the default output. Make it the default in Windows sound settings. |

## Privacy and licence

- Audio is analysed in memory, a few seconds at a time, and discarded.
- Only summaries (numbers) are stored, in `%APPDATA%\Sonic Listener\sessions.json`,
  keeping the last 200.
- The local connection only answers this site and needs the pairing token.
- Sonic Listener uses Essentia.js (AGPL-3.0), so this project is licensed
  AGPL-3.0 (see `LICENSE`). That's fine for personal, non-commercial use.
  Commercial use would need a different analysis library or a licence from the
  Essentia authors.
