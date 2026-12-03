const fs = require('fs');
const path = require('path');

function buildVersionManifest() {
    const rootDir = path.resolve(__dirname, '..');
    const appJsPath = path.join(rootDir, 'js', 'app.js');
    let version = '1.2.257';

    try {
        const src = fs.readFileSync(appJsPath, 'utf8');
        const m = src.match(/LOCAL_APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
        if (m && m[1]) {
            version = m[1].trim();
        }
    } catch (_) {}

    const nowMs = Date.now();
    return {
        version,
        buildTimestamp: nowMs,
        deployedAt: new Date(nowMs).toISOString()
    };
}

function writeVersionFiles() {
    const rootDir = path.resolve(__dirname, '..');
    const manifest = buildVersionManifest();
    const jsonText = JSON.stringify(manifest, null, 2) + '\n';

    fs.writeFileSync(path.join(rootDir, 'version.json'), jsonText, 'utf8');
    const wwwDir = path.join(rootDir, 'www');
    if (fs.existsSync(wwwDir)) {
        fs.writeFileSync(path.join(wwwDir, 'version.json'), jsonText, 'utf8');
    }
    return manifest;
}

if (require.main === module) {
    const manifest = writeVersionFiles();
    console.log('✅ version.json generado:', JSON.stringify(manifest));
}

module.exports = { buildVersionManifest, writeVersionFiles };
