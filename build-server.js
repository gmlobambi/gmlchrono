// build-server.js
const { exec } = require('child_process');
const path = require('path');

console.log('📦 Building server.js...');

const serverPath = path.join(__dirname, 'server.js');
const outDir = path.join(__dirname, 'dist');

exec(`npx ncc build ${serverPath} -o ${outDir}`, (error, stdout, stderr) => {
  if (error) {
    console.error('❌ Erreur build:', error);
    process.exit(1);
  }
  
  console.log(stdout);
  if (stderr) console.warn(stderr);
  console.log('✅ server.js bundlé dans dist/index.js');
});