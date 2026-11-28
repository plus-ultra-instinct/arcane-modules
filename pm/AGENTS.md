# pm: project milestones

This Project tracks its milestones in the `pm` module's `milestones` collection.
People see them on the Milestones board and the Timeline; both update live when
you write.

## Before you start related work

Read the current milestones first:

```
module_read {module: "pm", collection: "milestones"}
```

Filter with `where`, for example `{status: "active"}`, or read one with `id`.
Every document comes back with its `id`, its `version` and its `data`.

## As work lands

Update the milestone the work belongs to:

```
module_write {module: "pm", collection: "milestones", id: "<id>",
              data: {title, status, due, owner, env_id?}, version: <current version>}
```

- `data` replaces the whole document, so send every field, not only the one
  you change.
- Pass the document's current `version`. A stale version is refused with 409:
  read it again and retry with the new version.
- `version: 0` creates a new milestone. Pick an id matching
  `^[A-Za-z0-9_-]{1,128}$`, for example `m-<short-slug>`. A 409 on create means
  the id is taken.
- Move a milestone to `active` when work on it starts and to `done` when it has
  landed. Use `blocked` when it cannot move, and say why in the conversation.

## Fields

| field | type | rule |
|---|---|---|
| `title` | string | required, 1 to 200 characters |
| `status` | string | required: `planned`, `active`, `done` or `blocked` |
| `due` | string | required, a date `YYYY-MM-DD` |
| `owner` | string | required, who is accountable (a name) |
| `env_id` | string | optional, the Environment the work runs in |

No other field is accepted.

## Do not

- Do not delete a milestone unless the user asks for it.
- Do not create a milestone for every small task: a milestone is a deliverable
  people plan around.
