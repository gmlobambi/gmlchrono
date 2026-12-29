// prebuild.js
const fs = require('fs-extra');
const path = require('path');

console.log('📋 Prebuild: Copie de src/license...');

const src = path.join(__dirname, 'src', 'license');
const dest = path.join(__dirname, '.vite', 'build', 'license');

if (fs.existsSync(src)) {
  fs.copySync(src, dest);
  console.log('✅ license/ copié dans .vite/build/');
} else {
  console.warn('⚠️  src/license non trouvé');
}