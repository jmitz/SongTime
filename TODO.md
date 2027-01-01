## SongTime To Dos

[] Import song with SongSelect format to system.

[] Add something that shows there is a set list available and allows the leader to start the set list.
  - The set list and the Performing toggle are in the drawer menu, so nothing on the main page shows that a set list is waiting. A "Start set list" button or a badge on the hamburger would do it.

[] Remove the extraneous wording on the pages.
  - Done on phones ("Now Showing" and "Edit Song" are hidden there); still shown on larger screens.

[] Keep track of the popularity of requested songs

[] Generate a random song picker.

[] Give each song its own starting scroll speed, based on the speeds recorded in the song speed log (song_speed_log, v0.6.2). Every song starts at 10 lines/min until then.

[] Get a travel router (for example a GL.iNet) for venues. Phones join the router and the Pi joins it as an ordinary Wi-Fi client (`sudo nmcli dev wifi connect "NAME" password "..."`), which gives much better range than the Pi's own hotspot. Use its 2.4 GHz network for the Pi, and give the Pi a fixed address in the router.

[] Convert more songs to zipper songs (see "Zipper songs" in the README). Checked 2026-12-27; nothing converted yet.
  - First teach the zipper to match capitals to where a fill-in falls (capital at the start of a line, lower case elsewhere). Fill-ins are used exactly as written now, so "Love Him, love Him" would become "Serve Him, Serve Him" and Come Go With Me's last line would start "praying".
  - Good candidates:
    - Father, I Adore You (3): Father / Jesus / Spirit. 3 verses become V1 + Z.
    - Glorify Thy Name (116): Father / Jesus / Spirit. 3 verses become V1 + Z.
    - All That I Need (44): "My only hope" / "My only peace" / "My only joy" / "All that I need". 4 verses become 1 + Z.
    - Jesus in the Morning (10): Jesus / Love Him / Serve Him / Praise Him. 4 verses become V1 + Z. Needs the capitals fix.
    - Come Go With Me To That Land (93): singing / praying / laughter, built from V2; V1 stays. Needs the capitals fix.
    - Gonna Put All my Cares Aside (154): cares / doubt / sins. V4 is different and stays; order V1, C, V1, C, V1, C, V4, C.
    - Down by the Riverside (23): burden / sword and shield. More verses can be added as Z lines.
  - Possible, less worth it:
    - Blind Man (17): choruses C1-C3, way / truth / life. C2 adds "And" to its last line, so it needs a second part. C4 and C5 stay.
    - Old Time Religion (97): V2 changes three phrases (Paul and Silas becomes our fathers / our mothers / our parents). Saves one verse.
  - Leave as they are:
    - For Who He Really Is (143): she / he / they, but the verbs change with them (sees/see, needs/need) and Can/Will is not consistent.
    - Come Away (19), Did You Feel The Mountains Tremble (126) and Forever Faithful (157): the similar sections have different words.
  - Back up the database before converting, then sync the Pi.

## Known Issues

[] songtime.local is unreliable from Android tablets. Saves failed with "Failed to fetch" while the page itself still worked; the Pi's address (http://192.168.0.111:3000) works and is faster.
  - Reserve 192.168.0.111 for the Pi in the router (MAC d8:3a:dd:3e:37:db) and bookmark the address on the tablet.
  - Turn off the Pi's Wi-Fi power saving (command below; also in scripts/pi-network.sh for new setups). Ping times to the Pi ranged from 2 to 104 ms with it on.
    `sudo nmcli connection modify Lothlorien 802-11-wireless.powersave 2` (and the same for Lothlorien_ext and "SongTime hotspot")

[] Error messages are still raw in places. "Failed to fetch" means SongTime could not be reached; only the song lock explains this in plain words. Use the same wording for chord saves, set list changes, the CCLI log and the editor.

[] Edits made on the Pi stay there until a sync. Run `node scripts/sync-pi.js` from Rainier after using the Pi. A sync also copies the Pi's set list, even an empty one, over Rainier's.

[] The Pi's Wi-Fi profiles: Lothlorien (192.168.0.111), Lothlorien_ext, TempPeoriaSDA, and "jdmitz" (the office Wi-Fi, from the original Raspberry Pi Imager setup). Away from home the Pi's address changes, so use http://songtime.local:3000 or check the address with `hostname -I`.

[] The case button wakes a shut-down Pi only while it still has power. Many battery packs switch off a few seconds after the Pi shuts down because it draws so little; then unplug and replug the battery, or use a pack with a low-current (always-on) mode.

[] Fallback hotspot: a phone has joined it, and it starts by itself with hotspot mode on and after a failed join. Not yet seen starting by itself away from home with hotspot mode off. While it checks for home Wi-Fi (every 4 minutes, only when nobody is connected) it is off for 15-40 seconds. After turning on hotspot mode from the leader page, allow 20-30 seconds before the songtime network appears.

[] 94 songs have no author. Fill them in from the songbook or CCLI.

[] The server test "HTTP administration is protected while audience access stays public" fails now and then and passes on rerun. Find the timing problem.

## Suggestions

