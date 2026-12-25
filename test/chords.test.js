const { test } = require("node:test");
const assert = require("node:assert/strict");
const chords = require("../public/chords");

test("chords parse, including slash, sus, seventh and flat forms", () => {
  for (const name of ["G", "F#m", "D/F#", "Asus", "A7sus", "Dsus4", "Cmaj7", "Bbm7", "C#dim7", "G2", "Em7"]) {
    assert.ok(chords.isChord(name), name);
  }
  for (const name of ["Chorus", "H", "G}", "Ver[Dm", ""]) assert.equal(chords.isChord(name), false, name);
});

test("keys are detected from a song's chords", () => {
  assert.equal(chords.detectKey(["G", "C", "D", "Em", "C", "D7", "G"]).key, "G");
  assert.equal(chords.detectKey(["D", "A", "Bm", "G", "A", "D"]).key, "D");
  assert.equal(chords.detectKey(["Am", "Dm", "E", "Am"]).key, "Am");
  assert.equal(chords.detectKey(["F", "Bb", "C7", "F"]).key, "F");
  assert.equal(chords.detectKey([]), null);
});

test("each key lists its main and common chords with the right spelling", () => {
  assert.deepEqual(chords.keyChords("G"), ["G", "Am", "Bm", "C", "D", "Em"]);
  assert.deepEqual(chords.keyChords("Bb"), ["Bb", "Cm", "Dm", "Eb", "F", "Gm"]);
  assert.deepEqual(chords.keyChords("Em"), ["Em", "G", "Am", "Bm", "C", "D"]);
  assert.deepEqual(chords.commonChords("D").slice(0, 6), ["A7", "D7", "E7", "F#7", "Asus", "D/F#"]);
  assert.deepEqual(chords.scaleNotes("F"), ["F", "G", "A", "Bb", "C", "D", "E"]);
});

test("change buttons toggle a chord's form and bass note", () => {
  assert.equal(chords.changeChord("D", "7"), "D7");
  assert.equal(chords.changeChord("D7", "7"), "D");
  assert.equal(chords.changeChord("Am", "7"), "Am7");
  assert.equal(chords.changeChord("G", "maj7"), "Gmaj7");
  assert.equal(chords.changeChord("A", "sus"), "Asus");
  assert.equal(chords.changeChord("D", "/F#"), "D/F#");
  assert.equal(chords.changeChord("D/F#", "/F#"), "D");
  assert.equal(chords.changeChord("Em", "m"), "E");
  assert.equal(chords.changeChord("D7/F#", "7"), "D/F#");
});

test("only known keys are accepted", () => {
  assert.ok(chords.isValidKey("G"));
  assert.ok(chords.isValidKey("F#m"));
  assert.equal(chords.isValidKey("H"), false);
  assert.equal(chords.isValidKey("G#"), false);
});

test("transposing moves every chord and spells it for the new key", () => {
  const content = "[G]Amazing [C]grace, how [D/F#]sweet [Em7]the [Dsus]sound\n[Cmaj7]  [Verse]";
  assert.equal(
    chords.transposeContent(content, 2, "A"),
    "[A]Amazing [D]grace, how [E/G#]sweet [F#m7]the [Esus]sound\n[Dmaj7]  [Verse]",
  );
  assert.equal(chords.transposeContent("[G]a [D/F#]b [Em]c", 3, "Bb"), "[Bb]a [F/A]b [Gm]c");
  assert.equal(chords.transposeContent("[G]a", 0, "G"), "[G]a");
  assert.equal(chords.transposeChord("Amin7", 2, "B"), "Bmin7");
});

test("key distances count a minor key as its relative major", () => {
  assert.equal(chords.keyShift("G", "A"), 2);
  assert.equal(chords.keyShift("G", "Em"), 0);
  assert.equal(chords.keyShift("D", "C"), 10);
  const choices = chords.transposeChoices("G");
  assert.equal(choices.length, 12);
  assert.deepEqual(choices.find((choice) => choice.key === "F"), { key: "F", semitones: -2 });
  assert.ok(chords.transposeChoices("Em").every((choice) => choice.key.endsWith("m")));
});

test("a song moves to a new key using its saved or detected key", () => {
  const song = { title: "T", key: null, sectionOrder: ["v"], sections: { v: { content: "[G]a [C]b [D]c [G]d" } } };
  assert.equal(chords.songKey(song), "G");
  const moved = chords.transposeSong(song, "Bb");
  assert.equal(moved.key, "Bb");
  assert.equal(moved.sections.v.content, "[Bb]a [Eb]b [F]c [Bb]d");
  assert.equal(song.sections.v.content, "[G]a [C]b [D]c [G]d", "the original is not changed");
  assert.equal(chords.transposeSong(song, "G"), song);
  const noChords = { key: null, sectionOrder: ["v"], sections: { v: { content: "words only" } } };
  assert.equal(chords.transposeSong(noChords, "A"), noChords);
});

test("copyChordsByWord puts chords on the same words of another verse", () => {
  const line = (content) => {
    const chords = [];
    let lyrics = "";
    let last = 0;
    for (const m of content.matchAll(/\[([^\]]+)\]/g)) {
      lyrics += content.slice(last, m.index);
      chords.push({ text: m[1], position: lyrics.length, order: chords.length });
      last = m.index + m[0].length;
    }
    return { lyrics: lyrics + content.slice(last), chords };
  };
  const show = ({ lyrics, chords }) => {
    let out = lyrics;
    for (const c of [...chords].sort((a, b) => b.position - a.position || b.order - a.order)) {
      out = `${out.slice(0, c.position)}[${c.text}]${out.slice(c.position)}`;
    }
    return out;
  };

  const source = [
    line("The [C]sun comes [G]up, it's a [D]new day [Em]dawning;"),
    line("[C]It's time to [G]sing Your song a[D]gain [Em]"),
    line("[G]  [D]"),
    line("[A]extra line"),
  ];
  const target = [
    line("You're r[F]ich in love, and You're slow to anger."),
    line("Your name is great"),
    line("    "),
  ];
  const { lines, copied, dropped } = chords.copyChordsByWord(source, target);

  // Same word, same letters in; the target's own chord is gone.
  assert.equal(show(lines[0]), "You're [C]rich in [G]love, and You're [D]slow to [Em]anger.");
  // "again" is word 7 at 2 letters in: past the end of a 4-word line; the
  // chord after the last word also goes to the end.
  assert.equal(show(lines[1]), "[C]Your name is [G]great[D][Em]");
  // No words: columns are kept.
  assert.equal(show(lines[2]), "[G]  [D]  ");
  assert.equal(copied, 10);
  assert.equal(dropped, 1);
  // The target's lyrics never change.
  assert.deepEqual(lines.map((l) => l.lyrics), target.map((l) => l.lyrics));
});
