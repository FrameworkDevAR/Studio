// Apache, MariaDB and Redis: whether each runs, and starting and stopping them.

import fs from "node:fs";
import path from "node:path";

import { BREW, HOME, HTTPD, DISK, run, versionOf } from "../core/system.js";
import { forgetDatabases } from "../database/databases.js";



/**
 * The services, by brew formula. Redis uses `start` as in the SwiftBar plugin,
 * which leaves it out of start all because it is not always wanted.
 */
const SERVICES = {
    httpd   : { name : "Apache",  process : [ "-f", HTTPD ],          start : "run"   },
    mariadb : { name : "MariaDB", process : [ "-x", "mariadbd" ],     start : "run"   },
    redis   : { name : "Redis",   process : [ "-x", "redis-server" ], start : "start" },
};

/**
 * Studio's own LaunchAgent, which starts Apache and MariaDB at login when the Settings ask for
 * it. The services themselves still start with `run`: their own LaunchAgents would bring them
 * back at login after a stop too, and a stop from the menu or Studio would remove them.
 */
const LOGIN_AGENT = path.join(HOME, "Library", "LaunchAgents", "com.studio.login.plist");

// Studio.app's program, which the LaunchAgent runs with --login, where setup.sh builds it.
const APP = path.join(HOME, "Applications", "Studio.app", "Contents", "MacOS", "Studio");



/**
 * Each service: whether it runs, and the version installed.
 * @returns {Promise<Object<string, { name: string, running: boolean, version: string }>>}
 */
async function readServices() {
    /** @type {Object<string, { name: string, running: boolean, version: string }>} */
    const services = {};

    for (const [ formula, service ] of Object.entries(SERVICES)) {
        const found = await run("pgrep", service.process);
        services[formula] = {
            name    : service.name,
            running : found.stdout.trim() !== "",
            version : versionOf(formula),
        };
    }

    return services;
}

/**
 * Free and total space of the data volume, in bytes.
 * @returns {Promise<{ total: number, free: number }>}
 */
async function readDisk() {
    const result  = await run("df", [ "-k", DISK ]);
    const columns = result.stdout.trim().split("\n").pop().split(/\s+/);
    return {
        total : Number(columns[1]) * 1024,
        free  : Number(columns[3]) * 1024,
    };
}

/**
 * Starts, stops or restarts one service.
 * @param {string} formula
 * @param {"start" | "stop" | "restart"} op
 * @returns {Promise<{ message: string }>}
 */
async function serviceAction(formula, op) {
    const service = SERVICES[formula];
    if (!service || ![ "start", "stop", "restart" ].includes(op)) {
        throw new Error("Unknown service or operation");
    }

    if (op === "stop" || op === "restart") {
        await run(BREW, [ "services", "stop", formula ], 60_000);
    }

    if (op === "start" || op === "restart") {
        const result = await run(BREW, [ "services", service.start, formula ], 60_000);
        if (!result.ok) {
            throw new Error(result.stderr || `Could not start ${service.name}`);
        }
    }

    forgetDatabases();

    let done = "restarted";
    if (op === "stop") {
        done = "stopped";
    } else if (op === "start") {
        done = "started";
    }
    return {
        message : `${service.name} ${done}`,
    };
}

/**
 * Apache and MariaDB, as start all in the SwiftBar menu.
 * @returns {Promise<{ message: string }>}
 */
async function startAll() {
    await run(BREW, [ "services", "run", "httpd" ], 60_000);
    await run(BREW, [ "services", "run", "mariadb" ], 60_000);
    forgetDatabases();
    return { message : "Apache and MariaDB started" };
}

/**
 * Apache and MariaDB again, when both are already running.
 * @returns {Promise<{ message: string }>}
 */
async function restartAll() {
    await serviceAction("httpd", "restart");
    await serviceAction("mariadb", "restart");
    return { message : "Apache and MariaDB restarted" };
}

/**
 * Everything, Redis too, as stop all in the SwiftBar menu.
 * @returns {Promise<{ message: string }>}
 */
async function stopAll() {
    for (const formula of [ "redis", "httpd", "mariadb" ]) {
        await run(BREW, [ "services", "stop", formula ], 60_000);
    }
    return { message : "All services stopped" };
}




// ------------------------------------------------------------------- login ---

/**
 * Whether Apache and MariaDB start at login.
 * @returns {boolean}
 */
function readLogin() {
    return fs.existsSync(LOGIN_AGENT);
}

/**
 * Adds or removes Studio's LaunchAgent. launchd reads it at the next login, so adding it
 * starts nothing now.
 * @param {boolean} on
 * @returns {void}
 */
function setLogin(on) {
    if (!on) {
        fs.rmSync(LOGIN_AGENT, { force : true });
        return;
    }

    // Studio.app's own program, so macOS names the item Studio; the shell when it is not built.
    const brew  = `'${BREW.replaceAll("'", "'\\''")}'`;
    let program = [ APP, "--login", BREW ];
    if (!fs.existsSync(APP)) {
        program = [ "/bin/sh", "-c", `${brew} services run httpd; ${brew} services run mariadb` ];
    }

    const plist = [
        `<?xml version="1.0" encoding="UTF-8"?>`,
        `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"`
            + ` "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
        `<plist version="1.0">`,
        `<dict>`,
        `    <key>Label</key><string>com.studio.login</string>`,
        `    <key>ProgramArguments</key>`,
        `    <array>`,
        ...program.map((one) => `        <string>${escXml(one)}</string>`),
        `    </array>`,
        `    <key>RunAtLoad</key><true/>`,
        `</dict>`,
        `</plist>`,
        ``,
    ].join("\n");

    fs.mkdirSync(path.dirname(LOGIN_AGENT), { recursive : true });
    fs.writeFileSync(LOGIN_AGENT, plist);
}

/**
 * Text as a plist's string holds it.
 * @param {string} text
 * @returns {string}
 */
function escXml(text) {
    return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}



// The public API
export {
    readServices,
    readDisk,
    serviceAction,
    startAll,
    restartAll,
    stopAll,
    readLogin,
    setLogin,
};
