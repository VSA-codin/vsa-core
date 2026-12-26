/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// A small, strict reader for the release zip (spec 5.1, 12.35). It reads a zip that came from outside, so it refuses everything that is
// not plain: encryption, zip64, methods other than "stored" and "deflate", names that leave the target folder (absolute, "..", drive
// letters, backslashes, NUL), symbolic links, duplicate names, overlapping entries, wrong sizes or checksums, and anything that would
// expand beyond the limits below (a zip bomb). Nothing here runs code and nothing touches the network.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const LIMITS = Object.freeze({ maxArchiveBytes: 200 * 1024 * 1024, maxEntries: 3000, maxFileBytes: 30 * 1024 * 1024, maxTotalBytes: 150 * 1024 * 1024, maxRatio: 100, maxNameLength: 240 });

class ZipError extends Error { constructor(message) { super(message); this.name = 'ZipError'; } }
const bad = (m) => { throw new ZipError(m); };

function safeName(raw) {
    if (!raw || raw.includes('\u0000') || raw.includes('\\')) bad('A file name in the zip is not plain: ' + JSON.stringify(raw.slice(0, 60)));
    if (raw.length > LIMITS.maxNameLength) bad('A file name in the zip is too long.');
    if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) bad('A file name in the zip is absolute: ' + raw.slice(0, 60));
    const parts = raw.split('/').filter((p, i, a) => !(p === '' && i === a.length - 1));
    if (parts.some((p) => p === '' || p === '.' || p === '..')) bad('A file name in the zip leaves its folder: ' + raw.slice(0, 60));
    return parts.join('/');
}

