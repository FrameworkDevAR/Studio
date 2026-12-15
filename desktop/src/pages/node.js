// The Node.js page: Homebrew's node, with npm and corepack, and the global packages.

import { api, refresh } from "../core/api.js";
import { ask, esc, icon, markColumnEnds, packageRow, setLabel, toast } from "../core/helpers.js";
import { state, updating } from "../core/state.js";
import { renderPhp } from "./php.js";
import { renderUpdates, setUpdateJob } from "./updates.js";



/**
 * A global package of npm's, as the server gives it: its version, the newest
 * when that is newer, its size, and whether it is a link to a folder.
 * @typedef {{ name: string, version: string, latest?: string, size?: number,
 *     linked?: boolean }} NodePackage
 */

/**
 * A job of the server's, each time it is asked about: where it stands, what it
 * says at the end, and where each of its items stands.
 * @typedef {{ state: string, message: string,
 *     items: { state: string, error: string }[] }} StudioJob
 */



/**
 * The page: node's version and tools, or what is wrong with it, then the
 * global packages that hold the filter's text, the linked ones first.
 * @returns {void}
 */
function renderNode() {
    const { node } = state;
    document.getElementById("node-version").textContent = node.version;

    const tools = [
        node.npm && `npm ${esc(node.npm)}`,
        node.corepack && `corepack ${esc(node.corepack)}`,
    ].filter(Boolean);
    document.getElementById("node-text").innerHTML = [
        `From Homebrew${tools.length ? `, with ${tools.join(" and ")}` : ""}.`,
        node.root ? `Globals in <code title="${esc(node.root)}">${
            esc(node.root.split("/").slice(-2).join("/"))}</code>.` : "",
    ].join(" ");

    const problem = document.getElementById("node-problem");
    problem.hidden = !node.broken && Boolean(node.version);
    problem.innerHTML = node.broken
        ? `Node.js does not start: ${esc(node.broken)}. Run <code>brew upgrade node</code>, or
            <code>brew reinstall node</code> if it is already the newest.`
        : "Node.js is not installed. Run <code>brew install node</code>.";

    document.getElementById("node-packages").hidden = !problem.hidden;
    const behind = node.globals.filter((pkg) => pkg.latest).length;
    document.getElementById("node-count").textContent = String(node.globals.length);
    let outdated;
    if (!node.checked) {
        outdated = "Checking for updates…";
    } else if (behind) {
        outdated = `<b>${behind} outdated</b>
           <button data-npm-update-all>${icon("up")}${isUpdating("npm")
               ? "Updating…" : "Update packages"}</button>`;
    } else {
        outdated = "All up to date";
    }
    document.getElementById("node-outdated").innerHTML = outdated;

    // The filter keeps the packages whose name holds what is typed.
    const filter = /** @type {HTMLInputElement} */ (document.getElementById("node-filter"))
        .value.trim().toLowerCase();
    const shown  = node.globals.filter((pkg) => pkg.name.toLowerCase().includes(filter));
    // The linked packages first, apart, since they are the user's own.
    const lists  = [ shown.filter((pkg) => pkg.linked), shown.filter((pkg) => !pkg.linked) ];

    document.getElementById("node-globals").innerHTML = !shown.length
        ? `<div class="pkg-none">No packages match “${esc(filter)}”.</div>`
        : lists.filter((list) => list.length).map((list) => `
        <div class="pkg-list">${list.map((pkg) => packageRow({
            name    : pkg.name,
            // A linked package is a folder of the user's, with no page on npm.
            url     : pkg.linked ? "" : `https://www.npmjs.com/package/${pkg.name}`,
            tag     : pkg.linked ? "linked" : "",
            size    : pkg.size,
            version : pkg.version,
            latest  : pkg.latest,
            actions : packageButtons(pkg),
        })).join("")}</div>
    `).join("");
    markColumnEnds(document.getElementById("node-globals"));

    // The dialog's buttons follow what is installed, once npm is done.
    if (/** @type {HTMLDialogElement} */ (document.getElementById("npm-dialog")).open) {
        renderNpmList();
    }
}

/**
 * A row's buttons: update when there is a newer version, and remove, which
 * shows on hover. npm has no remove, since it is what removes the others.
 * @param {NodePackage} pkg
 * @returns {string}
 */
function packageButtons(pkg) {
    const removing = updating.has(`remove:${pkg.name}`);

    let remove;
    if (pkg.name === "npm") {
        remove = "";
    } else {
        remove = `
            <button class="icon-btn remove ${removing ? "busy" : ""}"
                title="${pkg.linked ? "Remove the link" : "Uninstall"}"
                aria-label="Uninstall ${esc(pkg.name)}" data-npm-uninstall="${esc(pkg.name)}"
                ${removing ? "disabled" : ""}>
                <svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19
                    6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
            </button>
        `;
    }

    return (pkg.latest ? updateButton(pkg.name) : "") + remove;
}

/**
 * The button that updates one package, busy while any update of it runs.
 * @param {string} name
 * @returns {string}
 */
function updateButton(name) {
    const busy = updating.has(name);
    return `
        <button class="icon-btn update ${busy ? "busy" : ""}" title="Update to the newest"
            aria-label="Update ${esc(name)}" data-npm-update="${esc(name)}"
            ${busy ? "disabled" : ""}>
            <svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
        </button>
    `;
}

// ---------------------------------------------------------------- install ---

let npmSearchTimer = null;
let npmFound       = [];
let npmAsked       = "";

/**
 * The install dialog, as npm's site: a search, then what it finds.
 * @returns {void}
 */
function openNpmDialog() {
    const dialog = /** @type {HTMLDialogElement} */ (document.getElementById("npm-dialog"));
    const field  = /** @type {HTMLInputElement} */ (dialog.querySelector("input"));
    dialog.showModal();
    field.select();
    renderNpmList();
}

/**
 * Searches npm as the field changes, a moment after the typing stops. Text
 * with a version, as eslint@9, is not searched: it is shown as itself, ready
 * to install, since its name is already known.
 * @param {boolean=} now
 * @returns {void}
 */
function searchNpm(now = false) {
    const text = /** @type {HTMLInputElement} */ (document.querySelector("#npm-search input"))
        .value.trim();
    clearTimeout(npmSearchTimer);

    if (text.length < 2 || /.@/.test(text)) {
        npmAsked = text;
        npmFound = [];
        renderNpmList();
        return;
    }

    npmSearchTimer = setTimeout(async () => {
        npmAsked = text;
        renderNpmList(true);

        try {
            const list = await api(`/api/npm-search?q=${encodeURIComponent(text)}`);

            // An older answer that comes in late is dropped.
            if (npmAsked === text) {
                npmFound = list;
                renderNpmList();
            }
        } catch (error) {
            if (npmAsked === text) {
                npmFound = [];
                renderNpmList(false, error.message);
            }
        }
    }, now ? 0 : 250);
}

/**
 * The results, laid out as npm's search shows them.
 * @param {boolean=} loading
 * @param {string=} failed
 * @returns {void}
 */
function renderNpmList(loading = false, failed = "") {
    const box       = document.getElementById("npm-list");
    const installed = new Map(state.node.globals.map((pkg) => [ pkg.name, pkg ]));

    if (/.@/.test(npmAsked)) {
        box.innerHTML = `
            <div class="npm-item">
                <div class="npm-item-body">
                    <span class="npm-name">${esc(npmAsked)}</span>
                    <p>Installs this version, or the one this tag points to.</p>
                </div>
                ${npmActions(npmAsked)}
            </div>
        `;
        return;
    }

    if (failed || loading || !npmFound.length) {
        let text;
        if (failed) {
            text = failed;
        } else if (loading) {
            text = "Searching…";
        } else if (npmAsked.length >= 2) {
            text = `No packages match “${esc(npmAsked)}”.`;
        } else {
            text = "Search the npm registry for a package to install globally.";
        }

        box.innerHTML = `<div class="npm-empty">${text}</div>`;
        return;
    }

    box.innerHTML = npmFound.map((pkg) => `
        <div class="npm-item">
            <div class="npm-item-body">
                <a class="npm-name" href="https://www.npmjs.com/package/${esc(pkg.name)}"
                    target="_blank" rel="noopener">${esc(pkg.name)}</a>
                ${pkg.description ? `<p>${esc(pkg.description)}</p>` : ""}
                ${pkg.keywords.length
                    ? `<div class="npm-keywords">${pkg.keywords
                        .map((word) => `<span>${esc(word)}</span>`).join("")}</div>`
                    : ""}
                <div class="npm-meta">
                    ${[
                        pkg.publisher ? `<b>${esc(pkg.publisher)}</b>` : "",
                        `published ${esc(pkg.version)}${pkg.date ? ` · ${ago(pkg.date)}` : ""}`,
                        pkg.license ? esc(pkg.license) : "",
                        `${downloads(pkg.weekly)} weekly downloads`,
                    ].filter(Boolean).join(`<i class="sep">·</i>`)}
                </div>
            </div>
            ${npmActions(pkg.name, pkg.version, installed.get(pkg.name))}
        </div>
    `).join("");
}

/**
 * What a result offers. One not installed has Install. One installed says
 * which version is here, and the newest beside it when that is newer, with
 * Update for it and Uninstall. A linked package of the same name is the
 * user's own folder, not this one, so it is only named as such.
 * @param {string} spec
 * @param {string=} latest
 * @param {NodePackage=} mine
 * @returns {string}
 */
function npmActions(spec, latest = "", mine = null) {
    if (updating.has(`install:${spec}`)) {
        return `<div class="npm-actions"><button class="npm-install"
            disabled>${icon("download")}Installing…</button></div>`;
    }

    if (!mine) {
        return `<div class="npm-actions"><button class="npm-install"
            data-npm-install="${esc(spec)}">${icon("download")}Install</button></div>`;
    }

    if (mine.linked) {
        return `<div class="npm-actions"><span class="npm-here">A linked folder of yours
            has this name</span></div>`;
    }

    const version  = mine.version.replace(/\+.*/, "");
    const newer    = latest && isNewer(latest, version);
    const busy     = updating.has(spec);
    const removing = updating.has(`remove:${spec}`);

    let update = "";
    if (newer) {
        update = `<button class="small" data-npm-update="${esc(spec)}"
            ${busy ? "disabled" : ""}>${icon("up")}${busy ? "Updating…" : "Update"}</button>`;
    }

    let uninstall;
    if (spec === "npm") {
        uninstall = "";
    } else {
        uninstall = `<button class="small danger"
            data-npm-uninstall="${esc(spec)}" ${removing ? "disabled" : ""}>${
                icon("trash")}${removing ? "Removing…" : "Uninstall"}</button>`;
    }

    return `
        <div class="npm-actions">
            <span class="npm-here">Installed <b>${esc(version)}</b>${newer
                ? `<span class="pkg-latest">→ ${esc(latest)}</span>`
                : ` · newest`}</span>
            <span class="npm-buttons">
                ${update}
                ${uninstall}
            </span>
        </div>
    `;
}

/**
 * Whether one version is past another, number by number.
 * @param {string} version
 * @param {string} than
 * @returns {boolean}
 */
function isNewer(version, than) {
    const [ a, b ] = [ version, than ].map((one) => one.split(/[.-]/).slice(0, 3)
        .map((part) => parseInt(part, 10) || 0));

    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) {
            return a[i] > b[i];
        }
    }

    return false;
}

/**
 * How long ago a date was, in the largest unit that fits, as npm says it.
 * @param {string} date
 * @returns {string}
 */
function ago(date) {
    const days = (Date.now() - Date.parse(date)) / 86_400_000;
    const say  = (count, unit) => `${count} ${unit}${count === 1 ? "" : "s"} ago`;

    if (days < 1) {
        return "today";
    }
    if (days < 30) {
        return say(Math.floor(days), "day");
    }
    if (days < 365) {
        return say(Math.floor(days / 30), "month");
    }
    return say(Math.floor(days / 365), "year");
}

/**
 * A count of downloads, short as npm writes it: 1.2M, 340K.
 * @param {number} count
 * @returns {string}
 */
function downloads(count) {
    if (count >= 1e6) {
        return `${(count / 1e6).toFixed(count >= 1e7 ? 0 : 1)}M`;
    }
    if (count >= 1e3) {
        return `${Math.round(count / 1e3)}K`;
    }
    return String(count);
}

/**
 * Installs a package from the dialog, which stays open for the next one.
 * @param {string} spec
 * @returns {Promise<void>}
 */
async function installNpm(spec) {
    if (updating.has(`install:${spec}`)) {
        return;
    }

    updating.add(`install:${spec}`);
    renderNpmList();

    try {
        await followJob({ action : "npm-install", name : spec });
    } finally {
        updating.delete(`install:${spec}`);
        renderNpmList();
    }
}

/**
 * Uninstalls a package, after asking, since its commands go with it.
 * @param {string} name
 * @returns {Promise<void>}
 */
async function uninstallPackage(name) {
    const pkg = state.node.globals.find((one) => one.name === name);
    const sure = await ask(pkg?.linked
        ? {
            title  : `Remove the link to ${name}?`,
            text   : "Its folder stays as it is.",
            ok     : "Remove",
            danger : true,
        }
        : {
            title  : `Uninstall ${name}?`,
            text   : "Its commands go with it.",
            ok     : "Uninstall",
            danger : true,
        });
    if (!sure) {
        return;
    }

    updating.add(`remove:${name}`);
    renderNode();

    try {
        await followJob({ action : "npm-uninstall", name });
    } finally {
        updating.delete(`remove:${name}`);
        renderNode();
    }
}

/**
 * The service a package's update restarts when it runs, by the package, with its name, as the
 * server's: PHP is Apache's module, so Apache.
 */
const RESTARTS = {
    httpd   : [ "httpd", "Apache" ],
    php     : [ "httpd", "Apache" ],
    mariadb : [ "mariadb", "MariaDB" ],
    redis   : [ "redis", "Redis" ],
};

/**
 * What can be updated in the update dialog: npm's global packages, the extensions pecl
 * installed, or the stack's own packages from Homebrew. Each says what it calls one, the action
 * that updates some, what of it is installed, which page to redraw, the tool that does it, and
 * what it does besides. The busy keys of the extensions and of Homebrew's are apart, since a
 * package can share a name.
 */
const UPDATE_KINDS = {
    npm : {
        noun   : "package",
        action : "npm-update",
        tool   : "npm",
        also   : "",
        warn   : "",
        key    : (name) => name,
        list   : () => state.node.globals,
        render : () => renderNode(),
    },
    pecl : {
        noun   : "extension",
        action : "pecl-update",
        tool   : "pecl",
        also   : ", building each from its source",
        warn   : "",
        key    : (name) => `pecl:${name}`,
        list   : () => state.php.extensions.filter((ext) => ext.pecl)
            .map((ext) => ({ ...ext, name : ext.name.toLowerCase() })),
        render : () => renderPhp(),
    },
    brew : {
        noun   : "package",
        action : "brew-update",
        tool   : "brew",
        also   : ", then restarts the running services they change",
        warn   : " Running services restart on their new version, Apache for PHP's too.",
        key    : (name) => `brew:${name}`,
        list   : () => state.updates.packages,
        render : () => renderUpdates(),
    },
    move : {
        noun   : "package",
        action : "brew-move",
        tool   : "brew",
        also   : ", then restarts the running services it changes",
        warn   : "",
        key    : (name) => `brew:${name}`,
        list   : () => state.updates.held,
        render : () => renderUpdates(),
    },
};

/**
 * One package or extension, or a count of them: "1 package", "3 extensions".
 * @param {number} count
 * @param {string} noun
 * @returns {string}
 */
function countOf(count, noun) {
    return `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * Asks before updating outdated packages, in a dialog listing each with the
 * version it goes to, and which of them are major versions, to pick from.
 * @param {"npm" | "pecl" | "brew"=} kind
 * @param {string[]=} picked the ones ticked from the start, as one whose update was clicked
 * @returns {Promise<void>}
 */
