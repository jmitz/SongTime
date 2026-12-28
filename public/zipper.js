// Zipper songs: one verse written once, sung again with a word or phrase
// swapped in. Loaded in the browser as window.SongZipper and in Node with
// require(), so the server and every screen build the same verses.
//
// How a song is written:
//   - In the verse, the part that changes is wrapped in braces, written as the
//     first time through: [G]{Holi[C]ness}, {Holi[D]ness} is what I long for.
//     Two different changing parts are numbered: {1:...} and {2:...}.
//   - A Z section lists the other fill-ins, one per line. With numbered parts,
//     a line gives them in order, split by "|".
//   - Section order: when the marked verse appears once, the order from that
//     verse on (less any closing E sections) is sung once per fill-in. When
//     it appears more than once, each appearance takes the next fill-in.
//   - The chords inside the braces move onto the fill-in's words. Chords are
//     edited on the first time through only; later times are built from it.
//     A section named like "V1-3" (verse V1, third time through), added in
//     the song editor, is used as written in place of the built verse.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SongZipper = api;
})(typeof self !== "undefined" ? self : this, () => {
  const SLOT_PATTERN = /\{(?:(\d+):)?([^{}]*)\}/g;
  const CHORD_PATTERN = /\[([^[\]]+)\]/g;
  const LABELS = { V: "Verse", C: "Chorus", B: "Bridge", E: "Ending", P: "Pre-chorus", T: "Tag", I: "Intro" };
  const LABEL_TEXT_LIMIT = 28;

  function isZipList(sectionId) {
    return /^Z\d*$/i.test(String(sectionId));
  }

  function hasSlots(content) {
    return /\{(?:\d+:)?[^{}]*\}/.test(String(content || ""));
  }

  // "Holi[C]ness" -> { lyrics: "Holiness", chords: [{ text: "C", position: 4 }] }
  function parseChords(text) {
    const chords = [];
    let lyrics = "";
    let last = 0;
    for (const match of String(text || "").matchAll(CHORD_PATTERN)) {
      lyrics += text.slice(last, match.index);
      chords.push({ text: match[1], position: lyrics.length });
      last = match.index + match[0].length;
    }
    return { lyrics: lyrics + String(text || "").slice(last), chords };
  }

  function writeChords(lyrics, chords) {
    const sorted = chords
      .map((chord, order) => ({ ...chord, order }))
      .sort((a, b) => a.position - b.position || a.order - b.order);
    let out = "";
    let cursor = 0;
    for (const chord of sorted) {
      const position = Math.max(0, Math.min(lyrics.length, chord.position));
      out += lyrics.slice(cursor, position) + `[${chord.text}]`;
      cursor = position;
    }
    return out + lyrics.slice(cursor);
  }

  function stripChords(text) {
    return String(text || "").replace(CHORD_PATTERN, "");
  }

  function wordsOf(text) {
    return [...String(text || "").matchAll(/\S+/g)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  }

  // Move the chords of one occurrence of a changing part onto its fill-in.
  // A chord keeps its word (spread evenly when the word counts differ) and
  // its number of letters into the word; one after the last word stays last.
  function placeSlotChords(slotText, fillIn) {
    const source = parseChords(slotText);
    const from = wordsOf(source.lyrics);
    const to = wordsOf(fillIn);
    const chords = source.chords.map((chord) => {
      if (!from.length || !to.length) return { text: chord.text, position: 0 };
      const wordIndex = from.findIndex((word) => chord.position < word.end);
      if (wordIndex < 0) return { text: chord.text, position: fillIn.length };
      const offset = Math.max(0, chord.position - from[wordIndex].start);
      const targetIndex =
        from.length === to.length || from.length === 1
          ? Math.min(wordIndex, to.length - 1)
          : Math.round((wordIndex * (to.length - 1)) / (from.length - 1));
      const word = to[targetIndex];
      return { text: chord.text, position: Math.min(word.start + offset, word.end - 1) };
    });
    return writeChords(fillIn, chords);
  }

  // A verse with its changing parts filled in. fills[n] is the text for part
  // n + 1; a missing fill keeps the verse's own words for that part.
  function fillTemplate(content, fills) {
    return String(content || "").replace(SLOT_PATTERN, (_match, number, slotText) => {
      const fill = fills ? fills[(Number(number) || 1) - 1] : undefined;
      return fill === undefined ? slotText : placeSlotChords(slotText, fill);
    });
  }

  // The verse's own words for each changing part: ["Holiness"].
  function templateFills(content) {
    const fills = [];
    for (const match of String(content || "").matchAll(SLOT_PATTERN)) {
      const index = (Number(match[1]) || 1) - 1;
      if (fills[index] === undefined) fills[index] = stripChords(match[2]).trim();
    }
    return fills;
  }

  function zipItems(sections) {
    return Object.keys(sections || {})
      .filter(isZipList)
      .sort()
      .flatMap((id) => String(sections[id]?.content ?? sections[id] ?? "").split("\n"))
      .map((line) => stripChords(line).trim())
      .filter(Boolean)
      .map((line) => line.split("|").map((part) => part.trim()));
  }

  function baseLabel(sectionId) {
    if (/^\d+$/.test(sectionId)) return `Verse ${sectionId}`;
    const match = String(sectionId).match(/^([A-Za-z]+)(\d*)$/);
    if (!match) return String(sectionId);
    const name = LABELS[match[1].toUpperCase()] || match[1];
    return match[2] ? `${name} ${match[2]}` : name;
  }

  function shortText(fills) {
    const text = fills.filter(Boolean).join(" / ");
    return text.length > LABEL_TEXT_LIMIT ? `${text.slice(0, LABEL_TEXT_LIMIT - 1).trimEnd()}…` : text;
  }

  function builtId(templateId, round) {
    return round === 1 ? templateId : `${templateId}-${round}`;
  }

  // The song as it is sung: every marked verse built once per fill-in, the
  // section order to match, and no Z section. Songs without marked verses or
  // without a Z list come back unchanged. Safe to call twice.
  function expandSong(song) {
    if (!song?.sections || !Array.isArray(song.sectionOrder) || song.zip) return song;
    const items = zipItems(song.sections);
    const templateIds = Object.keys(song.sections).filter(
      (id) => !isZipList(id) && hasSlots(song.sections[id]?.content),
    );
    if (!items.length || !templateIds.length) return song;

    const rounds = items.length + 1;
    const order = song.sectionOrder.filter((id) => !isZipList(id));
    const appearances = (id) => order.filter((entry) => entry === id).length;
    const used = templateIds.filter((id) => appearances(id) > 0);
    let roundsOrder;

    if (used.length && used.every((id) => appearances(id) === 1)) {
      // Sung once in the order: repeat from that verse on, once per fill-in.
      const first = Math.min(...used.map((id) => order.indexOf(id)));
      let end = order.length;
      while (end > first + 1 && /^E\d*$/i.test(order[end - 1])) end -= 1;
      const block = order.slice(first, end);
      roundsOrder = [
        ...order.slice(0, first).map((id) => [id, 0]),
        ...Array.from({ length: rounds }, (_, index) => block.map((id) => [id, index + 1])).flat(),
        ...order.slice(end).map((id) => [id, 0]),
      ];
    } else {
      const next = {};
      roundsOrder = order.map((id) => {
        if (!templateIds.includes(id)) return [id, 0];
        next[id] = (next[id] || 0) + 1;
        return [id, ((next[id] - 1) % rounds) + 1];
      });
    }

    const sections = {};
    const built = {};
    const sectionOrder = roundsOrder.map(([id, round]) => {
      if (!templateIds.includes(id)) {
        sections[id] = song.sections[id];
        return id;
      }
      const sectionId = builtId(id, round);
      if (!sections[sectionId]) {
        const template = song.sections[id];
        const ownWords = templateFills(template.content);
        const fills = round === 1 ? ownWords : items[round - 2];
        const own = round > 1 ? song.sections[sectionId] : null;
        sections[sectionId] = {
          ...template,
          content: own ? own.content : fillTemplate(template.content, round === 1 ? null : fills),
          label: `${template.label || baseLabel(id)} · ${shortText(ownWords.map((words, index) => fills[index] || words))}`,
          zipOwnChords: Boolean(own),
        };
        built[sectionId] = { template: id, round };
      }
      return sectionId;
    });

    return {
      ...song,
      sections,
      sectionOrder,
      zip: { sections: song.sections, sectionOrder: song.sectionOrder, built },
    };
  }

  // Put chords edited on the plain verse back into its marked version: the
  // braces go back around the same letters. Lines whose words changed keep
  // the marked version.
  function restoreSlots(templateContent, editedContent) {
    const templateLines = String(templateContent || "").split("\n");
    const editedLines = String(editedContent || "").split("\n");
    return templateLines
      .map((templateLine, index) => {
        const spans = [];
        let lyrics = "";
        let last = 0;
        const withoutChords = stripChords(templateLine);
        for (const match of withoutChords.matchAll(SLOT_PATTERN)) {
          lyrics += withoutChords.slice(last, match.index);
          spans.push({ start: lyrics.length, end: lyrics.length + match[2].length, open: match[1] ? `{${match[1]}:` : "{" });
          lyrics += match[2];
          last = match.index + match[0].length;
        }
        lyrics += withoutChords.slice(last);

        const edited = parseChords(editedLines[index] ?? "");
        if (edited.lyrics !== lyrics) return templateLine;

        let out = "";
        for (let position = 0; position <= lyrics.length; position += 1) {
          if (spans.some((span) => span.end === position && span.start !== position)) out += "}";
          for (const chord of edited.chords) if (chord.position === position) out += `[${chord.text}]`;
          const opening = spans.find((span) => span.start === position);
          if (opening) out += opening.open + (opening.start === opening.end ? "}" : "");
          if (position < lyrics.length) out += lyrics[position];
        }
        return out;
      })
      .join("\n");
  }

  // The sections and order to save after chord edits on the song as sung.
  // edits: Map or object of section id (as sung) -> new content. Edits on the
  // first time through go back into the marked verse; edits on a later time
  // through are ignored (those verses are built, not edited).
  function sectionsToSave(song, edits) {
    const changes = edits instanceof Map ? edits : new Map(Object.entries(edits || {}));
    const source = song?.zip ? song.zip.sections : song?.sections || {};
    const sections = Object.fromEntries(
      Object.entries(source).map(([id, section]) => [id, { ...section, content: section.content }]),
    );
    for (const [id, content] of changes) {
      const built = song?.zip?.built?.[id];
      if (!built) {
        sections[id] = { ...(sections[id] || {}), content };
      } else if (built.round === 1) {
        sections[built.template] = { ...sections[built.template], content: restoreSlots(sections[built.template].content, content) };
      }
    }
    for (const section of Object.values(sections)) {
      delete section.label;
      delete section.zipOwnChords;
    }
    return { sections, sectionOrder: song?.zip ? song.zip.sectionOrder : song?.sectionOrder };
  }

  return { expandSong, sectionsToSave, fillTemplate, placeSlotChords, restoreSlots, isZipList, hasSlots };
});
