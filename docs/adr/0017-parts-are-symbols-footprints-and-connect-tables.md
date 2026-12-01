# Parts are shared Symbols, Footprint variants and Connect tables, as in Eagle

Status: accepted (#111). Replaces the part of [ADR-0005](0005-generic-multi-unit-parts.md) that put each Unit's drawing and numbered Pins inside its Part, and the Preferred footprints with Pin maps.

A Library holds three kinds of item: **Symbols**, **Footprints** and **Parts**. A Part is Units, each showing a Symbol by reference, plus Footprint **variants**. A variant is a Footprint and a **Connect** table that says which Pad (or Pads) each Pin goes to. This is Eagle's model: symbols, packages, and device sets whose devices connect gate pins to pads.

- **Symbols are shared.** One Resistor symbol serves every resistor Part, and an op-amp's two Units show one OPAMP symbol. Editing a Symbol changes every Part in its Library that uses it.
- **Pins have names, not numbers.** A Pin's name is unique in its Symbol. A repeated name gets `@n` (`GND@2`), which isn't shown. The number drawn on the Schematic is the Pad its Component's variant connects it to, so switching a Component from SOIC-8 to DIP-8 changes the numbers shown but not the Nets. A Part with no Footprint shows no numbers.
- **Nets, ERC and the Netlist know a Pin by `unit.pin`** (`A.GND`). A Pin connected to several Pads puts each Pad on its Net.
- **A Component chooses a variant** ([ADR-0008](0008-footprint-is-a-live-component-property.md) still holds: it is a live property). Choosing any other Footprint adds a variant to the Project's copy of the Part, its Pins going to the same Pad numbers as the first variant's (else to Pads named like them).
- **Projects** embed what they use, as before ([ADR-0004](0004-native-format-is-json-foreign-formats-are-lossy-converters.md)): `parts`, `symbols` and `footprints` tables, each item stored once.
- **Format version 9** ([ADR-0014](0014-no-file-compatibility-before-1-0.md): older Project files are refused). Library files are upgraded when read: a version 2 Library's Parts become Symbols, Footprints and variants, so the user's own Parts survive.

## Consequences

- The Library tab is built round Parts (#111): a tree of Parts, Symbols and Footprints; a Part page with its Units, variants and Connect status; a Connect view to join Pins and Pads by clicking.
- The built-in starter Parts and the Eagle importer still write Parts in the older inline shape (a Unit holding its own drawing and numbered Pins); `core/parts.js` `fromInline()` turns them into this shape on the way into a Library or Project. The Symbol editor also edits that shape until the Part page replaces it.

## Considered options

- **Symbols owned by their Part** (KiCad 6 symbols, our ADR-0005): simpler, but every resistor carries its own copy of the drawing, and a fix to one doesn't reach the rest. Rejected: the user asked for Eagle's model.
- **Pin numbers on the Symbol, plus Pin maps per Footprint** (our version 8): two levels of numbering, which the user found confusing. Eagle has one: Pins have names, and Pads have numbers.
