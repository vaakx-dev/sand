---
name: sand-kit
description: 'Use sand real buttons, rows, menus, and icons in HTML mockups. Triggers: "sand-kit", "mockup", "sand screen", "ui prototype".'
---

A quick mockup of sand draws with sand's own kit, so its buttons, rows, spacing and type are the real ones. Never restyle sand by hand in CSS.

Include the kit script in the body, then build the page with it:

```html
<body>
<script src="{{script}}"></script>
<script>
  const { kit, mount } = sandKit
  mount(
    document.body,
    kit.pageSection(
      { title: 'Accounts', action: kit.secondaryAction({ size: 'sm' }, 'Add') },
      kit.listRow({ surface: 'group', title: 'Claude', meta: 'Signed in', onClick: () => {} }),
    ),
  )
</script>
</body>
```

- `kit` holds every component sand's screens draw with. `{{kit}}` lists them, and the files it imports give their props.
- `{{example}}` builds a gallery with sample props. Start from it.
- Use `sandKit.React.createElement` for ordinary HTML. Lay components out with the utility classes sand's screens use, like `flex flex-col gap-3`.
- Take a screen's structure, copy and classes from the code that draws it, under `{{plugins}}`.
- Colours follow the reader's theme. Add no stylesheet and no theme variables of your own.