function openZip(buffer) {
    if (!Buffer.isBuffer(buffer)) bad('Not a buffer.');
    if (buffer.length > LIMITS.maxArchiveBytes) bad('The zip is larger than ' + LIMITS.maxArchiveBytes / 1048576 + ' MB.');
    if (buffer.length < 22) bad('This is not a zip file (too short).');
    let eocd = -1;
    for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 65535); i--) { if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) bad('This is not a zip file (no end record).');
    const disk = buffer.readUInt16LE(eocd + 4); const cdDisk = buffer.readUInt16LE(eocd + 6);
    const countHere = buffer.readUInt16LE(eocd + 8); const count = buffer.readUInt16LE(eocd + 10);
    const cdSize = buffer.readUInt32LE(eocd + 12); const cdOffset = buffer.readUInt32LE(eocd + 16);
    if (disk !== 0 || cdDisk !== 0 || countHere !== count) bad('A zip in several parts is not accepted.');
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) bad('A zip64 file is not accepted.');
    if (count > LIMITS.maxEntries) bad('The zip has more than ' + LIMITS.maxEntries + ' entries.');
    if (cdOffset + cdSize > eocd) bad('The zip directory is damaged.');
    const entries = [];
    const seen = new Set();
    let total = 0;
    let p = cdOffset;
    for (let n = 0; n < count; n++) {
        if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== 0x02014b50) bad('The zip directory is damaged.');
        const madeBy = buffer.readUInt16LE(p + 4);
        const flags = buffer.readUInt16LE(p + 8); const method = buffer.readUInt16LE(p + 10);
        const crc = buffer.readUInt32LE(p + 16); const csize = buffer.readUInt32LE(p + 20); const usize = buffer.readUInt32LE(p + 24);
        const nameLen = buffer.readUInt16LE(p + 28); const extraLen = buffer.readUInt16LE(p + 30); const commentLen = buffer.readUInt16LE(p + 32);
        const ext = buffer.readUInt32LE(p + 38); const off = buffer.readUInt32LE(p + 42);
        if (p + 46 + nameLen + extraLen + commentLen > cdOffset + cdSize) bad('The zip directory is damaged.');
        const name = buffer.slice(p + 46, p + 46 + nameLen).toString('utf8');
        p += 46 + nameLen + extraLen + commentLen;
        const clean = safeName(name);
        const isDir = name.endsWith('/');
        const key = clean.toLowerCase();
        if (seen.has(key)) bad('The zip has the same file name twice: ' + clean);
        seen.add(key);
        if (flags & 1) bad('An encrypted zip is not accepted.');
        const unixMode = (madeBy >> 8) === 3 ? (ext >>> 16) : 0;
        if ((unixMode & 0xf000) === 0xa000) bad('The zip contains a symbolic link: ' + clean);
        if ((unixMode & 0xf000) !== 0 && (unixMode & 0xf000) !== 0x8000 && (unixMode & 0xf000) !== 0x4000) bad('The zip contains a special file: ' + clean);
        if (!isDir) {
            if (method !== 0 && method !== 8) bad('The zip uses a compression method that is not accepted (' + method + ').');
            if (usize > LIMITS.maxFileBytes) bad(clean + ' is larger than ' + LIMITS.maxFileBytes / 1048576 + ' MB.');
            if (usize > 1048576 && usize > csize * LIMITS.maxRatio) bad(clean + ' expands too much (a zip bomb?).');
            total += usize;
            if (total > LIMITS.maxTotalBytes) bad('The zip expands to more than ' + LIMITS.maxTotalBytes / 1048576 + ' MB.');
        }
        entries.push({ name: clean, isDir, method, crc, csize, usize, off, mode: unixMode & 0o777 });
    }
    // every local record must lie before the directory and may not overlap another one
    const files = entries.filter((e) => !e.isDir).sort((a, b) => a.off - b.off);
    let prevEnd = 0;
    for (const e of files) {
        if (e.off + 30 > cdOffset || buffer.readUInt32LE(e.off) !== 0x04034b50) bad('A file record in the zip is damaged: ' + e.name);
        const ln = buffer.readUInt16LE(e.off + 26); const le = buffer.readUInt16LE(e.off + 28);
        e.dataStart = e.off + 30 + ln + le;
        e.dataEnd = e.dataStart + e.csize;
        if (e.dataEnd > cdOffset) bad('A file record in the zip runs into the directory: ' + e.name);
        if (e.off < prevEnd) bad('Two file records in the zip overlap: ' + e.name);
        prevEnd = e.dataEnd;
    }

    function read(name) {
        const e = entries.find((x) => x.name === name && !x.isDir);
        if (!e) return null;
        const raw = buffer.slice(e.dataStart, e.dataEnd);
        let out;
        if (e.method === 0) { if (raw.length !== e.usize) bad(e.name + ' has the wrong size.'); out = Buffer.from(raw); }
        else {
            try { out = zlib.inflateRawSync(raw, { maxOutputLength: e.usize + 1 }); } catch (err) { bad(e.name + ' cannot be unpacked (' + String(err.code || err.message).slice(0, 40) + ').'); }
            if (out.length !== e.usize) bad(e.name + ' has the wrong size.');
        }
        if ((zlib.crc32(out) >>> 0) !== e.crc) bad(e.name + ' fails its checksum.');
        return out;
    }
    return { entries, read, names: () => entries.filter((e) => !e.isDir).map((e) => e.name) };
}

// Writes the files of the zip under `dir` (created if missing). stripTop: remove one leading folder (the release has "vsa-core/").
function extractTo(zip, dir, { stripTop = null } = {}) {
    const root = path.resolve(dir);
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    let count = 0;
    for (const e of zip.entries) {
        let rel = e.name;
        if (stripTop) { if (rel === stripTop) continue; if (!rel.startsWith(stripTop + '/')) bad('A file is outside the release folder: ' + rel); rel = rel.slice(stripTop.length + 1); }
        const target = path.resolve(root, rel);
        if (target !== root && !target.startsWith(root + path.sep)) bad('A file would leave the target folder: ' + rel);
        if (e.isDir) { fs.mkdirSync(target, { recursive: true, mode: 0o755 }); continue; }
        const data = zip.read(e.name);
        fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 });
        const fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, (e.mode & 0o111) ? 0o755 : 0o644);
        try { fs.writeSync(fd, data); } finally { fs.closeSync(fd); }
        count++;
    }
    return count;
}

function openZipFile(file) {
    let st;
    try { st = fs.statSync(file); } catch (err) { bad('Cannot read ' + file + ' (' + (err.code || 'error') + ').'); }
    if (!st.isFile()) bad(file + ' is not a file.');
    if (st.size > LIMITS.maxArchiveBytes) bad('The zip is larger than ' + LIMITS.maxArchiveBytes / 1048576 + ' MB.');
    return openZip(fs.readFileSync(file));
}

module.exports = { openZip, openZipFile, extractTo, ZipError, LIMITS, safeName };
