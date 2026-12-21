// Chord and key helpers shared by the leader, the song editor and the server.
// Loaded in the browser as window.SongChords and in Node with require().
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SongChords = api;
})(typeof self !== "undefined" ? self : this, () => {
  const PITCH = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

  // Keys offered in the key menus, in circle-of-fifths order as players read them.
  const MAJOR_KEYS = ["C", "G", "D", "A", "E", "B", "F#", "Db", "Ab", "Eb", "Bb", "F"];
  const MINOR_KEYS = ["Am", "Em", "Bm", "F#m", "C#m", "G#m", "D#m", "Bbm", "Fm", "Cm", "Gm", "Dm"];
  const FLAT_KEYS = new Set(["F", "Bb", "Eb", "Ab", "Db", "Gb", "Dm", "Gm", "Cm", "Fm", "Bbm", "Ebm"]);

  // Root, quality and the rest of a chord such as "F#m7", "Dsus", "D/F#", "Cmaj7".
  const CHORD_PATTERN =
    /^([A-G])([#b]?)((?:m(?!aj)|min)?)((?:maj7|maj9|maj|dim7|dim|aug|m7b5|°|\+|sus2|sus4|sus|add\d+|[b#]\d+|\d+)*)(?:\/([A-G])([#b]?))?$/;

  function pitchOf(letter, accidental) {
    return (PITCH[letter] + (accidental === "#" ? 1 : accidental === "b" ? -1 : 0) + 12) % 12;
  }

  function parseChord(text) {
    const match = CHORD_PATTERN.exec(String(text || "").trim());
    if (!match) return null;
    const [, letter, accidental, minor, extension, bassLetter, bassAccidental] = match;
    return {
      root: pitchOf(letter, accidental),
      rootName: letter + accidental,
      minor: Boolean(minor),
      extension,
      bass: bassLetter ? pitchOf(bassLetter, bassAccidental) : null,
      bassName: bassLetter ? bassLetter + bassAccidental : null,
    };
  }

  function isChord(text) {
    return parseChord(text) != null;
  }

  function isValidKey(key) {
    return MAJOR_KEYS.includes(key) || MINOR_KEYS.includes(key) || ["Gb", "Ebm", "A#m"].includes(key);
  }

  function keyTonic(key) {
    const minor = key.endsWith("m");
    const name = minor ? key.slice(0, -1) : key;
    return { tonic: pitchOf(name[0], name.slice(1)), minor };
  }

  function noteName(pitch, key) {
    return (FLAT_KEYS.has(key) ? FLAT_NAMES : SHARP_NAMES)[((pitch % 12) + 12) % 12];
  }

  // Chords [{...}] read from "[G]Amazing [C]grace" style content.
  function chordsInContent(content) {
    const chords = [];
    for (const match of String(content || "").matchAll(/\[([^\]]+)\]/g)) chords.push(match[1].trim());
    return chords;
  }

  // Major-key triads: I ii iii IV V vi (vii° is rare in this library).
  const MAJOR_DEGREES = [
    [0, false], [2, true], [4, true], [5, false], [7, false], [9, true],
  ];

  function fitsMajorKey(chord, tonic) {
    const step = (chord.root - tonic + 12) % 12;
    return MAJOR_DEGREES.some(([degree, minor]) => degree === step && minor === chord.minor) ||
      (step === 11 && /dim|°|m7b5/.test(chord.extension + (chord.minor ? "m" : "")));
  }

  // Best key for a list of chord names: the major key holding the most of
  // them, with a little weight for starting and ending on its home chord. A
  // song that starts and ends on the relative minor is reported as minor.
  function detectKey(chordNames) {
    const chords = chordNames.map(parseChord).filter(Boolean);
    if (chords.length === 0) return null;
    const first = chords[0];
    const last = chords[chords.length - 1];
    const scored = [];
    for (let tonic = 0; tonic < 12; tonic += 1) {
      const fit = chords.filter((chord) => fitsMajorKey(chord, tonic)).length / chords.length;
      let score = fit;
      if (first.root === tonic && !first.minor) score += 0.05;
      if (last.root === tonic && !last.minor) score += 0.08;
      scored.push({ tonic, fit, score });
    }
    scored.sort((a, b) => b.score - a.score);
    const [best, runnerUp] = scored;
    const relativeMinor = (best.tonic + 9) % 12;
    const minor = first.minor && last.minor && first.root === relativeMinor && last.root === relativeMinor;
    const majorName = MAJOR_KEYS.find((name) => keyTonic(name).tonic === best.tonic);
    const key = minor ? MINOR_KEYS.find((name) => keyTonic(name).tonic === relativeMinor) : majorName;
    return { key, fit: best.fit, close: best.score - runnerUp.score < 0.05 };
  }

  function chordName(rootPitch, key, suffix = "") {
    return noteName(rootPitch, key) + suffix;
  }

  // The key's six main chords, in the order players count them.
  function keyChords(key) {
    const { tonic, minor } = keyTonic(key);
    if (minor) {
      // i, III, iv, v, VI, VII (natural minor)
      return [[0, "m"], [3, ""], [5, "m"], [7, "m"], [8, ""], [10, ""]].map(([step, suffix]) =>
        chordName(tonic + step, key, suffix));
    }
    return MAJOR_DEGREES.map(([step, isMinor]) => chordName(tonic + step, key, isMinor ? "m" : ""));
  }

  // Chords outside the six that this library uses most, per key: V7, I7, II7,
  // III7, Vsus and I/3 for a major key (D7 G7 A7 B7 Dsus G/B in G).
  function commonChords(key) {
    const { tonic, minor } = keyTonic(key);
    if (minor) {
      // V and V7 (harmonic minor), iv7, VII7, i/III bass
      return [
        chordName(tonic + 7, key), chordName(tonic + 7, key, "7"), chordName(tonic + 5, key, "m7"),
        chordName(tonic + 10, key, "7"), chordName(tonic, key, "m7"),
      ];
    }
    return [
      chordName(tonic + 7, key, "7"),
      chordName(tonic, key, "7"),
      chordName(tonic + 2, key, "7"),
      chordName(tonic + 4, key, "7"),
      chordName(tonic + 7, key, "sus"),
      `${chordName(tonic, key)}/${noteName(tonic + 4, key)}`,
      chordName(tonic + 2, key, "m7"),
      `${chordName(tonic + 5, key)}/${noteName(tonic + 7, key)}`,
    ];
  }

  // Notes of the key's scale, for slash-chord bass notes.
  function scaleNotes(key) {
    const { tonic, minor } = keyTonic(key);
    const steps = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
    return steps.map((step) => noteName(tonic + step, key));
  }

  // Apply a change button to a chord: "7", "maj7", "sus", "2", "m" toggle a
  // form of the chord; "/X" sets or clears the bass note. Returns the new name.
  function changeChord(text, change) {
    const chord = parseChord(text);
    if (!chord) return text;
    const bass = chord.bassName ? `/${chord.bassName}` : "";
    if (change.startsWith("/")) {
      const nextBass = change === `/${chord.bassName}` ? "" : change;
      return chord.rootName + (chord.minor ? "m" : "") + chord.extension + nextBass;
    }
    if (change === "m") {
      return chord.rootName + (chord.minor ? "" : "m") + chord.extension + bass;
    }
    const current = chord.extension;
    const target = change === "7" && chord.minor ? "7" : change;
    const next = current === target ? "" : target;
    // maj7 and sus have no minor form here; they replace the minor quality.
    const minor = chord.minor && !["maj7", "sus", "2"].includes(next);
    return chord.rootName + (minor ? "m" : "") + next + bass;
  }

  return {
    parseChord,
    isChord,
    isValidKey,
    detectKey,
    keyChords,
    commonChords,
    scaleNotes,
    changeChord,
    chordsInContent,
    MAJOR_KEYS,
    MINOR_KEYS,
  };
});