async function confirmUpdateAll(kind = "npm", picked = []) {
    const { noun, warn } = UPDATE_KINDS[kind];
    const outdated = UPDATE_KINDS[kind].list().filter((pkg) => pkg.latest);
    const majors   = outdated.filter((pkg) => isMajor(pkg.version, pkg.latest)).length;
    const waiting  = ask({
        title : `Update ${noun}s`,
        text  : `${countOf(outdated.length, noun)} ${outdated.length === 1
            ? "has a newer version" : "have newer versions"}${majors
            ? `, ${majors} of them major` : ""}. Pick the ones to update.${warn}`,
        body  : `
            <label class="pkg pick all">
                <input type="checkbox" data-pick-all>
                <span class="pkg-name"><span class="pkg-text">Select all</span></span>
            </label>
            ${outdated.map((pkg) => `
                <label class="pkg pick">
                    <input type="checkbox" value="${esc(pkg.name)}"${picked.includes(pkg.name)
                        ? " checked" : ""}>
                    <span class="pkg-name"><span class="pkg-text">${esc(pkg.label
                        || pkg.name)}</span>${isMajor(
                        pkg.version, pkg.latest) ? `<span class="tag red">major</span>` : ""}</span>
                    <span class="pkg-version">${esc(pkg.version.replace(/\+.*/, ""))}<span
                        class="pkg-latest">→ ${esc(pkg.latest)}</span></span>
                </label>
            `).join("")}
        `,
        note  : majors ? `<span class="tag red">major</span> may change how the ${noun} works` : "",
        ok     : "Update",
        closeX : true,
        stay   : true,
    });

    // The button says how many are picked, and waits for at least one.
    const box    = document.getElementById("ask-body");
    const all    = /** @type {HTMLInputElement} */ (box.querySelector("[data-pick-all]"));
    const picks  = /** @type {HTMLInputElement[]} */ ([ ...box.querySelectorAll("input[value]") ]);
    const button = /** @type {HTMLButtonElement} */ (document.getElementById("ask-ok"));
    const sync   = () => {
        const count       = picks.filter((pick) => pick.checked).length;
        all.checked       = count === picks.length;
        all.indeterminate = count > 0 && count < picks.length;
        button.disabled   = !count;
        setLabel(button, count ? `Update ${countOf(count, noun)}` : "Update");
    };

    box.onchange = (event) => {
        if (event.target === all) {
            picks.forEach((pick) => { pick.checked = all.checked; });
        }
        sync();
    };
    sync();

    const sure  = await waiting;
    const names = sure
        ? picks.filter((pick) => pick.checked).map((pick) => pick.value) : [];
    box.onchange = null;

    // The same dialog, still open, turns into the update's progress.
    if (names.length) {
        updatePackages(names, kind);
    }
}

