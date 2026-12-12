/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const os = require('os');
const path = require('path');

// Where config, tokens and state live. Override with VSA_IDLE_DIR.
function dataDir(env = process.env, platform = process.platform, home = os.homedir()) {
    if (env.VSA_IDLE_DIR) return path.resolve(env.VSA_IDLE_DIR);

    if (platform === 'win32') {
        return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'vsa-idle');
    }

    return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'vsa-idle');
}

// The one place that says where every folder is. Backup, restore, doctor, the vault checks, the module sandbox and the
// 2FA/R4R code must all agree; nothing is guessed from another folder's parent any more.
//
//   vsa         config, tokens, state (VSA_IDLE_DIR)
//   keys        the Vault's key files, a folder of their own (VSA_KEY_DIR); NOT part of a backup
//   r4rConfig   the 2FA and Rep4Rep secrets (R4R_2FA_DIR, default ~/.config/r4r: where r4r/steam-2fa/src/store.js writes)
//   r4rControl  the R4R panel's control files (R4R_CONTROL_DIR, default <r4rConfig>/panel)
//   r4rApp      the old bot's profile database and settings (R4R_DATA_DIR, default <program>/r4r)
// "separateControl" is true when the control folder is NOT inside r4rConfig (a container): backups then name it separately.
function resolveDirs({ env = process.env, platform = process.platform, home = os.homedir(), root = path.join(__dirname, '..'), vsa = null } = {}) {
    const abs = (p) => path.resolve(p);
    const vsaDir = vsa ? abs(vsa) : dataDir(env, platform, home);
    const r4rConfig = env.R4R_2FA_DIR ? abs(env.R4R_2FA_DIR) : path.join(home, '.config', 'r4r');
    const r4rControl = env.R4R_CONTROL_DIR ? abs(env.R4R_CONTROL_DIR) : path.join(r4rConfig, 'panel');
    const r4rApp = env.R4R_DATA_DIR ? abs(env.R4R_DATA_DIR) : path.join(root, 'r4r');
    let keys;
    if (env.VSA_KEY_DIR) keys = abs(env.VSA_KEY_DIR);
    else if (platform === 'win32') keys = path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'vsa-keys');
    else keys = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'vsa-keys');
    const inside = (child, parent) => child === parent || child.startsWith(parent + path.sep);
    return { vsa: vsaDir, keys, r4rConfig, r4rControl, r4rApp, separateControl: !inside(r4rControl, r4rConfig) };
}

module.exports = { dataDir, resolveDirs };
