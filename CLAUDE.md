# Studio

A local control panel for the Homebrew dev stack (Apache, MariaDB, PHP, Node.js, Redis), and
the apps and servers of each project. See the README.

- `backend/` is the server. `main.js` answers the page and the api; the rest is in folders
  by what it covers, a file per part:
  - `core/`: `system.js` with the paths and helpers the others share, `paths.js` with the
    stack's paths and their defaults (for the plugin too), `command.js`, which splits a
    server's command line (for the plugin too), `config.js`, `settings.js` (the Settings
    page: the browser, the editor and the version ranges), `versions.js` (the config's
    version ranges), and `jobs.js`, which runs the npm and pecl installs the page follows
    as they go.
  - `stack/`: `services.js`, `brew.js` (the stack's updates from Homebrew), `apache.js`,
    PHP's `php.js` (settings and overrides), `ini.js` (asking PHP, the ini files) and
    `pecl.js` (extensions), `node.js` and `logs.js`.
  - `apps/`: the projects' apps and their icons.
  - `database/`: `databases.js` (databases and users), `mariadb.js` (MariaDB's options), and
    a database's own page: `client.js` (the mariadb client every query goes through),
    `schema.js`, `rows.js`, `structure.js`, `tables.js`, `sql.js`, `exports.js`, `imports.js`.
- `desktop/` is the whole page: `index.html`, its stylesheets in `styles/`, icons in `icons/`,
  fonts in `fonts/`, and its script in
  `src/`: `main.js`, the one module `index.html` loads, which imports the rest, adds the
  listeners and draws the page; `core/` (state, helpers, routes, the editor and the
  selects, clicks); `pages/` (a file per page, with `settings.js`, the settings panels PHP
  and MariaDB share, and `preferences.js`, the Settings page); and `database/` (a
  database's own page, a file per part). The stylesheets are loaded in order, and the
  cascade depends on it.
- `swiftbar.10s.js` is the SwiftBar menu plugin, which SwiftBar runs through a link in
  `~/Documents/SwiftBar/`. It is the entry; its parts are in `swiftbar/`, which node finds
  through the link.
- `mac/Studio.swift` is `~/Applications/Studio.app`: a small native window around the page,
  with its own Dock icon, as in the user's Repo app. It starts the server when it is down,
  opens the pages of `studio://` links, which the menu's entries use when the app is there,
  sends other sites to the plugin's `open-url`, and saves downloads in ~/Downloads.
  `setup.sh` builds it with swiftc, and again when the source is newer than the app.
- `setup.sh` sets up a Mac for Studio. It is bash, not node, as node may not be installed
  yet: a wizard with a banner, a spinner for each step and questions answered with the
  arrows. It asks before each part that changes the Mac, and skips what is already there.
- `config/` holds the config and its example.
- `checks/` holds the checks: `code.js` for the rules below and the types, `api.sh` for the
  api's answers, and `versions.sh`, which makes sure `setup.sh` and `versions.js` read the
  config's ranges of versions the same way.

## Commits

- Only commit when the user says to. Finishing a change is not a request to commit
  it; leave it uncommitted and say it is ready. The same for pushing.
- End every commit message with `Co-Authored-By: Claude <noreply@anthropic.com>` — just
  "Claude", never a model name or version.
- Subjects are imperative and plain, as in the other repos: "Add the…", "Fix the…",
  "Ignore the…".
- Subjects are short, about 50 characters and never over 72, as GitHub cuts longer ones.
  One change per subject, no "and…": the rest goes in the body.
- Split work into several commits by what changed, when it makes sense.

## Code

- No dependencies: Node's own `http` on the server, plain JavaScript in the page. Do
  not add packages or a build step.
- Match the surrounding code: 4-space indents, double quotes, the colons of object
  literals aligned, `const` first. Files read top down — entry, then what it calls,
  then helpers — under `// ---- section ---` dividers.
- Everything is an ES module, the page's scripts and the server's alike (`package.json`
  only says so; it lists no packages). Imports are not aligned, and give the path with
  its `.js`: `import fs from "node:fs";`, `import * as php from "./stack/php.js";`. A
  module only reads what it imports: one that changes another's variable calls its
  setter, as `setState(...)`. A module run only for what it does when loaded is imported
  bare: `import "./core/picker.js";`. A typedef from another file comes in with
  `/** @import { Name } from "./file.js" */`.
- Lines are at most 100 characters, comments too.
- A file that grows long (over about 900 lines) is split by what its parts cover, into
  the folder it belongs in. Backend modules never import each other in a circle.
- Comments say why, not what, in full sentences: a `/** */` above each function, and
  a block comment above any rule or step that would otherwise be "tidied away".
- Each function's `/** */` is JSDoc, as in the user's other projects: the description, then one
  `@param {type} name` per parameter (`{type=}` when optional) and always a
  `@returns {type}`, `{void}` included. Real types, never `{object}`: write the shape,
  with no space before its colons: `{{ db: string, table: string }}`.
- Function bodies read as steps, with a blank line between them: after the opening
  declarations, around a multi-line `if` or loop, before a final `return`. Never split
  an aligned run, or a comment from its code.
- Never a ternary inside a ternary: use `if / else`, or a small named function.
- An `await` stands on its own: `const apps = await readApps();`, then use the result.
  Not `(await readApps()).apps`, nor an `await` behind `&&`, `||` or `? :`.
- Three blank lines between a file's parts: after the top constants, after the
  typedefs (kept together there, one blank line apart), and before the `export { … }` at
  the end, which follows `// The public API`. The imports come first, under the file's
  header comment, with three blank lines after them.
- Keep names plain and one word where possible, like the user's other projects
  (Framework, Runner, Diff, JSON).

## How it works — keep these

- It listens on `127.0.0.1:9900` only, answers only a Host of `localhost:9900` or
  `127.0.0.1:9900`, and every action is a POST with the `X-Studio: 1` header.
- Services start with `brew services run`, never `start` or `restart`: those install a
  LaunchAgent, which brings a service back at login even after a stop. Redis is the
  exception, started with `start`, as in the SwiftBar plugin. Only the Settings' At login
  starts anything at login: Studio's own LaunchAgent, `com.studio.login`, which runs
  `Studio.app --login` (so macOS names it Studio), which runs Apache and MariaDB with `run`.
- The apps come from the SwiftBar plugin (`swiftbar.10s.js json`), so Studio and the
  menu always list the same ones.
- Nothing particular to the user's machine goes in the code: projects, servers, the
  stack's paths, the browser, the editor and the like belong in `config/config.json`,
  which git ignores, with `config/config.example.json` showing the shape with made-up
  values. This repo is public: never commit `config.json` or copy its values anywhere
  else.
- Both scripts start with `#!/usr/bin/env node`; SwiftBar finds node through a link in
  `/usr/local/bin`. Never put an absolute path to node in them. Starting and stopping go
  through the plugin's own actions: the menu's `start-app`, `start-extra`, `start-extras`,
  `stop-proc`, `stop-procs` and `restart`, and Studio's `start` and `replace`, with `-quiet`
  ones for a project's start all, which open no pages. A start never takes a port from what
  holds it without asking: the menu asks in a dialog, Studio in its page.
- Never check sites by requesting them: the requests fill the Apache log with noise
  (folder listings log AH01630, some apps log PHP warnings). Apache sites are listed,
  never checked.
- Changes to `httpd.conf` keep a backup and are checked with `apachectl configtest`,
  and undone when it fails. Apache reloads with `apachectl -k graceful`.
- Logs are cleared by truncating in place, so the services keep writing to them.

## Design

- Colors are Tokyo Night: the Night palette in dark mode, the Day palette in light
  mode, with Tokyo Night Light's darker text. Every change must work in both.
- Titles, the logo's name and section headings use Noto Serif (bundled in
  `desktop/fonts/`, never loaded from Google). Everything else is the system sans.
- The logo follows the Framework one (a dark tile, a fine border, a bold serif
  letter), in Studio's violet.
- Tinted backgrounds mix their color into a solid base (`var(--field)`, `var(--panel)`),
  not into `transparent`, unless it sits on the log's dark field — over the panel it
  turns to mud.
- Radii scale with the element: 18px panels, 14px cards, 10–12px controls.

## Working on it

- The plugin's file name must stay `swiftbar.10s.js`: SwiftBar reads the redraw interval
  from it, and the plugin refreshes itself by that name (`refreshplugin?name=swiftbar`).
  After changing it, `open -g "swiftbar://refreshplugin?name=swiftbar"` redraws the menu.
- Restart the server by its port, not its name:
  `kill $(lsof -t -iTCP:9900 -sTCP:LISTEN); backend/main.js &`
- Before a change is done, `checks/code.js` must say "All good": every function's JSDoc,
  no nested ternary, no buried await, no line over 100, no type error. It uses VS Code's
  TypeScript, or the one `TYPESCRIPT` points to.
- A change to the backend runs `checks/api.sh` before and after, with Studio restarted in
  between, and the two outputs are compared: it acts on a throwaway `studio_probe`
  database only, and drops it.
- A change to how ranges of versions are read, in `setup.sh` or `versions.js`, must leave
  `checks/versions.sh` saying "All good". Change both, as the setup runs before node can.
- Check changes in a headless Chrome by measuring (the page's `state`, element sizes)
  rather than by screenshots where a number will do.
- Ask before anything that starts many apps at once, clears a log, or otherwise
  changes the user's running stack beyond what was asked.