/**
 * Asks before updating a package of the stack the config's range holds, as PHP to a new minor
 * version, which changes its range in the config to take it; the dialog then follows it. It
 * says in a line why the config changes, then shows each step with its before and after, in
 * plain versions: the ranges' ~ is the config's own notation.
 * @param {string} name
 * @returns {Promise<void>}
 */
async function confirmMove(name) {
    const pkg = state.updates.held.find((one) => one.name === name);
    if (!pkg) {
        return;
    }

    const from  = plainRange(pkg.range);
    const to    = plainRange(pkg.next);
    const steps = [
        stepOf("Change the config", from, to),
        stepOf(`Update ${pkg.label}`, pkg.version.replace(/_\d+$/, ""), pkg.latest),
        ...(name === "php" ? phpMoveSteps(to) : []),
    ];

    // Only a running service is restarted, as the server does.
    const service = RESTARTS[name];
    if (service && state.services[service[0]]?.running) {
        steps.push(stepOf(`Restart ${service[1]}`));
    }

    const sure = await ask({
        title  : `Update ${pkg.label} to ${pkg.latest}`,
        text   : `Your config keeps ${pkg.label} on ${from}. This moves it to ${to}.`,
        body   : steps.map((step, index) => step.replace("<i></i>", `<i>${index + 1}</i>`))
            .join(""),
        ok     : `Update to ${pkg.latest}`,
        closeX : true,
        stay   : true,
    });

    if (sure) {
        updatePackages([ name ], "move");
    }
}

