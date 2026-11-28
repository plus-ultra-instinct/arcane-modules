# whiteboard: shared drawing board

People draw on this Project's whiteboard; each finished stroke is kept in the
`whiteboard` module's `strokes` collection.

You may read strokes to see what is on the board:

```
module_read {module: "whiteboard", collection: "strokes", limit: 100}
```

Each document holds `points` (a list of `[x, y]` on a 1600 by 1000 board),
`color` (`#rrggbb`) and `width` (1 to 64).

Do not write, change or delete strokes: the board is the people's.
