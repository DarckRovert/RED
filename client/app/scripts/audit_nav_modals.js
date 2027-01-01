const fs = require('fs');
const path = require('path');

const compDir = path.join(__dirname, '..', 'src', 'components');
const files = fs.readdirSync(compDir).filter(f => f.endsWith('.tsx'));
const pagePath = path.join(__dirname, '..', 'src', 'app', 'page.tsx');
const pageContent = fs.readFileSync(pagePath, 'utf8');

const results = [];
for (const file of files) {
    const code = fs.readFileSync(path.join(compDir, file), 'utf8');
    const compName = file.replace('.tsx', '');
    const acceptsOnClose = /interface\s+\w+Props[^{]*\{[^}]*onClose\??\s*:/.test(code) || 
                           /props:\s*\{[^}]*onClose/.test(code) ||
                           /\{\s*onClose\s*[,:\)]/.test(code);
    if (!acceptsOnClose) continue;

    // Check occurrences in page.tsx, assembling full multiline JSX opening tags
    const lines = pageContent.split('\n');
    const usages = [];
    const tagRe = new RegExp(`<${compName}(?=[\\s/>]|$)`);
    for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx];
        const m = tagRe.exec(line);
        if (!m) continue;
        let snippet = line.slice(m.index);
        let j = idx;
        let endFound = false;
        while (!endFound) {
            let pos = 0;
            while (pos < snippet.length) {
                const gt = snippet.indexOf('>', pos);
                if (gt === -1) break;
                if (gt > 0 && snippet[gt - 1] === '=') {
                    pos = gt + 1;
                    continue;
                }
                snippet = snippet.slice(0, gt + 1);
                endFound = true;
                break;
            }
            if (endFound || j + 1 >= lines.length || j - idx >= 20) break;
            j++;
            snippet += ' ' + lines[j].trim();
        }
        usages.push({ lineNum: idx + 1, content: snippet.trim() });
    }

    if (usages.length > 0) {
        results.push({ compName, usages });
    }
}

console.log(`Found ${results.length} components accepting onClose used in page.tsx:\n`);
for (const r of results) {
    console.log(`=== ${r.compName} ===`);
    for (const u of r.usages) {
        const hasOnCloseProp = /\bonClose\s*=/.test(u.content);
        console.log(`  Line ${u.lineNum}: ${u.content} -> ${hasOnCloseProp ? '✅ HAS onClose' : '❌ MISSING onClose'}`);
    }
}