/**
 * A range of the config as a version to read: ~13.0 is 13.0.
 * @param {string} range
 * @returns {string}
 */
function plainRange(range) {
    return range.replace(/^[~^]/, "");
}

/**
 * A step of a move, as a row: its number, filled in after, what it does, and what it changes
 * from and to, or a note, when it has any.
 * @param {string} label
 * @param {string=} from
 * @param {string=} to a note in place of the versions, without from
 * @returns {string}
 */
function stepOf(label, from = "", to = "") {
    let after = "";
    if (from) {
        after = `${esc(from)}<span class="pkg-latest">→ ${esc(to)}</span>`;
    } else if (to) {
        after = esc(to);
    }

    return `
        <div class="pkg move-step"><i></i><span class="pkg-name">${esc(label)}</span><span
            class="pkg-version">${after}</span></div>`;
}

/**
 * What else moving PHP to a new minor version does, as steps: its settings move to the new
 * version's folder, and its pecl extensions, built for the old one, are built again.
 * @param {string} version the new one, as 8.6
 * @returns {string[]}
 */
function phpMoveSteps(version) {
    const names = [ ...state.php.extensions, ...state.php.missing ]
        .filter((ext) => ext.pecl).map((ext) => ext.name);
    const steps = [ stepOf(`Copy PHP's settings to ${version}`) ];

    if (names.length) {
        const list = names.length > 1
            ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`
            : names[0];
        steps.push(stepOf(`Rebuild ${list}`, "", "about a minute each"));
    }
    return steps;
}

/**
 * Whether going from one version to another is a major change: the first
 * number changes, or the second while the first is 0, as semver counts it.
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function isMajor(from, to) {
    const [ a, b ] = [ from, to ].map((version) => version.split(/[.+-]/).map(Number));
    return a[0] !== b[0] || (a[0] === 0 && a[1] !== b[1]);
}

/**
 * Updates some packages, one after the other, showing each in the update
 * dialog as it goes: waiting, a loader while npm works on it, then a tick or
 * what went wrong. Closing the dialog leaves the update going, and the busy
 * Update button opens it again.
 * @param {string[]} names
 * @param {"npm" | "pecl" | "brew" | "move"=} kind
 * @returns {Promise<void>}
 */
async function updatePackages(names, kind = "npm") {
    const { noun, action, key, list, render } = UPDATE_KINDS[kind];
    const byName = Object.fromEntries(list().map((pkg) => [ pkg.name, pkg ]));

    updateJob = {
        kind,
        noun,
        state : "waiting",
        items : names.map((name) => ({
            name,
            label : byName[name]?.label || name,
            from  : byName[name]?.version || "",
            to    : byName[name]?.latest || "",
            state : "waiting",
            error : "",
        })),
    };

    // An update of the stack shows on the Overview's line too, in place of its updates.
    const stack = kind === "brew" || kind === "move";
    if (stack) {
        setUpdateJob(updateJob);
    }

    names.forEach((name) => updating.add(key(name)));
    showUpdateProgress();
    render();

    try {
        await followJob({ action, name : names }, (job) => {
            job.items.forEach((item, index) => Object.assign(updateJob.items[index], {
                state : item.state,
                error : item.error,
            }));
            updateJob.state = job.state;
            renderUpdateProgress();
            if (stack) {
                renderUpdates();
            }
        });
    } finally {
        names.forEach((name) => updating.delete(key(name)));
        render();
    }
}

// -------------------------------------------------------------------- jobs ---

// The last update, which the update dialog shows while it runs and after.
let updateJob = null;

/**
 * Whether an update of npm's packages, pecl's extensions or the stack's own is running.
 * @param {"npm" | "pecl" | "brew" | "move"} kind
 * @returns {boolean}
 */
function isUpdating(kind) {
    return Boolean(updateJob && updateJob.kind === kind
        && (updateJob.state === "waiting" || updateJob.state === "running"));
}

/**
 * Asks npm or pecl for some work, then follows it to the end: the server answers at
 * once with a job, which is asked about every moment, each answer handed to
 * onChange. At the end it says how it went and redraws the page.
 * @param {{ action: string, name: string | string[] }} body
 * @param {(job: StudioJob) => void=} onChange
 * @returns {Promise<void>}
 */
async function followJob(body, onChange = null) {
    let started;
    try {
        started = await api("/api/action", body);
    } catch (error) {
        toast(error.message, true);
        if (updateJob && onChange) {
            updateJob.state = "failed";
            renderUpdateProgress();
        }
        return;
    }

    for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 600));

        let job;
        try {
            job = await api(`/api/job?id=${started.job}`);
        } catch {
            continue;
        }

        onChange?.(job);
        if (job.state === "done" || job.state === "failed") {
            toast(job.message, job.state === "failed");
            await refresh();
            return;
        }
    }
}

/**
 * Shows the update in the update dialog, opening it again if it was closed.
 * @returns {void}
 */
function showUpdateProgress() {
    const dialog = /** @type {HTMLDialogElement} */ (document.getElementById("ask"));
    dialog.dataset.mode = "progress";
    if (!dialog.open) {
        dialog.showModal();
    }
    renderUpdateProgress();
}

/**
 * Each package of the update, with its versions and where it stands.
 * @returns {void}
 */
function renderUpdateProgress() {
    const dialog = /** @type {HTMLDialogElement} */ (document.getElementById("ask"));
    if (!updateJob || dialog.dataset.mode !== "progress") {
        return;
    }

    const items   = updateJob.items;
    const done    = items.filter((item) => item.state === "done").length;
    const failed  = items.filter((item) => item.state === "failed").length;
    const running = updateJob.state === "waiting" || updateJob.state === "running";

    let title;
    if (running) {
        title = `Updating ${items.length === 1
            ? items[0].label : countOf(items.length, updateJob.noun)}`;
    } else if (failed) {
        title = "Update finished with errors";
    } else {
        title = "Update finished";
    }
    document.getElementById("ask-title").textContent = title;

    // The description says what the update does; how far it got is below.
    document.getElementById("ask-text").textContent =
        `Updates ${items.length === 1 ? `this ${updateJob.noun}` : `these ${countOf(
            items.length, updateJob.noun)}`} to the newest version, one at a time${
            UPDATE_KINDS[updateJob.kind].also}.`;

    // The rows and the bar change in place once drawn: drawing them again
    // every moment would restart the loader's turn and the bar's slide.
    const body = document.getElementById("ask-body");
    body.hidden = false;
    const rows  = /** @type {HTMLElement[]} */ ([ ...body.querySelectorAll(".step") ]);

    if (rows.length !== items.length
        || rows.some((row, index) => row.dataset.name !== items[index].name)) {
        body.innerHTML = items.map((item) => `
            <div class="pkg step" data-name="${esc(item.name)}">
                <span class="step-mark"></span>
                <span class="pkg-name"><span class="pkg-text">${esc(item.label)}</span></span>
                <span class="pkg-version">${esc(item.from.replace(/\+.*/, ""))}${item.to
                    ? `<span class="pkg-latest">→ ${esc(item.to)}</span>` : ""}</span>
            </div>
        `).join("");
    }

    /** @type {NodeListOf<HTMLElement>} */ (body.querySelectorAll(".step"))
        .forEach((row, index) => {
        const item = items[index];
        if (!row.classList.contains(item.state)) {
            row.className = `pkg step ${item.state}`;
            // Once updated, the row shows the version it has now.
            if (item.state === "done" && item.to) {
                row.querySelector(".pkg-version").textContent = item.to;
            }
        }
        row.title = item.error;
    });

    // The footer has the progress: a bar and a count, green once it is all
    // done, red when something failed.
    const finished = done + failed;
    const note     = document.getElementById("ask-note");
    if (!note.querySelector(".progress-bar")) {
        note.innerHTML = `<span class="progress-bar"><i></i></span><span
            class="progress-text"></span>`;
    }

    let tone;
    if (running) {
        tone = "";
    } else if (failed) {
        tone = "bad";
    } else {
        tone = "ok";
    }
    note.className = `editor-status progress ${tone}`;
    /** @type {HTMLElement} */ (note.querySelector(".progress-bar i")).style.width =
        `${(finished / items.length) * 100}%`;

    let progress;
    if (running) {
        progress = `${done} of ${items.length} updated · closing this leaves it going`;
    } else {
        let failures = "";
        if (failed) {
            failures = `, ${failed} failed · hover one for ${
                UPDATE_KINDS[updateJob.kind].tool}'s error`;
        }
        progress = `${done} updated${failures}`;
    }
    note.querySelector(".progress-text").textContent = progress;

    /** @type {HTMLElement} */ (dialog.querySelector(".editor-foot")).hidden = false;
    document.getElementById("ask-x").hidden      = false;
    document.getElementById("ask-cancel").hidden = true;
    document.getElementById("ask-ok").hidden     = true;
}



// The public API
export {
    renderNode,
    openNpmDialog,
    searchNpm,
    isNewer,
    ago,
    installNpm,
    uninstallPackage,
    countOf,
    confirmUpdateAll,
    confirmMove,
    updatePackages,
    isUpdating,
    followJob,
    showUpdateProgress,
};
