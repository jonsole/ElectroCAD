# 3D models belong to Footprints: generated where we can, imported otherwise

Components get 3D models for the Board's 3D preview (#40) and for designing enclosures. A model shows the package (an SOIC body, a 5 mm LED), and the package is what a Footprint describes. So the model is a property of the **Footprint**, as in KiCad, not of the Part. Swapping a Component's Footprint (ADR-0008) swaps its model too.

A Footprint gets an optional `model`, with one of three sources and a placement:

- **Generated:** `{ source: 'generated', generator, params }`, e.g. `soic` with `{ n: 8 }`. The model is rebuilt from the same numbers as the Footprint, so it never goes stale and costs nothing to store. Every built-in Footprint has one: chip parts with end caps, SOIC/DIP/SOT bodies with leads, QFP and QFN, pin headers and connectors, axial and radial parts, round LEDs, TO-92/TO-220, crystals and switches (#113). No third-party models are bundled, as with Footprints (#12).
- **Imported mesh:** `{ source: 'mesh', parts: [{ name, color, clear?, data }] }`. `data` is the part's triangles as little-endian Float32 in base64, in millimetres in the model's frame (X right, Y up, Z up from the board's top). The mesh is kept **in the Footprint**, so it travels with it like everything else in it: copied into a Project with its Footprint, saved in a Library with it. There is no separate `models` table to keep in step. A mesh is the only part of a Footprint that can be large, so import refuses more than 30 MB and warns from 5 MB. A part per colour keeps what the file showed: the body black, the leads tin. A mesh can come from:
  - **DabbleCAD:** a `.dabble` design directly, or its 3MF, GLB or STL export. A design is rebuilt from its boxes, cylinders and meshes, in union and bundle groups. A design that needs DabbleCAD's own geometry engine (holes, intersections, edited faces, text, other shapes) is refused, with a message to export it as 3MF and import that.
  - **Other tools:** 3MF, GLB (uncompressed, data inside the file) or STL.
  - **Manufacturers and KiCad:** STEP and VRML (`.wrl`), later. STEP would be read by a WebAssembly CAD kernel loaded only when a STEP file is imported. It would be tessellated to a mesh on import, so the rest of the app only ever deals with meshes.
- **Shapes (#110):** `{ source: 'shapes', shapes }` is built in the Footprint editor from simple shapes: boxes, cylinders, extruded outlines and leads that end on their pads. It covers what no generator does, and is stored as its few numbers, not as a mesh. A generated model can be turned into shapes to customise it.
- **Generator parameters are editable (#110):** a generated model's `params` start from the Footprint's numbers and can be changed in the Footprint editor's 3D view; the mesh is rebuilt from them.
- **Placement:** `{ offset: [x, y, z] (nm), rotate: [x, y, z] (degrees), scale }` relative to the Footprint origin, set in the Footprint editor's 3D view (#19) for imported meshes, and fixed for generated ones.

A Footprint with no model shows a box sized from its courtyard, at a default height (#40).

**Going the other way:** **Export to DabbleCAD** writes a `.dabble` design, with shapes DabbleCAD can edit, not a frozen mesh:
- **From a Footprint:** generated and shapes models become DabbleCAD boxes and cylinders (leads and extrusions become meshes). The board and pads go in a locked group marked as reference (`electrocad: 'reference'`), so a part can be designed on its pads. Importing the design back leaves the reference group out, so the model comes back where it was.
- **From the Board:** the board with its holes, bottom face on the workplane, and each part as a group named by its Reference, for designing an enclosure round it.

STEP export for other CAD tools is not planned.

## Considered Options

- **Model on the Part:** rejected. One Part has several Footprints (0402 to 1206), and each needs a different body.
- **Store references to model files on disk (KiCad):** rejected. Projects must be self-contained (ADR-0004); a Project opened elsewhere would lose its models.
- **Keep STEP as STEP:** rejected. Every viewer would then need the CAD kernel. A mesh is all the preview and DabbleCAD need.
- **Bundle KiCad's model library:** rejected for the same reason as its Footprints: size and licence. Generated models cover the built-in parts.
- **A shared `models` table (meshes stored once, referenced by key):** dropped when import was built. Each mesh belongs to one Footprint, so a table only added a second thing to copy, save and clean up with it.
