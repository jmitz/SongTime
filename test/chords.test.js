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
