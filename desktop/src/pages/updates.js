// The stack's updates from Homebrew, which the server checks once an hour and offers as far as
// the config's ranges allow: a line on the Overview listing them with a button to update, and
// each one's new version by its own on its page. Those the ranges hold are on the line too,
// each with a button that moves its range and updates it.

import { esc, icon } from "../core/helpers.js";
import { state } from "../core/state.js";



/** The page each package's update shows on, by its version. */
const PAGES = {
    httpd   : "apache",
    php     : "php",
    node    : "node",
    mariadb : "databases",
    redis   : "services",
};



/**
 * A package of the stack with a newer version, as the server gives it.
 * @typedef {{
 *     name: string, label: string, version: string, latest: string, pinned: boolean,
 * }} StackUpdate
 */

/**
 * An update the config's range holds: the range, and the one that would take it.
 * @typedef {StackUpdate & { range: string, next: string }} HeldUpdate
 */

/**
 * An update as the update dialog follows it: each package with its versions and where it
 * stands, waiting, running, done or failed, and the same for the whole.
 * @typedef {{
 *     kind: string, noun: string, state: string,
 *     items: {
 *         name: string, label: string, from: string, to: string, state: string,
 *         error: string,
 *     }[],
 * }} UpdateJob
 */



// --------------------------------------------------------------- updates ---

// The stack's update the dialog runs, which the line shows while it goes, so that it does not
// still offer what is being updated. The dialog changes it in place as it goes.
/** @type {UpdateJob | null} */
let job = null;

/**
 * Follows an update of the stack on the Overview's line, from the dialog that runs it.
 * @param {UpdateJob} value
 * @returns {void}
 */
function setUpdateJob(value) {
    job = value;
    renderUpdates();
}

/**
 * Draws the updates: the Overview's line, and the new version by each page's own.
 * @returns {void}
 */
function renderUpdates() {
    const packages = /** @type {StackUpdate[]} */ (state.updates.packages);
    const held     = /** @type {HeldUpdate[]} */ (state.updates.held);

    renderLine(packages, held);
    renderChips(packages);
}

/**
 * The Overview's card: how many updates are out, each as a pill with its versions, and the
 * button that updates them, then those the config's ranges hold, each with the button that
 * moves its range; nothing when there are none. It takes the tone of the Updates tab's card:
 * blue with updates, amber with only held ones.
 * @param {StackUpdate[]} packages
 * @param {HeldUpdate[]} held
 * @returns {void}
 */
function renderLine(packages, held) {
    const line = document.getElementById("updates");
    if (job && (job.state === "waiting" || job.state === "running")) {
        renderRunning(line, job);
        return;
    }

    line.hidden = !packages.length && !held.length;
    if (line.hidden) {
        return;
    }

    let title = `${packages.length} updates are out`;
    if (!packages.length) {
        title = held.length === 1 ? "An update is held" : `${held.length} updates are held`;
    } else if (packages.length === 1) {
        title = "An update is out";
    }

    const button = packages.length
        ? `<button class="small" data-brew-update-all>${icon("up")}Update…</button>` : "";
    line.className = `updates ${packages.length ? "tone-blue" : "tone-yellow"}`;
    line.innerHTML = cardOf(packages.length ? "up" : "lock", title, [
        ...packages.map((pkg) => pillOf("", pkg.label, pkg.version, pkg.latest)),
        ...held.map(heldOf),
    ], button);
}

/**
 * The Overview's card while an update of the stack runs: a loader, how many are done, each
 * package as it stands, and the button that opens the dialog again, as closing it leaves it
 * going.
 * @param {HTMLElement} line
 * @param {UpdateJob} running
 * @returns {void}
 */
function renderRunning(line, running) {
    const { items } = running;
    const done      = items.filter((item) => item.state === "done").length;
    const what      = items.length === 1 ? items[0].label : `${items.length} packages`;
    const title     = `Updating ${what}… <small>${done} of ${items.length} done</small>`;

    line.hidden    = false;
    line.className = "updates tone-blue busy";
    line.innerHTML = cardOf("", title, items.map((item) => pillOf(
        item.state, item.label, item.from.replace(/\+.*/, ""), item.to,
    )), "<button class=\"small ghost\" data-brew-update-all>Show progress</button>");
}

/**
 * The card's parts: its badge, a loader when it has no icon, its title over its pills, and
 * its button.
 * @param {string} badge the icon, or "" for the loader
 * @param {string} title HTML, escaped already
 * @param {string[]} pills
 * @param {string} button
 * @returns {string}
 */
function cardOf(badge, title, pills, button) {
    return `
        <span class="upd-badge">${badge ? icon(badge) : "<i class=\"updates-loader\"></i>"}</span>
        <div class="updates-body">
            <b class="updates-title">${title}</b>
            <div class="updates-pills">${pills.join("")}</div>
        </div>
        ${button}`;
}

/**
 * A package as a pill: its name, the version it has and the one it goes to, in the card's
 * tone. In a running update, its state colors it: faint while it waits, green once done, red
 * when it failed.
 * @param {string} state
 * @param {string} label
 * @param {string} from
 * @param {string} to
 * @returns {string}
 */
function pillOf(state, label, from, to) {
    return `
        <span class="updates-pill ${esc(state)}"><b>${esc(label)}</b> <span
            class="muted">${esc(from)} →</span> <span class="updates-new">${esc(to)}</span></span>`;
}

/**
 * An update the config's range holds, as a dashed pill with a lock: its name and versions, the
 * one it has without Homebrew's revision, and an Update button, which moves the range to take
 * it, asking first. The range that holds it is on hover, to keep the pill short.
 * @param {HeldUpdate} pkg
 * @returns {string}
 */
function heldOf(pkg) {
    const from = pkg.version.replace(/_\d+$/, "");
    return `
        <span class="updates-pill held" title="${esc(pkg.label)} ${esc(from)} → ${esc(
            pkg.latest)}, held by its range, ${esc(pkg.range)}">${icon("lock")}<b>${esc(
            pkg.label)}</b> <span class="muted">${esc(from)} →</span> <span
            class="updates-new">${esc(pkg.latest)}</span><button
            class="updates-move" data-brew-move="${esc(pkg.name)}" title="Set its range to ${esc(
                pkg.next)} in the config, and update ${esc(pkg.label)}">Update</button></span>`;
}

/**
 * The new version by the version on the page of Apache, PHP, Node.js and MariaDB, and by the
 * Services title for Redis, which opens the update with it picked.
 * @param {StackUpdate[]} packages
 * @returns {void}
 */
function renderChips(packages) {
    for (const name of Object.keys(PAGES)) {
        const chip = document.getElementById(`update-${name}`);
        const pkg  = packages.find((one) => one.name === name);

        chip.hidden = !pkg;
        if (pkg) {
            // Services lists more than Redis, so its chip names it.
            const label = name === "redis" ? `${pkg.label} ` : "";

            chip.textContent        = `${label}${pkg.latest} is out`;
            chip.dataset.brewUpdate = name;
            chip.title              = `Update ${pkg.label} from ${pkg.version} to ${pkg.latest}`;
        }
    }
}

/**
 * The newer version of a package of the stack, or "" when it has none, for the Overview's
 * tiles.
 * @param {string} name
 * @returns {string}
 */
function newerOf(name) {
    const pkg = /** @type {StackUpdate[]} */ (state.updates.packages)
        .find((one) => one.name === name);
    return pkg ? pkg.latest : "";
}



// The public API
export {
    renderUpdates,
    setUpdateJob,
    newerOf,
};
