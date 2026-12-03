// The JSON Schema of the Native format (.ecad), version 9. The single source: opening a file
// checks it (core/project.js), the tests check what the app writes, and
// tools/write-format-example.js publishes it as docs/formats/ecad.schema.json.
// Meaning of each field: docs/formats/ecad.md.
export const ECAD_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://jonsole.github.io/ElectroCAD/formats/ecad.schema.json",
  "title": "ElectroCAD Project (.ecad), format version 9",
  "description": "The Native format. See docs/formats/ecad.md for the meaning of each field. Strict on purpose: the tests check that every key the app writes is described here. Opening a file refuses anything it doesn't describe (ADR-0014). Uses only a plain subset of JSON Schema (type, const, enum, required, properties, additionalProperties, items, minItems, maxItems, minimum, minLength, oneOf, $ref).",
  "type": "object",
  "required": [
    "format",
    "version",
    "id",
    "name",
    "parts",
    "symbols",
    "components",
    "footprints",
    "schematic",
    "board",
    "fieldStyles",
    "titleBlock"
  ],
  "additionalProperties": false,
  "properties": {
    "format": {
      "const": "electrocad"
    },
    "version": {
      "const": 9,
      "description": "Goes up with every format change. Before 1.0 there is no compatibility: a file of any other version is refused (ADR-0014)."
    },
    "id": {
      "$ref": "#/$defs/id"
    },
    "name": {
      "type": "string"
    },
    "libraries": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "description": "The Libraries this Project uses (#111, Eagle's USE), by id: the Schematic's part picker shows their Parts. Absent: none. New Projects use builtin."
    },
    "parts": {
      "type": "object",
      "description": "Every Part used, keyed by its Library origin (\"library/partId@version\"), so Parts from different Libraries never clash. Frozen copies (ADR-0004). A Part refers to its Symbols and Footprints by key in symbols and footprints.",
      "additionalProperties": {
        "$ref": "#/$defs/part"
      }
    },
    "symbols": {
      "type": "object",
      "description": "The Symbols the Parts use (ADR-0017), stored once and referenced by key (\"library/name\") from a Part's units.",
      "additionalProperties": {
        "$ref": "#/$defs/projectSymbol"
      }
    },
    "components": {
      "type": "object",
      "description": "Keyed by Component id.",
      "additionalProperties": {
        "$ref": "#/$defs/component"
      }
    },
    "footprints": {
      "type": "object",
      "description": "The Footprints the Parts' variants (and board-only Footprints) use, stored once and referenced by key (\"library/name\").",
      "additionalProperties": {
        "$ref": "#/$defs/projectFootprint"
      }
    },
    "schematic": {
      "type": "object",
      "required": [
        "sheets"
      ],
      "additionalProperties": false,
      "properties": {
        "showSheetRefs": {
          "type": "boolean",
          "description": "Global labels show the other sheets their net is on, e.g. [3,5] (#76), unless a label says otherwise. New projects: true; absent: false."
        },
        "textFont": {
          "enum": [
            "system",
            "vector"
          ],
          "description": "How schematic text is drawn (Sheet setup): the system font (absent: the default) or the vector font with Eagle's metrics (#79; Eagle imports use it)."
        },
        "sheets": {
          "type": "array",
          "minItems": 1,
          "items": {
            "$ref": "#/$defs/sheet"
          }
        }
      }
    },
    "board": {
      "$ref": "#/$defs/board"
    },
    "notes": {
      "type": "string",
      "description": "Project notes (#129): design decisions, open questions, what to do next, as plain text. Optional. Shown and edited in the AI chat's Notes, sent to the AI with every message; the AI writes them when asked."
    },
    "titleBlock": {
      "type": "object",
      "description": "The title block fields shown on every Sheet (#59). Sheet name and number are filled in per Sheet.",
      "required": [
        "title",
        "company",
        "author",
        "revision",
        "date",
        "comment"
      ],
      "additionalProperties": false,
      "properties": {
        "title": {
          "type": "string",
          "description": "Empty: the Project name."
        },
        "company": {
          "type": "string"
        },
        "author": {
          "type": "string"
        },
        "revision": {
          "type": "string"
        },
        "date": {
          "type": "string",
          "description": "As typed."
        },
        "comment": {
          "type": "string"
        }
      }
    },
    "fieldStyles": {
      "type": "object",
      "required": [
        "default",
        "styles"
      ],
      "additionalProperties": false,
      "properties": {
        "default": {
          "type": "string",
          "description": "Key in styles: the Project's default Field style."
        },
        "styles": {
          "type": "object",
          "description": "Every Field style the Project uses, keyed by style id (ADR-0012).",
          "additionalProperties": {
            "$ref": "#/$defs/fieldStyle"
          }
        }
      }
    }
  },
  "$defs": {
    "id": {
      "type": "string",
      "minLength": 1
    },
    "nm": {
      "type": "integer",
      "description": "A length or coordinate in nanometres (ADR-0003)."
    },
    "point": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/nm"
      },
      "minItems": 2,
      "maxItems": 2,
      "description": "[x, y] in nm, +Y down."
    },
    "rot90": {
      "enum": [
        0,
        90,
        180,
        270
      ],
      "description": "Degrees, counter-clockwise on screen."
    },
    "part": {
      "type": "object",
      "required": [
        "id",
        "name",
        "prefix",
        "units"
      ],
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "description": "Same as its key in parts."
        },
        "name": {
          "type": "string"
        },
        "prefix": {
          "type": "string",
          "description": "Reference designator prefix, e.g. R, C, U."
        },
        "defaultValue": {
          "type": "string"
        },
        "keywords": {
          "type": "string",
          "description": "Space-separated search words for the Part picker."
        },
        "origin": {
          "type": "object",
          "required": [
            "library",
            "partId",
            "version"
          ],
          "additionalProperties": false,
          "properties": {
            "library": {
              "type": "string"
            },
            "partId": {
              "type": "string"
            },
            "version": {
              "type": "integer"
            }
          },
          "description": "Library origin, for Update from Library (#39)."
        },
        "units": {
          "type": "array",
          "minItems": 1,
          "items": {
            "$ref": "#/$defs/unit"
          },
          "description": "ADR-0005: always an array, usually one Unit. Each shows a Symbol (ADR-0017)."
        },
        "footprints": {
          "type": "array",
          "description": "Footprint variants (ADR-0017): each a Footprint and its Connect table. The first is the default for a new Component.",
          "items": {
            "$ref": "#/$defs/variant"
          }
        },
        "description": {
          "type": "string",
          "description": "What it is, for the Part picker and the Library."
        }
      }
    },
    "unit": {
      "type": "object",
      "required": [
        "name",
        "symbol"
      ],
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "description": "A, B, C… (Eagle: the gate name). Unique in the Part; Pins are known by \"<unit>.<pin>\"."
        },
        "symbol": {
          "type": "string",
          "minLength": 1,
          "description": "The Symbol it shows: a key in the Project's symbols (in a Library: an id in its symbols)."
        },
        "swap": {
          "type": "integer",
          "minimum": 0,
          "description": "Units with the same swap level above 0 can be swapped (Eagle's swaplevel). Default 0."
        }
      }
    },
    "pin": {
      "type": "object",
      "required": [
        "name",
        "at",
        "dir",
        "length",
        "type"
      ],
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "description": "Unique in its Symbol: how Connect knows it. \"@n\" keeps a repeated name apart (GND@2) and isn't shown. ~{…} draws a bar over the text inside (#63): \"~{RESET}\", \"IS/~{RD}\"."
        },
        "at": {
          "$ref": "#/$defs/point",
          "description": "The connection tip, in the Symbol's frame."
        },
        "dir": {
          "enum": [
            "L",
            "R",
            "U",
            "D"
          ],
          "description": "From the tip into the body."
        },
        "length": {
          "$ref": "#/$defs/nm"
        },
        "type": {
          "enum": [
            "passive",
            "input",
            "output",
            "bidirectional",
            "tri_state",
            "power_in",
            "power_out",
            "open_collector",
            "open_emitter",
            "unspecified",
            "no_connect"
          ]
        },
        "shape": {
          "enum": [
            "line",
            "inverted",
            "clock",
            "inverted-clock"
          ],
          "description": "Its mark (#63): an inversion bubble at the body, a clock wedge inside it, or both. Default line."
        },
        "showName": {
          "type": "boolean",
          "description": "false: its name isn't shown (#63), whatever the Unit's hidePinNames. Default true."
        },
        "showNumber": {
          "type": "boolean",
          "description": "false: its pad number isn't shown (#63), whatever the Symbol's hidePinNumbers. Default true."
        }
      }
    },
    "boardDrawing": {
      "description": "A Board drawing (#66), in board nm. Widths are pen widths in nm (absent: the layer's default); text is mirrored on the B.* layers.",
      "oneOf": [
        {
          "type": "object",
          "required": [
            "id",
            "type",
            "layer",
            "text",
            "at",
            "size"
          ],
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "text"
            },
            "id": {
              "$ref": "#/$defs/id"
            },
            "layer": {
              "type": "string"
            },
            "text": {
              "type": "string",
              "minLength": 1
            },
            "at": {
              "$ref": "#/$defs/point",
              "description": "The centre of the text."
            },
            "size": {
              "$ref": "#/$defs/nm",
              "description": "Text height, in the board's text font."
            },
            "rot": {
              "type": "number",
              "description": "Degrees anticlockwise."
            }
          }
        },
        {
          "type": "object",
          "required": [
            "id",
            "type",
            "layer",
            "pts"
          ],
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "line"
            },
            "id": {
              "$ref": "#/$defs/id"
            },
            "layer": {
              "type": "string"
            },
            "pts": {
              "$ref": "#/$defs/points"
            },
            "width": {
              "$ref": "#/$defs/nm"
            }
          }
        },
        {
          "type": "object",
          "required": [
            "id",
            "type",
            "layer",
            "start",
            "mid",
            "end"
          ],
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "arc"
            },
            "id": {
              "$ref": "#/$defs/id"
            },
            "layer": {
              "type": "string"
            },
            "start": {
              "$ref": "#/$defs/point"
            },
            "mid": {
              "$ref": "#/$defs/point"
            },
            "end": {
              "$ref": "#/$defs/point"
            },
            "width": {
              "$ref": "#/$defs/nm"
            }
          }
        },
        {
          "type": "object",
          "required": [
            "id",
            "type",
            "layer",
            "a",
            "b"
          ],
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "rect"
            },
            "id": {
              "$ref": "#/$defs/id"
            },
            "layer": {
              "type": "string"
            },
            "a": {
              "$ref": "#/$defs/point"
            },
            "b": {
              "$ref": "#/$defs/point"
            },
            "width": {
              "$ref": "#/$defs/nm"
            },
            "fill": {
              "$ref": "#/$defs/fill"
            }
          }
        },
        {
          "type": "object",
          "required": [
            "id",
            "type",
            "layer",
            "c",
            "r"
          ],
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "circle"
            },
            "id": {
              "$ref": "#/$defs/id"
            },
            "layer": {
              "type": "string"
            },
            "c": {
              "$ref": "#/$defs/point"
            },
            "r": {
              "$ref": "#/$defs/nm"
            },
            "width": {
              "$ref": "#/$defs/nm"
            },
            "fill": {
              "$ref": "#/$defs/fill"
            }
          }
        },
        {
          "type": "object",
          "required": [
            "id",
            "type",
            "layer",
            "pts"
          ],
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "poly"
            },
            "id": {
              "$ref": "#/$defs/id"
            },
            "layer": {
              "type": "string"
            },
            "pts": {
              "$ref": "#/$defs/points"
            },
            "width": {
              "$ref": "#/$defs/nm"
            },
            "fill": {
              "$ref": "#/$defs/fill"
            }
          }
        }
      ]
    },
    "shape": {
      "oneOf": [
        {
          "type": "object",
          "required": [
            "type",
            "at",
            "text",
            "size"
          ],
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "text"
            },
            "at": {
              "$ref": "#/$defs/point",
              "description": "The centre of the text (its anchor when align is set); without rot it is drawn upright, whatever the Symbol's or Footprint's rotation."
            },
            "text": {
              "type": "string",
              "minLength": 1
            },
            "size": {
              "$ref": "#/$defs/nm",
              "description": "Text height."
            },
            "layer": {
              "type": "string"
            },
            "rot": {
              "type": "number",
              "description": "Footprint text (#84): degrees anticlockwise relative to the Footprint; it turns with it and is kept readable."
            },
            "align": {
              "enum": [
                "bottom-left",
                "bottom-center",
                "bottom-right",
                "center-left",
                "center",
                "center-right",
                "top-left",
                "top-center",
                "top-right"
              ],
              "description": "Footprint text (#84): `at` is this point of the text (Eagle's anchors)."
            },
            "spin": {
              "type": "boolean",
              "description": "Footprint text (#84): never turned the other way up."
            }
          }
        },
        {
          "type": "object",
          "required": [
            "type",
            "a",
            "b"
          ],
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "rect"
            },
            "a": {
              "$ref": "#/$defs/point"
            },
            "b": {
              "$ref": "#/$defs/point"
            },
            "fill": {
              "$ref": "#/$defs/fill"
            },
            "width": {
              "$ref": "#/$defs/strokeScale"
            },
            "generated": {
              "type": "boolean",
              "description": "A courtyard an importer made because the library had none (#67; older Eagle imports): DRC reports its overlaps as warnings."
            },
            "layer": {
              "type": "string"
            }
          }
        },
        {
          "type": "object",
          "required": [
            "type",
            "pts"
          ],
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "line"
            },
            "pts": {
              "$ref": "#/$defs/points"
            },
            "width": {
              "$ref": "#/$defs/strokeScale"
            },
            "layer": {
              "type": "string"
            }
          }
        },
        {
          "type": "object",
          "required": [
            "type",
            "pts"
          ],
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "poly"
            },
            "pts": {
              "$ref": "#/$defs/points"
            },
            "fill": {
              "$ref": "#/$defs/fill"
            },
            "width": {
              "$ref": "#/$defs/strokeScale"
            },
            "layer": {
              "type": "string"
            }
          }
        },
        {
          "type": "object",
          "required": [
            "type",
            "c",
            "r"
          ],
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "circle"
            },
            "c": {
              "$ref": "#/$defs/point"
            },
            "r": {
              "$ref": "#/$defs/nm"
            },
            "fill": {
              "$ref": "#/$defs/fill"
            },
            "width": {
              "$ref": "#/$defs/strokeScale"
            },
            "generated": {
              "type": "boolean",
              "description": "A courtyard an importer made because the library had none (#67): DRC reports its overlaps as warnings."
            },
            "layer": {
              "type": "string"
            }
          }
        },
        {
          "type": "object",
          "required": [
            "type",
            "start",
            "mid",
            "end"
          ],
          "additionalProperties": false,
          "properties": {
            "type": {
              "const": "arc"
            },
            "start": {
              "$ref": "#/$defs/point"
            },
            "mid": {
              "$ref": "#/$defs/point",
              "description": "Any point on the arc between start and end (three points, so no angles are stored)."
            },
            "end": {
              "$ref": "#/$defs/point"
            },
            "width": {
              "$ref": "#/$defs/strokeScale"
            },
            "layer": {
              "type": "string"
            }
          }
        }
      ]
    },
    "points": {
      "type": "array",
      "minItems": 2,
      "items": {
        "$ref": "#/$defs/point"
      }
    },
    "fill": {
      "enum": [
        "none",
        "background",
        "outline"
      ]
    },
    "strokeScale": {
      "type": "number",
      "minimum": 0,
      "description": "Multiplier on the standard line width (not nm)."
    },
    "footprint": {
      "type": "object",
      "required": [
        "name",
        "pads"
      ],
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string"
        },
        "pads": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/pad"
          }
        },
        "graphics": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/shape"
          },
          "description": "Shapes with a layer: F.SilkS, F.CrtYd, F.Fab…"
        },
        "model": {
          "$ref": "#/$defs/model3d",
          "description": "Its 3D model (ADR-0016, #110). Absent: a box from the courtyard."
        }
      }
    },
    "model3d": {
      "description": "A Footprint's 3D model (ADR-0016, #110), in the Footprint's frame: x right, y down (as in 2D), z up from the board's top surface, nm.",
      "oneOf": [
        {
          "type": "object",
          "required": [
            "source",
            "generator",
            "params"
          ],
          "additionalProperties": false,
          "properties": {
            "source": {
              "const": "generated"
            },
            "generator": {
              "type": "string",
              "description": "A package family in library/models.js: chip, soic, dip, sot23, sot23-5, sot223, sod, do214, melf, elec, qfp, qfn, header, shroud, terminal, axial, radial, led5, to92, to220, crystal, switch."
            },
            "params": {
              "type": "object",
              "description": "The family's parameters (numbers in nm, choices as strings), editable; the model is rebuilt from them."
            },
            "placement": {
              "$ref": "#/$defs/modelPlacement"
            }
          }
        },
        {
          "type": "object",
          "required": [
            "source",
            "shapes"
          ],
          "additionalProperties": false,
          "properties": {
            "source": {
              "const": "shapes"
            },
            "shapes": {
              "type": "array",
              "items": {
                "$ref": "#/$defs/modelShape"
              }
            },
            "placement": {
              "$ref": "#/$defs/modelPlacement"
            }
          }
        },
        {
          "type": "object",
          "required": [
            "source",
            "parts"
          ],
          "additionalProperties": false,
          "description": "An imported model (a DabbleCAD design, 3MF, GLB or STL), kept in the Footprint so the file carries it.",
          "properties": {
            "source": {
              "const": "mesh"
            },
            "parts": {
              "type": "array",
              "minItems": 1,
              "items": {
                "type": "object",
                "required": [
                  "data"
                ],
                "additionalProperties": false,
                "properties": {
                  "name": {
                    "type": "string"
                  },
                  "color": {
                    "type": "string",
                    "pattern": "^#[0-9a-fA-F]{6}$"
                  },
                  "clear": {
                    "type": "boolean",
                    "description": "See-through (glass, a clear lens)."
                  },
                  "data": {
                    "type": "string",
                    "description": "The part's triangles: little-endian float32 [x, y, z, ...] in mm (x right, y up, z up from the board's top: the Footprint's y flipped), base64."
                  }
                }
              }
            },
            "placement": {
              "$ref": "#/$defs/modelPlacement"
            }
          }
        }
      ]
    },
    "modelPlacement": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "offset": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3,
          "description": "[x, y, z] nm"
        },
        "rotate": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3,
          "description": "[x, y, z] degrees"
        },
        "scale": {
          "type": "number",
          "minimum": 0
        }
      }
    },
    "modelShape": {
      "type": "object",
      "required": [
        "id",
        "kind",
        "material"
      ],
      "additionalProperties": false,
      "description": "One shape of a shapes model. box: at (the centre of its base), size [x, y, z], rot, radius (its upright edges rounded), edgeRadius (all its edges rounded). cylinder: at (the centre of its base), r, h, axis. extrude: outline, raised by h along axis (default z) from at on that axis; for axis x its points are [y, z], for y [x, z]. hole: true makes the shape a cut-out, taken away from the shapes it overlaps. lead: a lead from `from` (where it leaves the body) to pad `pad`, in a style, w wide and t thick.",
      "properties": {
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "kind": {
          "enum": [
            "box",
            "cylinder",
            "extrude",
            "lead"
          ]
        },
        "material": {
          "enum": [
            "plastic-black",
            "plastic-grey",
            "plastic-beige",
            "tin",
            "gold",
            "copper",
            "ceramic",
            "led-clear",
            "led",
            "aluminium",
            "tantalum",
            "glass",
            "plastic-white",
            "plastic-green",
            "plastic-blue"
          ]
        },
        "color": {
          "type": "string",
          "description": "material led: its colour (#rrggbb)."
        },
        "at": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "size": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "rot": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3,
          "description": "degrees about x, y, z"
        },
        "r": {
          "type": "number",
          "minimum": 0
        },
        "h": {
          "type": "number",
          "minimum": 0
        },
        "axis": {
          "enum": [
            "x",
            "y",
            "z"
          ],
          "description": "cylinder: the way it points. extrude: the way it is raised (default z)."
        },
        "radius": {
          "type": "number",
          "minimum": 0,
          "description": "box: its upright edges rounded to this radius (nm)."
        },
        "edgeRadius": {
          "type": "number",
          "minimum": 0,
          "description": "box: all its edges rounded to this radius (nm)."
        },
        "hole": {
          "type": "boolean",
          "description": "A cut-out: taken away from the shapes it overlaps, not drawn itself."
        },
        "outline": {
          "type": "object",
          "required": [
            "start",
            "steps"
          ],
          "additionalProperties": false,
          "properties": {
            "start": {
              "$ref": "#/$defs/point"
            },
            "steps": {
              "type": "array",
              "items": {
                "type": "object",
                "required": [
                  "to"
                ],
                "additionalProperties": false,
                "properties": {
                  "to": {
                    "$ref": "#/$defs/point"
                  },
                  "mid": {
                    "$ref": "#/$defs/point"
                  }
                }
              }
            }
          }
        },
        "pad": {
          "type": "string"
        },
        "from": {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 3,
          "maxItems": 3
        },
        "style": {
          "enum": [
            "gullwing",
            "jlead",
            "straight",
            "flat"
          ]
        },
        "section": {
          "enum": [
            "round",
            "flat"
          ],
          "description": "lead: its cross-section, a round wire (w across) or a flat strip (w wide, t thick). Left out: round for a straight lead, else flat."
        },
        "w": {
          "type": "number",
          "minimum": 0
        },
        "t": {
          "type": "number",
          "minimum": 0
        }
      }
    },
    "pad": {
      "type": "object",
      "required": [
        "number",
        "at",
        "shape",
        "size",
        "layers"
      ],
      "additionalProperties": false,
      "properties": {
        "number": {
          "type": "string"
        },
        "at": {
          "$ref": "#/$defs/point"
        },
        "shape": {
          "enum": [
            "rect",
            "circle",
            "oval",
            "roundrect",
            "chamfer"
          ],
          "description": "chamfer (#70): a rectangle with its corners cut (an octagon by default)."
        },
        "chamfer": {
          "type": "number",
          "minimum": 0,
          "maximum": 0.5,
          "description": "chamfer pads: how far each corner is cut, as a fraction of the shorter side. Absent: 0.2929, a regular octagon on a square."
        },
        "corners": {
          "type": "array",
          "items": {
            "enum": [
              "tl",
              "tr",
              "br",
              "bl"
            ]
          },
          "description": "chamfer pads: the corners cut. Absent: all four."
        },
        "size": {
          "$ref": "#/$defs/point",
          "description": "[width, height] in nm."
        },
        "drill": {
          "$ref": "#/$defs/nm",
          "description": "Through-hole pads only."
        },
        "innerSize": {
          "$ref": "#/$defs/nm",
          "description": "Through-hole pads (#82): the pad's diameter on the inner copper layers, where it is round (Eagle's inner restring). Absent: the same as on top and bottom."
        },
        "layers": {
          "type": "array",
          "items": {
            "type": "string"
          }
        }
      }
    },
    "component": {
      "type": "object",
      "required": [
        "id",
        "partId",
        "ref",
        "value",
        "mpn",
        "footprint",
        "fields"
      ],
      "additionalProperties": false,
      "properties": {
        "id": {
          "$ref": "#/$defs/id"
        },
        "partId": {
          "type": "string",
          "description": "Key in parts."
        },
        "ref": {
          "type": "string",
          "minLength": 1,
          "description": "Reference designator, unique in the Project, no spaces."
        },
        "value": {
          "type": "string",
          "description": "As typed; Field styles only change how it is drawn."
        },
        "mpn": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "manufacturer",
                "number"
              ],
              "additionalProperties": false,
              "properties": {
                "manufacturer": {
                  "type": "string"
                },
                "number": {
                  "type": "string"
                }
              }
            }
          ]
        },
        "footprint": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "variant"
              ],
              "additionalProperties": false,
              "properties": {
                "variant": {
                  "type": "string",
                  "description": "The id of one of its Part's footprint variants (ADR-0008, ADR-0017). Its Pins go to that variant's Pads."
                }
              }
            }
          ]
        },
        "fields": {
          "type": "object",
          "description": "Custom fields: name -> text.",
          "additionalProperties": {
            "type": "string"
          }
        },
        "fieldStyle": {
          "type": "string",
          "description": "Key in fieldStyles.styles; absent = the Project default."
        }
      }
    },
    "sheet": {
      "type": "object",
      "required": [
        "id",
        "name",
        "symbols",
        "wires",
        "labels",
        "noConnects",
        "drawings",
        "paper",
        "grid",
        "origin"
      ],
      "additionalProperties": false,
      "properties": {
        "id": {
          "$ref": "#/$defs/id"
        },
        "grid": {
          "type": "object",
          "required": [
            "main",
            "alt"
          ],
          "additionalProperties": false,
          "description": "This Sheet's snap grids. Holding Alt while drawing, moving or resizing uses the alt grid. Markup snaps to half the grid.",
          "properties": {
            "main": {
              "$ref": "#/$defs/nm"
            },
            "alt": {
              "$ref": "#/$defs/nm"
            }
          }
        },
        "origin": {
          "$ref": "#/$defs/point",
          "description": "This Sheet's grid origin: the grid, rulers and coordinates measure from it."
        },
        "name": {
          "type": "string",
          "minLength": 1,
          "description": "Unique in the Project regardless of case, no \"/\"."
        },
        "symbols": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/symbol"
          }
        },
        "wires": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/wire"
          }
        },
        "busses": {
          "type": "array",
          "description": "Bus segments (#64); optional.",
          "items": {
            "$ref": "#/$defs/bus"
          }
        },
        "labels": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/label"
          }
        },
        "noConnects": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/noConnect"
          }
        },
        "drawings": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/drawing"
          },
          "description": "Markup: text notes, lines, rectangles, circles and arcs (#59). Never connects."
        },
        "paper": {
          "type": "object",
          "required": [
            "size",
            "orientation"
          ],
          "additionalProperties": false,
          "properties": {
            "size": {
              "enum": [
                "A4",
                "A3",
                "A2",
                "Letter",
                "Tabloid"
              ]
            },
            "orientation": {
              "enum": [
                "landscape",
                "portrait"
              ]
            }
          }
        }
      }
    },
    "symbol": {
      "type": "object",
      "required": [
        "id",
        "componentId",
        "unit",
        "at",
        "rot",
        "mirror"
      ],
      "additionalProperties": false,
      "description": "One placed Unit of a Component.",
      "properties": {
        "id": {
          "$ref": "#/$defs/id"
        },
        "componentId": {
          "type": "string",
          "description": "Key in components."
        },
        "unit": {
          "type": "integer",
          "minimum": 0,
          "description": "Index into the Part's units."
        },
        "at": {
          "$ref": "#/$defs/point",
          "description": "Origin, on the 50 mil grid."
        },
        "rot": {
          "$ref": "#/$defs/rot90"
        },
        "mirror": {
          "type": "boolean",
          "description": "Left-right flip, applied before rotation."
        },
        "locked": {
          "type": "boolean",
          "description": "A locked part doesn't move, rotate or mirror (absent: unlocked)."
        },
        "fieldPins": {
          "type": "object",
          "description": "Pinned fields (#53): field key -> text centre in the Symbol's own frame.",
          "additionalProperties": {
            "$ref": "#/$defs/point"
          }
        }
      }
    },
    "wire": {
      "type": "object",
      "required": [
        "id",
        "a",
        "b"
      ],
      "additionalProperties": false,
      "properties": {
        "id": {
          "$ref": "#/$defs/id"
        },
        "a": {
          "$ref": "#/$defs/point"
        },
        "b": {
          "$ref": "#/$defs/point"
        }
      }
    },
    "bus": {
      "type": "object",
      "description": "A Bus segment (#64): drawn like a Wire, carrying no connection; Nets cross it by name. Segments that touch are one Bus and share its name.",
      "required": [
        "id",
        "a",
        "b",
        "name"
      ],
      "additionalProperties": false,
      "properties": {
        "id": {
          "$ref": "#/$defs/id"
        },
        "a": {
          "$ref": "#/$defs/point"
        },
        "b": {
          "$ref": "#/$defs/point"
        },
        "name": {
          "type": "string",
          "description": "Its members, Eagle's notation: names and ranges separated by commas, D[0..7] (D0…D7), A,B,~{WR}; Eagle's alias ATBUS:A[0..31] (ATBUS names the Bus) and KiCad's {SIG1 SIG2} are read too. Empty: not named yet."
        }
      }
    },
    "label": {
      "type": "object",
      "required": [
        "id",
        "at",
        "rot",
        "net",
        "scope",
        "style"
      ],
      "additionalProperties": false,
      "properties": {
        "id": {
          "$ref": "#/$defs/id"
        },
        "at": {
          "$ref": "#/$defs/point",
          "description": "Connection point."
        },
        "rot": {
          "$ref": "#/$defs/rot90"
        },
        "net": {
          "type": "string",
          "minLength": 1,
          "description": "Matched regardless of case (ADR-0013); stored as typed."
        },
        "scope": {
          "enum": [
            "local",
            "global"
          ],
          "description": "Power symbols are always global."
        },
        "bus": {
          "type": "boolean",
          "description": "A Bus label (#64): sits on a Bus and shows its name (net); it names no Net."
        },
        "style": {
          "enum": [
            "label",
            "power",
            "gnd"
          ]
        },
        "shape": {
          "enum": [
            "text",
            "flag"
          ],
          "description": "How a Net or Global label looks (#81): the name written on the wire, or a pointed flag. Absent: by scope (local text, global flag). Scope alone decides what it joins."
        },
        "size": {
          "$ref": "#/$defs/nm",
          "description": "Text height. Absent: 1.27 mm."
        },
        "showRefs": {
          "type": "boolean",
          "description": "A Global label's own choice to show sheet references (#76). Absent: the Schematic's showSheetRefs."
        }
      }
    },
    "noConnect": {
      "type": "object",
      "required": [
        "id",
        "at"
      ],
      "additionalProperties": false,
      "properties": {
        "id": {
          "$ref": "#/$defs/id"
        },
        "at": {
          "$ref": "#/$defs/point"
        }
      },
      "description": "A no-connect marker on a Pin tip (#11)."
    },
    "lineStyle": {
      "enum": [
        "solid",
        "dashed",
        "dotted"
      ]
    },
    "drawing": {
      "oneOf": [
        {
          "type": "object",
          "required": [
            "id",
            "type",
            "at",
            "text",
            "size",
            "bold",
            "italic",
            "align",
            "rot"
          ],
          "additionalProperties": false,
          "properties": {
            "id": {
              "$ref": "#/$defs/id"
            },
            "type": {
              "const": "text"
            },
            "at": {
              "$ref": "#/$defs/point"
            },
            "text": {
              "type": "string",
              "minLength": 1,
              "description": "May hold ${TITLE}, ${SHEET_NAME}… (drawn filled in)."
            },
            "size": {
              "$ref": "#/$defs/nm"
            },
            "bold": {
              "type": "boolean"
            },
            "italic": {
              "type": "boolean"
            },
            "align": {
              "enum": [
                "left",
                "center",
                "right"
              ]
            },
            "rot": {
              "enum": [
                0,
                90
              ]
            }
          }
        },
        {
          "type": "object",
          "required": [
            "id",
            "type",
            "pts",
            "style",
            "arrowStart",
            "arrowEnd"
          ],
          "additionalProperties": false,
          "properties": {
            "id": {
              "$ref": "#/$defs/id"
            },
            "type": {
              "const": "line"
            },
            "pts": {
              "$ref": "#/$defs/points"
            },
            "style": {
              "$ref": "#/$defs/lineStyle"
            },
            "arrowStart": {
              "type": "boolean"
            },
            "arrowEnd": {
              "type": "boolean"
            }
          }
        },
        {
          "type": "object",
          "required": [
            "id",
            "type",
            "a",
            "b",
            "style",
            "fill"
          ],
          "additionalProperties": false,
          "properties": {
            "id": {
              "$ref": "#/$defs/id"
            },
            "type": {
              "const": "rect"
            },
            "a": {
              "$ref": "#/$defs/point"
            },
            "b": {
              "$ref": "#/$defs/point"
            },
            "style": {
              "$ref": "#/$defs/lineStyle"
            },
            "fill": {
              "enum": [
                "none",
                "tint"
              ]
            }
          }
        },
        {
          "type": "object",
          "required": [
            "id",
            "type",
            "c",
            "r",
            "style",
            "fill"
          ],
          "additionalProperties": false,
          "properties": {
            "id": {
              "$ref": "#/$defs/id"
            },
            "type": {
              "const": "circle"
            },
            "c": {
              "$ref": "#/$defs/point"
            },
            "r": {
              "$ref": "#/$defs/nm"
            },
            "style": {
              "$ref": "#/$defs/lineStyle"
            },
            "fill": {
              "enum": [
                "none",
                "tint"
              ]
            }
          }
        },
        {
          "type": "object",
          "required": [
            "id",
            "type",
            "start",
            "mid",
            "end",
            "style"
          ],
          "additionalProperties": false,
          "properties": {
            "id": {
              "$ref": "#/$defs/id"
            },
            "type": {
              "const": "arc"
            },
            "start": {
              "$ref": "#/$defs/point"
            },
            "mid": {
              "$ref": "#/$defs/point"
            },
            "end": {
              "$ref": "#/$defs/point"
            },
            "style": {
              "$ref": "#/$defs/lineStyle"
            }
          }
        }
      ]
    },
    "board": {
      "type": "object",
      "required": [
        "stack",
        "preset",
        "outline",
        "footprints",
        "tracks",
        "vias",
        "zones",
        "rules",
        "netClasses",
        "grid",
        "origin",
        "annotation"
      ],
      "additionalProperties": false,
      "properties": {
        "stack": {
          "type": "object",
          "required": [
            "copper",
            "thickness"
          ],
          "additionalProperties": false,
          "properties": {
            "copper": {
              "enum": [
                2,
                4
              ]
            },
            "thickness": {
              "$ref": "#/$defs/nm"
            }
          }
        },
        "drawings": {
          "type": "array",
          "description": "Text and graphics on the Board's own layers: silk, fab, courtyard, mask, paste or copper (#66; core/boardDrawings.js). Absent: none.",
          "items": {
            "$ref": "#/$defs/boardDrawing"
          }
        },
        "optimise": {
          "type": "boolean",
          "description": "Track optimisation after copper edits (#104, Eagle's optimizing): false turns it off; absent means on."
        },
        "textFont": {
          "enum": [
            "stroke",
            "vector"
          ],
          "description": "The metrics of board text, on screen and in the silk Gerbers (Board setup): ElectroCAD's stroke font, size = capital height (absent: the default), or the vector font, size = full height as Eagle's (#79; Eagle imports use it)."
        },
        "preset": {
          "type": "string",
          "description": "The Fab preset the rules came from, for reference (core/presets.js ids, e.g. jlcpcb-2; #24)."
        },
        "fab": {
          "type": "object",
          "description": "Fab output settings, filled by a Fab preset and editable (#24; used by the Fab output, #26).",
          "additionalProperties": false,
          "properties": {
            "naming": {
              "enum": [
                "protel",
                "kicad"
              ],
              "description": "Gerber file names: Protel extensions (.GTL, .GBL…) or descriptive names (-F_Cu.gbr…)."
            },
            "drillUnits": {
              "enum": [
                "mm",
                "inch"
              ]
            }
          }
        },
        "grid": {
          "type": "object",
          "required": [
            "main",
            "alt"
          ],
          "additionalProperties": false,
          "description": "The snap grids (#15). Holding Alt while drawing, moving or resizing uses the alt grid.",
          "properties": {
            "main": {
              "$ref": "#/$defs/nm"
            },
            "alt": {
              "$ref": "#/$defs/nm"
            }
          }
        },
        "origin": {
          "$ref": "#/$defs/point",
          "description": "The grid origin: the grid lines, rulers and coordinates are measured from it."
        },
        "annotation": {
          "type": "object",
          "required": [
            "components",
            "nets"
          ],
          "additionalProperties": false,
          "description": "What the Board was last told by Forward annotation (#16). The Board draws References, Values and Pad nets from here, and the next annotation lists the differences.",
          "properties": {
            "components": {
              "type": "object",
              "additionalProperties": {
                "type": "object",
                "required": [
                  "ref",
                  "value"
                ],
                "additionalProperties": false,
                "properties": {
                  "ref": {
                    "type": "string"
                  },
                  "value": {
                    "type": "string"
                  }
                }
              },
              "description": "By Component id."
            },
            "nets": {
              "type": "object",
              "additionalProperties": {
                "type": "array",
                "items": {
                  "type": "string",
                  "description": "componentId:padNumber"
                }
              },
              "description": "Net name -> the Pads on it."
            }
          }
        },
        "outline": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/shape"
          },
          "description": "Edge.Cuts shapes: lines and arcs forming closed loops (#15)."
        },
        "footprints": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/boardFootprint"
          }
        },
        "tracks": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/track"
          }
        },
        "vias": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/via"
          }
        },
        "zones": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/zone"
          }
        },
        "rules": {
          "type": "object",
          "required": [
            "clearance",
            "trackWidth",
            "viaDrill",
            "viaDiameter",
            "minHole",
            "annularRing",
            "edgeClearance"
          ],
          "additionalProperties": false,
          "properties": {
            "clearance": {
              "$ref": "#/$defs/nm"
            },
            "trackWidth": {
              "$ref": "#/$defs/nm"
            },
            "viaDrill": {
              "$ref": "#/$defs/nm"
            },
            "viaDiameter": {
              "$ref": "#/$defs/nm"
            },
            "minHole": {
              "$ref": "#/$defs/nm"
            },
            "annularRing": {
              "$ref": "#/$defs/nm"
            },
            "edgeClearance": {
              "$ref": "#/$defs/nm"
            },
            "pairs": {
              "type": "object",
              "description": "Clearance between different nets per pair of object kinds (#68): track (and zone fills, copper drawings), pad (through-hole or SMD), via. A pair set here replaces the Default class's clearance for those two kinds; an explicit Net class can still ask for more. Unset pairs use the classes' clearances.",
              "additionalProperties": false,
              "properties": {
                "track-track": {
                  "$ref": "#/$defs/nm"
                },
                "track-pad": {
                  "$ref": "#/$defs/nm"
                },
                "track-via": {
                  "$ref": "#/$defs/nm"
                },
                "pad-pad": {
                  "$ref": "#/$defs/nm"
                },
                "pad-via": {
                  "$ref": "#/$defs/nm"
                },
                "via-via": {
                  "$ref": "#/$defs/nm"
                }
              }
            }
          }
        },
        "drcApprovals": {
          "type": "array",
          "description": "DRC problems approved as fine (#69). Each matches a DRC result by key: its rule, items and their current geometry and net, so moving or re-netting one of the items lapses it.",
          "items": {
            "type": "object",
            "required": [
              "key",
              "rule",
              "items"
            ],
            "additionalProperties": false,
            "properties": {
              "key": {
                "type": "string"
              },
              "rule": {
                "type": "string"
              },
              "items": {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              "note": {
                "type": "string"
              },
              "at": {
                "$ref": "#/$defs/point"
              }
            }
          }
        },
        "netClasses": {
          "type": "object",
          "description": "Net classes by name (#24).",
          "additionalProperties": {
            "$ref": "#/$defs/netClass"
          }
        }
      }
    },
    "fieldStyle": {
      "type": "object",
      "required": [
        "id",
        "name",
        "arrangement",
        "show",
        "text",
        "valueFormat",
        "placement"
      ],
      "additionalProperties": false,
      "properties": {
        "id": {
          "$ref": "#/$defs/id"
        },
        "name": {
          "type": "string"
        },
        "builtin": {
          "type": "boolean",
          "description": "A copy of one of the app's built-in styles."
        },
        "arrangement": {
          "enum": [
            "stacked",
            "one-line"
          ]
        },
        "show": {
          "type": "object",
          "required": [
            "reference",
            "value",
            "footprint",
            "mpn",
            "hideValueIfPartName"
          ],
          "additionalProperties": false,
          "properties": {
            "reference": {
              "type": "boolean"
            },
            "value": {
              "type": "boolean"
            },
            "footprint": {
              "type": "boolean"
            },
            "mpn": {
              "type": "boolean"
            },
            "hideValueIfPartName": {
              "type": "boolean"
            }
          }
        },
        "text": {
          "type": "object",
          "required": [
            "size",
            "bold",
            "italic",
            "gap"
          ],
          "additionalProperties": false,
          "properties": {
            "size": {
              "$ref": "#/$defs/nm"
            },
            "bold": {
              "type": "boolean"
            },
            "italic": {
              "type": "boolean"
            },
            "gap": {
              "$ref": "#/$defs/nm"
            }
          }
        },
        "valueFormat": {
          "enum": [
            "as-typed",
            "rkm",
            "si"
          ]
        },
        "placement": {
          "type": "object",
          "required": [
            "horizontal",
            "vertical"
          ],
          "additionalProperties": false,
          "properties": {
            "horizontal": {
              "type": "array",
              "minItems": 1,
              "items": {
                "enum": [
                  "split",
                  "above",
                  "below",
                  "right",
                  "left"
                ]
              }
            },
            "vertical": {
              "type": "array",
              "minItems": 1,
              "items": {
                "enum": [
                  "split",
                  "above",
                  "below",
                  "right",
                  "left"
                ]
              }
            }
          }
        }
      }
    },
    "projectFootprint": {
      "type": "object",
      "required": [
        "library",
        "footprint"
      ],
      "additionalProperties": false,
      "properties": {
        "library": {
          "type": "string",
          "description": "Where it came from, e.g. builtin-mini or a user Library name."
        },
        "footprint": {
          "$ref": "#/$defs/footprint"
        }
      }
    },
    "copperLayer": {
      "enum": [
        "F.Cu",
        "In1.Cu",
        "In2.Cu",
        "B.Cu"
      ]
    },
    "netName": {
      "type": "string",
      "minLength": 1,
      "description": "A Net by name (ADR-0015), matched regardless of case (ADR-0013)."
    },
    "boardFootprint": {
      "type": "object",
      "required": [
        "id",
        "at",
        "rot",
        "side",
        "locked"
      ],
      "additionalProperties": false,
      "description": "Where a Component sits on the Board. Its Footprint comes from the Component (ADR-0008), not copied here. A board-only Footprint (#74: a mounting hole, fiducial, logo…) has no componentId but its own ref and fpKey.",
      "properties": {
        "id": {
          "$ref": "#/$defs/id"
        },
        "componentId": {
          "type": "string"
        },
        "ref": {
          "type": "string",
          "minLength": 1,
          "description": "Board-only (#74): its Reference designator, unique in the Project."
        },
        "value": {
          "type": "string",
          "description": "Board-only (#74): its value."
        },
        "fpKey": {
          "type": "string",
          "description": "Board-only (#74): its footprint, a key in footprints."
        },
        "padNets": {
          "type": "object",
          "additionalProperties": {
            "type": "string"
          },
          "description": "Board-only (#74): the Net of each pad, by pad number."
        },
        "bom": {
          "type": "boolean",
          "description": "Board-only (#74): listed in the BOM (absent: not)."
        },
        "at": {
          "$ref": "#/$defs/point"
        },
        "rot": {
          "type": "number",
          "minimum": 0,
          "description": "Degrees counter-clockwise, 0 to less than 360, rounded to 0.01 (ADR-0015)."
        },
        "side": {
          "enum": [
            "F",
            "B"
          ]
        },
        "locked": {
          "type": "boolean"
        },
        "texts": {
          "type": "object",
          "description": "This placement's own Reference / Value text (#65), in the Footprint's frame; absent: where the Footprint draws them.",
          "additionalProperties": false,
          "properties": {
            "ref": {
              "$ref": "#/$defs/fieldText"
            },
            "value": {
              "$ref": "#/$defs/fieldText"
            }
          }
        }
      }
    },
    "fieldText": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "at": {
          "$ref": "#/$defs/point",
          "description": "The text's centre, Footprint coordinates."
        },
        "rot": {
          "type": "number",
          "description": "Degrees anticlockwise, relative to the Footprint."
        },
        "size": {
          "$ref": "#/$defs/nm",
          "description": "Text height."
        },
        "layer": {
          "type": "string",
          "description": "As on a front-side Footprint (F.SilkS, F.Fab…); a back-side one draws it on B.*."
        },
        "hidden": {
          "type": "boolean"
        }
      }
    },
    "track": {
      "type": "object",
      "required": [
        "id",
        "a",
        "b",
        "width",
        "layer",
        "net"
      ],
      "additionalProperties": false,
      "properties": {
        "locked": {
          "type": "boolean",
          "description": "Push-and-shove (#29) never moves it."
        },
        "id": {
          "$ref": "#/$defs/id"
        },
        "a": {
          "$ref": "#/$defs/point"
        },
        "b": {
          "$ref": "#/$defs/point"
        },
        "mid": {
          "$ref": "#/$defs/point",
          "description": "A point on the arc between a and b: an arc Track (#93). Absent: straight."
        },
        "width": {
          "$ref": "#/$defs/nm"
        },
        "layer": {
          "$ref": "#/$defs/copperLayer"
        },
        "net": {
          "$ref": "#/$defs/netName"
        }
      }
    },
    "via": {
      "type": "object",
      "required": [
        "id",
        "at",
        "drill",
        "diameter",
        "from",
        "to",
        "net"
      ],
      "additionalProperties": false,
      "properties": {
        "locked": {
          "type": "boolean",
          "description": "Push-and-shove (#29) never moves it."
        },
        "id": {
          "$ref": "#/$defs/id"
        },
        "at": {
          "$ref": "#/$defs/point"
        },
        "drill": {
          "$ref": "#/$defs/nm"
        },
        "diameter": {
          "$ref": "#/$defs/nm"
        },
        "from": {
          "const": "F.Cu",
          "description": "v1 has through vias only."
        },
        "to": {
          "const": "B.Cu"
        },
        "net": {
          "$ref": "#/$defs/netName"
        },
        "tented": {
          "type": "boolean",
          "description": "Covered by solder mask (the default). false: the mask is opened round the via, as for a test point."
        }
      }
    },
    "zone": {
      "type": "object",
      "required": [
        "id",
        "layer",
        "net",
        "outline",
        "priority",
        "clearance",
        "thermal"
      ],
      "additionalProperties": false,
      "description": "The fill is not stored: it is recomputed from the outline and rules (ADR-0015).",
      "properties": {
        "id": {
          "$ref": "#/$defs/id"
        },
        "layer": {
          "$ref": "#/$defs/copperLayer"
        },
        "net": {
          "$ref": "#/$defs/netName"
        },
        "outline": {
          "type": "array",
          "minItems": 3,
          "items": {
            "$ref": "#/$defs/point"
          }
        },
        "priority": {
          "type": "integer",
          "minimum": 0
        },
        "clearance": {
          "$ref": "#/$defs/nm"
        },
        "connect": {
          "enum": [
            "thermal",
            "solid"
          ],
          "description": "How same-Net pads join the fill: thermal reliefs (gap and spokes) or solid. Thermal when absent."
        },
        "minWidth": {
          "$ref": "#/$defs/nm",
          "description": "The narrowest copper the fill keeps (#82): parts narrower are taken away, as a pen this wide fills it (Eagle's polygon width). Absent or 0: no minimum."
        },
        "keepIslands": {
          "type": "boolean",
          "description": "Keep fill pieces that touch none of the Zone's own Net's copper (Eagle's orphans=\"yes\"). Default false: they are removed."
        },
        "thermal": {
          "type": "object",
          "required": [
            "gap",
            "spoke"
          ],
          "additionalProperties": false,
          "properties": {
            "gap": {
              "$ref": "#/$defs/nm"
            },
            "spoke": {
              "$ref": "#/$defs/nm"
            }
          }
        }
      }
    },
    "netClass": {
      "type": "object",
      "required": [
        "trackWidth",
        "clearance",
        "viaDrill",
        "viaDiameter",
        "nets"
      ],
      "additionalProperties": false,
      "properties": {
        "trackWidth": {
          "$ref": "#/$defs/nm"
        },
        "clearance": {
          "$ref": "#/$defs/nm"
        },
        "viaDrill": {
          "$ref": "#/$defs/nm"
        },
        "viaDiameter": {
          "$ref": "#/$defs/nm"
        },
        "nets": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/netName"
          }
        }
      }
    },
    "partSymbol": {
      "type": "object",
      "required": [
        "name",
        "graphics",
        "pins"
      ],
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "description": "Its name in the Library (e.g. Resistor, OPAMP)."
        },
        "hidePinNumbers": {
          "type": "boolean"
        },
        "hidePinNames": {
          "type": "boolean"
        },
        "pinNameSize": {
          "$ref": "#/$defs/nm",
          "description": "Pin name text height. Default: 0.8 of the field text height (about 1 mm)."
        },
        "pinNumberSize": {
          "$ref": "#/$defs/nm",
          "description": "Pin number text height. Default: 0.8 of the field text height (about 1 mm), whatever pinNameSize is."
        },
        "pinNameOffset": {
          "$ref": "#/$defs/nm",
          "description": "Gap between a pin's inner end and its name. Default 0.6 mm."
        },
        "graphics": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/shape"
          }
        },
        "pins": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/pin"
          }
        }
      }
    },
    "variant": {
      "type": "object",
      "required": [
        "id",
        "name",
        "footprint",
        "connect"
      ],
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "description": "Unique in the Part; Components choose a variant by it."
        },
        "name": {
          "type": "string",
          "description": "Shown in the picker (e.g. SOIC-8, 0805)."
        },
        "footprint": {
          "type": "string",
          "minLength": 1,
          "description": "A key in the Project's footprints (in a Library: an id in its footprints)."
        },
        "connect": {
          "type": "array",
          "description": "Which Pads each Pin goes to. A Pin may have several Pads; a Pad has at most one Pin. Pins not listed have no Pad.",
          "items": {
            "type": "object",
            "required": [
              "unit",
              "pin",
              "pads"
            ],
            "additionalProperties": false,
            "properties": {
              "unit": {
                "type": "string",
                "description": "The Unit's name."
              },
              "pin": {
                "type": "string",
                "description": "The Pin's name in the Unit's Symbol."
              },
              "pads": {
                "type": "array",
                "minItems": 1,
                "items": {
                  "type": "string"
                },
                "description": "Pad numbers."
              }
            }
          }
        }
      }
    },
    "projectSymbol": {
      "type": "object",
      "required": [
        "library",
        "symbol"
      ],
      "additionalProperties": false,
      "properties": {
        "library": {
          "type": "string",
          "description": "Where it came from, e.g. builtin or a user Library id."
        },
        "symbol": {
          "$ref": "#/$defs/partSymbol"
        }
      }
    }
  }
};
