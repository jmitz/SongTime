const { test } = require("node:test");
const assert = require("node:assert/strict");
const { expandSong, sectionsToSave, placeSlotChords } = require("../public/zipper");

const holiness = {
  id: 7,
  sections: {
    V1: { content: "[G]{Holi[C]ness}, {Holi[D]ness} is what I [C]long for" },
    C: { content: "So [C]take my heart" },
    Z: { content: "Faithfulness\nRighteousness\n" },
  },
  sectionOrder: ["V1", "C", "Z"],
};

test("a marked verse sung once repeats with the song for each fill-in", () => {
  const song = expandSong(holiness);
  assert.deepEqual(song.sectionOrder, ["V1", "C", "V1-2", "C", "V1-3", "C"]);
  assert.equal(song.sections.V1.content, "[G]Holi[C]ness, Holi[D]ness is what I [C]long for");
  assert.equal(song.sections["V1-2"].content, "[G]Fait[C]hfulness, Fait[D]hfulness is what I [C]long for");
  assert.equal(song.sections["V1-3"].label, "Verse 1 · Righteousness");
  assert.equal(song.sections.V1.label, "Verse 1 · Holiness");
  assert.equal(song.sections.Z, undefined);
  // Built once only.
  assert.equal(expandSong(song), song);
});

test("songs without a marked verse or a Z list are left alone", () => {
  const plain = { sections: { V1: { content: "[G]Amen" }, Z: { content: "One" } }, sectionOrder: ["V1", "Z"] };
  assert.equal(expandSong(plain), plain);
  const noList = { sections: { V1: { content: "[G]{Amen}" } }, sectionOrder: ["V1"] };
  assert.equal(expandSong(noList), noList);
});

test("closing sections stay at the end and repeated verses take fill-ins in turn", () => {
  const ending = expandSong({ ...holiness, sections: { ...holiness.sections, E: { content: "Amen" } }, sectionOrder: ["C", "V1", "C", "E"] });
  assert.deepEqual(ending.sectionOrder, ["C", "V1", "C", "V1-2", "C", "V1-3", "C", "E"]);
  const listed = expandSong({ ...holiness, sectionOrder: ["V1", "V1", "C", "V1"] });
  assert.deepEqual(listed.sectionOrder, ["V1", "V1-2", "C", "V1-3"]);
});

test("numbered parts take their own fill-ins and a missing one keeps the verse's words", () => {
  const song = expandSong({
    sections: { V1: { content: "He {1:brought} me to {2:the table}" }, Z: { content: "raised | heavenly places\nled" } },
    sectionOrder: ["V1"],
  });
  assert.equal(song.sections["V1-2"].content, "He raised me to heavenly places");
  assert.equal(song.sections["V1-3"].content, "He led me to the table");
  assert.equal(song.sections["V1-3"].label, "Verse 1 · led / the table");
});

test("chords inside a part move onto the fill-in's words", () => {
  // Same number of words: same word, same letters in.
  assert.equal(
    placeSlotChords("He brought me to [D7]His ba[G]nqueting [D7]tab[G]le", "He raised me up into heavenly places"),
    "He raised me up [D7]into he[G]avenly [D7]pla[G]ces",
  );
  // Fewer words: spread evenly, kept inside the word.
  assert.equal(
    placeSlotChords("He brought me to [D7]His ba[G]nqueting [D7]tab[G]le", "He's the fairest of ten thousand"),
    "He's the fairest [D7]of te[G]n [D7]tho[G]usand",
  );
  assert.equal(placeSlotChords("[G]Holi[C]ness", "Love"), "[G]Lov[C]e");
  assert.equal(placeSlotChords("amen[G]", "so be it"), "so be it[G]");
});

test("chord edits go back into the marked verse; later times through are not edited", () => {
  const song = expandSong(holiness);
  const saved = sectionsToSave(song, new Map([
    ["V1", "[G]Holi[C]ness, Holi[D]ness is [Em]what I [C]long for"],
    ["V1-2", "[A]Faithfulness, Faithfulness is what I long for"],
    ["C", "So take my [C]heart"],
  ]));
  assert.equal(saved.sections.V1.content, "[G]{Holi[C]ness}, {Holi[D]ness} is [Em]what I [C]long for");
  assert.equal(saved.sections["V1-2"], undefined);
  assert.equal(saved.sections.C.content, "So take my [C]heart");
  assert.equal(saved.sections.Z.content, holiness.sections.Z.content);
  assert.deepEqual(saved.sectionOrder, holiness.sectionOrder);
  assert.ok(Object.values(saved.sections).every((section) => !("label" in section)));

  // Every later time through follows the marked verse.
  const again = expandSong({ ...holiness, sections: saved.sections });
  assert.equal(again.sections["V1-3"].content, "[G]Righ[C]teousness, Righ[D]teousness is [Em]what I [C]long for");

  // A verse written out in the song editor is used as written.
  const written = expandSong({ ...holiness, sections: { ...holiness.sections, "V1-2": { content: "[A]Faithfulness" } } });
  assert.equal(written.sections["V1-2"].content, "[A]Faithfulness");
  assert.equal(written.sections["V1-2"].zipOwnChords, true);

  // Chords at the edges of a part stay outside the braces.
  const edge = expandSong({ sections: { V1: { content: "x {ab} y" }, Z: { content: "cd" } }, sectionOrder: ["V1"] });
  assert.equal(sectionsToSave(edge, { V1: "x [G]ab[D] y" }).sections.V1.content, "x [G]{ab}[D] y");
});
