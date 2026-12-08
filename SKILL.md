---
name: pro-admin-ui
description: Use whenever building or changing any screen of the CMMS admin console (React + Vite + TypeScript). Defines the visual system, layout patterns, copywriting and UX rules so every page looks professional and an admin with no training can use every feature. Read before writing any UI code.
---

# pro-admin-ui

Design system and UX rules for an industrial maintenance (CMMS) admin console.
The audience is plant and operations admins: busy, not technical, working at a desk on a
laptop, sometimes on a tablet. They want to finish setup quickly and trust what they see.

## Files in this skill

- `tokens.css`: colours, type, spacing, radius, elevation, motion, base styles
- `components.css`: ready-made classes for shell, tables, forms, badges, dialogs, drawers, wizards, meters

Copy both into `src/styles/`. Import them once in `main.tsx` (`tokens.css` first). Do not
add Tailwind or a component library. Use **Radix UI primitives** (Dialog, DropdownMenu,
Tabs, Tooltip, Switch, Popover) for accessibility and apply the classes from
`components.css`. Icons: `lucide-react`, 16 px in buttons, 18 px in navigation.
Fonts: `@fontsource/ibm-plex-sans` (400, 500, 600) and `@fontsource/ibm-plex-mono` (400).
If a style you need is missing, add it to `components.css` using the existing tokens.
Never hard-code colours, sizes or radii in components.

## Design intent

Calm, precise, industrial. A steel-grey canvas, white working surfaces, a dark ink sidebar,
and one brand colour (coolant teal) reserved for actions and focus. The only other colours
carry **meaning**: red = Emergency, amber = Work order request, indigo = Inspection alert,
green = success. Never use them for decoration. The memorable element of the product is the
3D machine viewer, so keep everything around it quiet.

Deliberate choices (keep them):
- Tables and ruled sections for content. Do **not** wrap everything in identical rounded cards.
- Borders for structure, shadows only on things that float (menus, dialogs, drawers).
- Radius grows with element size: 4 px controls, 6 px panels, 10 px overlays.
- IBM Plex Mono is used **only** for machine identifiers (`component_id`, tags, codes), shown in `.id-chip`.
- Sentence case everywhere. No all-caps labels, no eyebrow text above headings, no gradient washes, no emoji.
- No fade-and-slide animation on page load. Motion only answers an action (dialog opens, drawer slides in, toast appears).

## App shell

```
┌──────────┬─────────────────────────────────────────────┐
│ Sidebar  │ Topbar: breadcrumb · quick find · user menu │
│ (ink)    ├─────────────────────────────────────────────┤
│          │ Page header: title, one-line help, actions  │
│ Setup    │ Content (max 1280 px)                       │
│ guide    │                                             │
└──────────┴─────────────────────────────────────────────┘
```

Sidebar order follows the order an admin sets things up:
Home · Plan and users · Plants · Asset types · Assets · Rules · Activity log.
Group labels: "Setup" and "Operations". The active item uses `aria-current="page"`.
Collapses to icons at 1024 px and below. The user menu shows name, role and Sign out.

## Page recipe (every page follows it)

1. **Breadcrumb** (only on detail pages).
2. **Page header**: title (h1), one plain sentence saying what the page is for, primary action at the right.
3. **Toolbar** (lists): search, filters, result count. The primary action is **not** repeated here.
4. **Content**: table or form, using the components in `components.css`.
5. **All five states are designed**: loading (skeleton, not a spinner), empty, error, partial, success.

### Empty states are invitations
Say what this page holds and give the one next action.
"No plants yet. Add your first plant so you can place machines in it." + [Add plant].
Never "No data".

### Errors tell people how to fix it
"We couldn't save this rule. The temperature limit must be between 0 and 150 °C."
Never "Something went wrong". Never apologise. Keep what the user typed.

## Forms

- Labels above inputs, always visible (never placeholder-only). Optional fields say "optional"; required is the default.
- Hint text under the label when the field is not obvious (example values, units).
- Validate on blur and on submit. Show the error under the field and move focus to the first invalid field on submit.
- Primary button says what it does: "Add plant", "Save rule", "Create asset". Never "Submit" or "OK".
- Buttons order: Cancel (secondary) left of the primary, right-aligned.
- Disable the primary button only while saving (show `aria-busy`). Do not disable it for invalid forms; explain the errors instead.
- Unsaved changes: warn before closing a dialog or leaving a page with edits.
- Short forms (up to 6 fields) go in a **dialog**. Long or multi-step tasks (create asset, create type, build rule) get a **full page or wizard** with a stepper.