[] Show the Pi's address on the home page and in the audience menu (a QR code would let phones open the audience page without typing).

[] Add a "Sync now" button or a reminder on Rainier when the Pi has unsynced edits.

[] Warn before leaving the leader page or switching songs with unsaved chord changes.

[] Add a quick "Save" to the editor that does not need scrolling to the bottom (for example Ctrl+S, or a small save button in the header).

[] Make audience suggestions count toward song popularity (ties in with the popularity item above).

## Completed

[X] Leader menu Wi-Fi section (on the Pi, after a one-time `sudo bash ~/SongTime/scripts/pi-wifi-admin.sh`): see the current network, scan, join a new network, switch to or forget a saved one, and turn on hotspot mode, which keeps the songtime hotspot on even with a known network in range and after restarts. A failed join brings the hotspot back. Tested on the Pi.

[X] Audience menu (v0.8.0-v0.8.2): only the song list scrolls, Full screen and Show chords share a row, each viewer can pick their own key when chords are shown, and tapping a suggested song shows its first verse and chorus (it moves to the top and closes once scrolled out of view).

[X] 3D-printed case for the Pi Zero 2 W (hardware/songtime-case.scad and an STL, v0.7.0): a recessed panel-mount button in the end wall, with openings for the power and USB data ports and the SD card. The button is wired to GPIO3 and GND; holding it about a second shuts the Pi down cleanly (`dtoverlay=gpio-shutdown,...` in /boot/firmware/config.txt) and pressing it again starts the Pi.

[X] Leader keys: the first song waits for Down before scrolling. Down starts from the current position, a hold stops, a tap goes one step faster, and a double tap jumps four lines. Left stops, then goes to the top, then to the previous song. Right jumps ahead one step faster, or goes to the next song when stopped or at the end of a song. Speeds are in real lines per minute, starting at 10.

[X] Song speed log: the average scroll speed of each song during a performance is recorded (song_speed_log table, GET /api/song-speeds, merged by the Pi sync; v0.6.2).

[X] Zipper songs: one marked verse plus a Z list of fill-ins is sung as every verse (v0.6.0). Converted Holiness, His Banner Over Me is Love and Ain't No Rock.

[X] Copy one section's chords onto another in the leader editor ("Chords from ... Copy in", v0.5.0).

[X] Change a song's key for the current song only (Key in the leader menu, or "Play in" in the editor) or for good ("Save in key", v0.4.0).

[X] Chord picker in the leader's chord toolbar: the song's key (detected from its chords, or saved with the song) with buttons for the chords in the song, the key's six main chords and its common extras, plus 7 / maj7 / sus / 2 / m / bass-note changes and a box for other chords. Pick a chord, then tap the lyrics to place it or tap a chord to replace it. The song editor has a Key menu too.

[X] Saving chords saves every changed section, not only the one on screen (switching sections no longer loses unsaved changes).

[X] Chord data cleanup: section names in chord brackets (Once Again, It Is Well, Mighty to Save, Wayfaring Stranger), broken brackets (His Banner Over Me, Wayfaring Stranger), B#m to Bm (Take My Life), E#m7 to F#m7 (More Precious Than Silver), and GM7/DM7/FMaj7 spelled maj7.

[X] Song lock and chord saves from tablets: sign-ins now survive server restarts, lock errors are shown beside the toggle, chords can be dragged by touch, and saving chords no longer blanks the song's author.

[X] Live-song list in the leader menu keeps its colour coding on phones and tablets (needs first edit, unlocked, locked), with a filter and a key.

[X] Raspberry Pi network setup (scripts/pi-network.sh): home Wi-Fi, a "songtime" fallback hotspot (http://10.42.0.1:3000), and a USB link (10.12.194.1) that works without Wi-Fi.

[X] When in the set list playing setting make the right and left keys move to the next or previous songs.

[X] Add a menu system to hold the options. (Drawer menu from the hamburger in the upper left on every page.)

[X] Keep track of played songs during an event and build a CCLI log to be used for CCLI reporting.

[X] On the Leader page change the Edit Chords check box to a button and add an x in the upper right corner of the Chord Edit dialog to stop editting.

[X] In the Leader pagte Remove the Build Set List dialog and button and add a button to add the current song to set list.

[X] Build a system that allows the audience to pick and suggest songs from the User page and adds user selections to the current set list. The pick dialog should be opened by a pill next to the Show Chords pill. The pick dialog should open over the current User page on the right side of the screen. List only songs that have the initial and chordPlay settings as true.

[X] Add a system to generate a set list and provide the list to the leader.
  - Songs should have the initial edit checked.
  - While performing have only the list of songs present.
  - An X could be in the upper right corner to stop performing.
  - The song list should be one song per line the dialog should be no wider than the Leader dialog on the page.

[X] Move the controls for the Edit page to a floating dialog like in the leader page. The controls that should go into the floating dialog are:
 - Save Song
 - Delete Song
 - Add Section
 - the page status
   - Ready
   - Saved
   - Pending edits

[X] Check how the Delete works. Minimize the chance that something will be deleted accidentally.

[X] Import song with Ultimate Guitare format to system.
