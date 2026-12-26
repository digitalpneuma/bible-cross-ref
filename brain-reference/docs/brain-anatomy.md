---
name: Brain anatomy scope and verification
description: Scope boundaries and visual-verification lessons for the brain model.
---

During brain-anatomy refinements, preserve nodes, links, search, filters, cards, and colors unless the user explicitly requests otherwise.

**Why:** The user has repeatedly requested anatomy-only changes and identified visible regressions despite earlier successful builds.

**How to apply:** Separate shell dimensions from reflection-node layout. Do not move nodes as a side effect of changing the brain envelope or accessory anatomy.

Use the user's actual WebGL screenshots as the visual reference. A successful SVG fallback screenshot does not verify the 3D brain's anatomy.

**Why:** Earlier visual tuning passed fallback-preview checks while the user's WebGL screenshots still showed a flat egg shape and detached anatomy.

**How to apply:** Distinguish compile/runtime checks, numerical geometry checks, and actual visual verification. Use deterministic top/side/front camera views for comparisons; do not claim a shape looks correct based only on the fallback or a successful render.

Use the user-supplied licensed brain mesh as the anatomical source, not generated hemispheres or accessory anatomy. Preserve its folds through texture-driven surface points.

**Why:** After repeated unsuccessful procedural anatomy revisions, the user explicitly requested replacing that approach with their real brain model.

**How to apply:** Sample the actual model for the shell and entry anchors; do not reintroduce invented ellipsoids, stems, or brain outlines as substitutes.

Dot selection must not move the camera. Orbit and free zoom are manual navigation; a dot click only selects, highlights, and opens its panel with connected dreams.

**Why:** After repeated unwanted zoom changes, the user explicitly removed click-to-focus entirely and required selection to be independent of animation.

**How to apply:** Do not reintroduce focus animations, selection-triggered camera commands, or custom zoom restrictions. Preserve the chosen view on resize. Verify actual panel and connected-dream updates under pointer jitter, not just a simplified selection callback.
