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

module.exports = { dataDir };
