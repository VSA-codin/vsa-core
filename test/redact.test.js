/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { createRedactor, MAX_LINE } = require('../src/redact');
const { createLogger, createRing } = require('../src/log');
const { doctorReport, panelReport, certaintyOf } = require('../src/report');

const STEAMID = '76561198012345678';
const JWT = 'eyJhbGciOiJFZERTQSJ9.eyJpc3MiOiJzdGVhbSJ9.c2lnbmF0dXJlLXNpZ25hdHVyZQ';

test('redactor: every kind of identifier and secret is replaced, ordinary text is not', () => {
    const r = createRedactor();
    const cases = [
        ['https://steamcommunity.com/profiles/' + STEAMID + '/inventory?key=ABC123&x=1', ['steamcommunity.com/…'], [STEAMID, 'ABC123', 'inventory']],
        ['https://user:pw@example.org/a/b?token=zzz', ['https://example.org/…'], ['user', 'pw@', 'zzz']],
        ['cookie: steamLoginSecure=' + STEAMID + '%7C%7C' + JWT, ['[redacted]'], [STEAMID, JWT]],
        ['refresh token ' + JWT, ['[token]'], [JWT]],
        ['Authorization: Bearer abcdef0123456789', ['[redacted]'], ['abcdef0123456789']],
        ['api_key="s3cr3t value here" password=hunter22 passphrase: abc', ['api_key=[redacted]', 'password=[redacted]'], ['s3cr3t', 'hunter22']],
        ['guard code: AB12C and code=ZX9Y8', ['[redacted]'], ['AB12C', 'ZX9Y8']],
        ['id ' + STEAMID + ' STEAM_0:1:23456 [U:1:52198]', ['[steamid]'], [STEAMID, 'STEAM_0:1:23456', '[U:1:52198]']],
        ['from 203.0.113.9 and 2001:db8::1:2:3:4 and fe80::1', ['[ip]'], ['203.0.113.9', '2001:db8', 'fe80']],
        ['/home/USER/.config/vsa-idle/x and C:\\Users\\Denis\\Desktop and /root/file', ['~/.config', '~\\Desktop', '~/file'], ['/home/admin', 'Denis', '/root']],
        ['blob ' + 'A1b2'.repeat(12), ['[secret]'], ['A1b2A1b2']]
    ];
    for (const [input, must, mustNot] of cases) {
        const out = r.redact(input);
        for (const m of must) assert.ok(out.includes(m), input + ' -> ' + out + ' should contain ' + m);
        for (const m of mustNot) assert.ok(!out.includes(m), input + ' -> ' + out + ' should not contain ' + m);
    }
    // text that is not sensitive stays readable
    for (const fine of ['vs***t: logging in', 'v0.46.0 started at 12:30:11', 'listening on 127.0.0.1:8787', 'farm: 3 games, 12 drops left', 'localhost ::1 ok']) assert.strictEqual(r.redact(fine), fine, fine);
});

test('redactor: learned logins and profile names are hidden as whole words, short or masked values are not learned', () => {
    const r = createRedactor();
    assert.strictEqual(r.learn('vsampleaccount'), true);
    assert.strictEqual(r.learn('Alex Pro', 'name'), true);
    assert.strictEqual(r.learn('ab'), false);
    assert.strictEqual(r.learn('vs***t'.replace(/[^*]/g, '*')), false);
    assert.strictEqual(r.learn(12345), false);
    assert.strictEqual(r.redact('login VacSecuredApproved ok, name depini pro here'), 'login [account] ok, name [name] here');
    assert.strictEqual(r.redact('xvsampleaccountx stays (not a whole word)'), 'xvsampleaccountx stays (not a whole word)');
    for (let i = 0; i < 700; i++) r.learn('learned-login-' + i);
    assert.ok(r.learnedCount() <= 500, 'the list of learned values is bounded');
    // regex characters in a name are plain text
    r.learn('a.b(c)+d');
    assert.strictEqual(r.redact('see a.b(c)+d now'), 'see [account] now');
});

test('redactor: one entry is one line, cut at the limit, so HTML pages and fake log lines cannot get in', () => {
    const r = createRedactor();
    assert.strictEqual(r.redact('first\n[INFO] fake line\r\nnext\u2028x'), 'first [INFO] fake line next x');
    const page = '<html>' + '<p>some page text</p>'.repeat(500) + '</html>';
    const cut = r.redact(page);
    assert.ok(Array.from(cut).length <= MAX_LINE + 20 && cut.endsWith('[cut]'));
    assert.strictEqual(r.redact(undefined), '');
    assert.strictEqual(r.redact(null), '');
    assert.strictEqual(r.redact({ toString() { return 'obj ' + STEAMID; } }), 'obj [steamid]');
});

test('logger and log buffer: everything passes the redactor, the buffer keeps at most max lines', () => {
    const out = [];
    const log = createLogger((l) => out.push(l));
    log.info('opened https://steamcommunity.com/id/someone/?sessionid=abc');
    log.warn('token=' + JWT + ' for ' + STEAMID);
    log.error('failed at /home/USER/apps');
    assert.deepStrictEqual(out, ['[INFO] opened https://steamcommunity.com/…', '[WARN] token=[redacted] for [steamid]', '[ERROR] failed at ~/apps']);
    const ring = createRing(3);
    for (let i = 0; i < 5; i++) ring.push('line ' + i + ' ' + STEAMID);
    assert.deepStrictEqual(ring.lines(), ['line 2 [steamid]', 'line 3 [steamid]', 'line 4 [steamid]']);
});

test('reports: a doctor report names how certain each line is, never claims everything is secure, and is redacted', () => {
    const results = [
        { status: 'ok', name: 'Node.js', detail: 'version 26.10.0' },
        { status: 'warn', name: 'Secrets in config.json', detail: 'notify.telegram.botToken stored as plain text in /home/USER/.config/vsa-idle' },
        { status: 'fail', name: 'Login', detail: 'expired for ' + STEAMID },
        { status: 'warn', name: 'Network', detail: 'skipped (--offline)' }
    ];
    assert.deepStrictEqual(results.map(certaintyOf), ['detected', 'suspected', 'detected', 'cannot check']);
    const text = doctorReport(results, { version: '0.47.0', nodeVersion: '26.10.0', platform: 'linux' });
    assert.match(text, /\(detected\)/);
    assert.match(text, /\(suspected\)/);
    assert.match(text, /\(cannot check\)/);
    assert.match(text, /1 problem\(s\) detected/);
    assert.match(text, /not a guarantee/);
    assert.ok(!/secure[d]?\b(?!\.)/i.test(text.replace('is not a guarantee that the installation is secure.', '')), 'no claim of security');
    assert.ok(!text.includes(STEAMID) && !text.includes('/home/admin'));
    const clean = doctorReport([{ status: 'ok', name: 'Node.js', detail: 'ok' }], {});
    assert.match(clean, /No problem detected by these checks/);
    assert.ok(!/everything (is )?secure/i.test(clean));
    const panel = panelReport(['[INFO] hello ' + STEAMID, '[WARN] at /root/x'], { version: '0.47.0', accounts: 2 });
    assert.ok(!panel.includes(STEAMID) && panel.includes('2 account(s)') && panel.includes('Nothing was sent anywhere'));
    assert.match(panelReport([], {}), /\(no log lines yet\)/);
});