## Tables and lists

- Every list has: search, the filters that matter, sortable columns where useful, and a row action menu (⋯) with Edit, Duplicate (if meaningful), Deactivate/Delete.
- The first column is the name in `table__primary`, with a `table__secondary` line for the code or tag.
- Status uses `.badge` with text, never colour alone.
- Clicking a row opens its detail. Whole row is clickable only when a detail page exists.
- Pagination: 20 rows per page, with "Showing 1–20 of 64".
- Prefer **deactivate** over delete for users, plants and assets. Delete is allowed only when nothing depends on the item, and the confirm dialog says exactly what will happen: "Delete rule 'Pump overheating'? This cannot be undone."
- After a destructive action that can be reversed, show a toast with **Undo** instead of a confirm dialog.

## Guidance built into the interface

- **Setup guide** on Home: the four setup steps in order (Plan and users → Asset types → Assets → Rules). Each shows done, current or to-do, and one button.
- **Contextual help**: a short sentence under page titles and next to unusual fields. Use Tooltips for definitions, not for essential information.
- **Plain-language summaries** wherever the user builds logic (rule builder shows a live sentence).
- **Smart defaults**: preselect the only choice, prefill from context (clicking "Add rule" on a machine's page preselects that machine).
- **Locked things explain themselves**: a disabled control always has a visible reason ("The component ID is fixed so manuals and rules stay linked").
- **Quota limits are friendly and actionable**: "Your Starter plan includes 5 users. Deactivate a user or switch plan to add more." with a link.

## The 3D viewer in the admin

- Lives in `.viewer`, minimum 420 px tall. Controls (explode slider, Reset view) sit in `.viewer__controls`.
- A parts panel beside it (`.split`) lists components with show, isolate and a click-to-select. Selecting in the list or in 3D highlights both.
- Selecting a part opens its details: label, `id-chip` with a copy button, attached documents, rules bound to it, and "Add rule for this part".
- Show a skeleton while the model loads and a clear message if WebGL is unavailable.
- Hover: pointer cursor and a soft highlight. Do not leave a selected part highlighted when it is deselected.

## Copywriting rules

- Sentence case. Plain verbs. Active voice. Name things the way an operator would.
- One name per concept, everywhere: **Asset type** (not template or model), **Asset** (a real machine), **Part** (a component of a machine; `component_id` is only shown as an ID chip), **Rule**, **Plant**.
- Rule responses are always called: **Emergency**, **Work order request**, **Inspection alert**.
- The action keeps its name through the flow: button "Save rule" → toast "Rule saved".
- Numbers carry units ("82 °C", "4 hours", "2.5 mm/s").
- Dates: "7 Dec 2026, 1:10 pm". Relative times ("5 minutes ago") only with the exact time in a tooltip.

## Accessibility and quality floor (non-negotiable)

- Colour contrast at least 4.5:1 for text. Meaning is never colour-only.
- Every control is reachable and operable by keyboard; focus is always visible; dialogs trap focus and return it on close; `Esc` closes overlays.
- Hit targets at least 36 px high (44 px for primary form actions on touch).
- Use real elements (`button`, `a`, `table`, `label`). Icon-only buttons have `aria-label`.
- Respect `prefers-reduced-motion` (already handled in `tokens.css`).
- Works from 1024 px up with full features; usable at 768 px; login pages work at 390 px.

## Self-review before saying a screen is done

Open it in the browser and check each item:
1. Can a first-time admin tell what this page is for and what to do next within five seconds?
2. Are loading, empty and error states real and well written?
3. Can I complete the main task using only the keyboard?
4. Is there any decoration that carries no information? Remove it.
5. Is anything named differently from the same thing elsewhere?
6. Any hard-coded colour, size or radius? Replace it with a token.
7. No console errors or warnings. Screenshot at 1440×900 and 1024×768.
