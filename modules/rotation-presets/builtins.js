/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Examples that ship with the module. They are starting points to copy and change, not tuned profiles: no value here was measured on a
// real server or against a live Steam account.

module.exports = Object.freeze([
    { id: 'builtin-light-vps', name: 'Light VPS', category: 'light', tags: ['vps', 'small'],
      description: 'Fewer games at the same time, for a small machine. A starting point; check the load in the panel.',
      settings: { idle: { batchSize: 8, rotateHours: 12 }, farm: { simultaneous: 8 } } },
    { id: 'builtin-long-rotation', name: 'Long Rotation', category: 'general', tags: ['rotation'],
      description: 'Each batch of games stays for two days before the next one starts.',
      settings: { idle: { rotateHours: 48 } } },
    { id: 'builtin-night-schedule', name: 'Night Schedule', category: 'schedule', tags: ['schedule', 'night'],
      description: 'Idle only between 22:00 and 07:00 in the time zone chosen in the panel.',
      settings: { idle: { activeHours: { from: '22:00', to: '07:00' } } } },
    { id: 'builtin-selected-games', name: 'Selected Games', category: 'selection', tags: ['selected'],
      description: 'Idle only the games you list. The AppIDs here (730, 570, 440) are only an example: replace them with yours.',
      settings: { idle: { mode: 'selected', selectedApps: [730, 570, 440] } } },
    { id: 'builtin-card-farming', name: 'Card Farming Focus', category: 'farming', tags: ['farming', 'cards'],
      description: 'Turns card farming on with moderate numbers. Whether cards drop depends on the account and on Steam; farming has not been verified against live Steam by the author.',
      settings: { farm: { enabled: true, simultaneous: 8, recheckMinutes: 15 } } },
    { id: 'builtin-low-resource', name: 'Low Resource', category: 'light', tags: ['low', 'careful'],
      description: 'Careful numbers: four games at a time, slower rotation, farming checked every half hour.',
      settings: { idle: { batchSize: 4, rotateHours: 12 }, farm: { simultaneous: 4, recheckMinutes: 30 } } }
]);
