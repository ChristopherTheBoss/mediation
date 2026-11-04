# Development tooling issues

Editor problems, desired workflows, workarounds, and external reports. Keep these separate from the application's [issue tracker](issues.md).

## T001 — CSS variable values and color editing in VS Code

- **Recorded:** 2026-11-02
- **Status:** Partially resolved; investigate color-preview support.
- **Desired behavior:** Inspect what a reference such as `var(--random-var)` resolves to, then use color-editing controls to mix or adjust a derived hover-state color by hand.
- **Navigation resolved:** Right-click the variable reference and select **Go to Definition**. The user confirmed this works.
- **Remaining question:** Can the resolved color be previewed and used in the color picker while editing a derived color, without unintentionally changing the shared variable's definition?

## T002 — Preview the result of CSS color-mix() in VS Code

- **Recorded:** 2026-11-02
- **Status:** Needs investigation.
- **Desired behavior:** Show a color swatch and inspectable resulting color for `color-mix(...)`, including expressions whose inputs use CSS variables, to make manual color tuning easier.
- **Investigate:** Existing built-in support or relevant settings, behavior with literal colors versus variable references, and any matching VS Code reports or feature requests.

## T003 — Preserve the last user-edited color as the conversion source

- **Recorded:** 2026-11-03
- **Status:** Reported; investigate precision and round-trip behavior in VS Code.
- **Observation:** The user reports lossy conversions between color representations in VS Code's color picker.
- **Desired behavior:** Calculate every representation—hex, RGB, HSL, Lab/LCH, OKLab/OKLCH—from the last representation that received an actual user edit, including shading with the picker. Switching the displayed format must not make the rounded conversion the new source.
- **Precision:** Retain the source's precision internally; round for display or serialization without feeding that rounding back into subsequent format switches. An actual edit establishes a new source. Preserve out-of-gamut values where the format permits them and distinguish any clipping or gamut mapping required by a destination format.
- **Example:** Edit OKLCH, then cycle through hex and HSL and return to OKLCH. Without another edit, the original OKLCH values should remain intact.

## T004 — Cycle color formats backward with right-click

- **Recorded:** 2026-11-03
- **Status:** Feature idea; investigate existing support.
- **Desired behavior:** In the VS Code color picker, right-clicking the color-format label should cycle backward through the same modes that a normal click cycles forward through. Format changes should preserve the conversion source described in T003.

## T005 — Standardized color-science API for JavaScript

- **Recorded:** 2026-11-03
- **Status:** Proposal; investigate existing APIs and standards work.
- **Motivation:** The user would like JavaScript to provide built-in color-science tools for reliable color editing, rather than each editor or application implementing its own conversions.
- **Approach:** A JavaScript color-science library could provide and refine the API first, with inclusion in a standard as the longer-term goal. Whether it belongs in ECMAScript or the web platform remains open.
- **Desired capabilities:** Explicit color spaces, accurate conversions between common representations, high-precision values, and explicit gamut mapping and clipping. Support the last-user-edited-source workflow in T003 without cumulative conversion drift.
- **Scope:** A language/platform tooling idea; no upstream report has been filed.
